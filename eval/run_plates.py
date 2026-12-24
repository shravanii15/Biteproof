"""Accuracy of plate-photo calorie estimates against weighed meals (Nutrition5k).

    python eval/run_plates.py <download folder> [number of dishes]

Nutrition5k (Google Research, CC BY 4.0) has overhead photos of cafeteria plates whose
ingredients were weighed. This runs the same pipeline as the app on a random, seeded
sample of its test split. It needs GEMINI_API_KEY and uses two calls per dish.
"""
import base64
import csv
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT)]

from calorie_tracker import gemini, menu  # noqa: E402
from calorie_tracker.api import warehouse  # noqa: E402
from eval.metrics import summarize  # noqa: E402

BASE = "https://storage.googleapis.com/nutrition5k_dataset/nutrition5k_dataset"
SEED = 7


def fetch(path: str, target: Path) -> Path | None:
    if not target.exists():
        try:
            with urllib.request.urlopen(f"{BASE}/{path}", timeout=60) as response:
                target.write_bytes(response.read())
        except urllib.error.HTTPError:
            return None
    return target


def truths(folder: Path) -> dict[str, float]:
    calories = {}
    for name in ("dish_metadata_cafe1.csv", "dish_metadata_cafe2.csv"):
        with fetch(f"metadata/{name}", folder / name).open(encoding="utf-8") as file:
            calories.update({row[0]: float(row[1]) for row in csv.reader(file) if row})
    return calories


def estimate(image: Path) -> float | None:
    photo = ("image/png", base64.b64encode(image.read_bytes()).decode())
    for _ in range(4):
        try:
            dishes = menu.analyze(warehouse().index, [photo], menu.PLATE_PROMPT)
            break
        except gemini.AIUnavailable as error:
            print("  waiting:", error)
            time.sleep(60)
    else:
        raise SystemExit("The AI service stayed unavailable")
    return dishes[0]["typical"]["kcal"] if dishes and dishes[0]["items"] else None


def main(folder: Path, wanted: int) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    calories = truths(folder)
    split = fetch("dish_ids/splits/rgb_test_ids.txt", folder / "test_ids.txt")
    ids = sorted(i for i in split.read_text().split() if calories.get(i, 0) >= 50)
    random.Random(SEED).shuffle(ids)
    results, missed = [], []
    for dish in ids:
        if len(results) + len(missed) == wanted:
            break
        image = fetch(f"imagery/realsense_overhead/{dish}/rgb.png", folder / f"{dish}.png")
        if image is None:
            continue
        guess = estimate(image)
        if guess is None:
            missed.append(dish)
        else:
            results.append({"dish": dish, "actual": round(calories[dish]), "estimated": round(guess)})
            print(f"{dish}: estimated {guess:.0f}, weighed {calories[dish]:.0f}", flush=True)
        time.sleep(5)  # stay inside the free rate limit
    pairs = [(r["estimated"], r["actual"]) for r in results]
    errors = sorted(abs(e - a) / a * 100 for e, a in pairs)
    mean_actual = sum(a for _, a in pairs) / len(pairs)
    report = {
        "dataset": "Nutrition5k rgb test split, random sample", "seed": SEED,
        "model": os.environ.get("GEMINI_MODEL", gemini.DEFAULT_MODEL),
        "dishes": len(pairs), "no_estimate": len(missed),
        **{k: round(v, 1) for k, v in summarize(pairs).items()},
        "median_pct_error": round(errors[len(errors) // 2], 1),
        "mean_kcal_error": round(sum(abs(e - a) for e, a in pairs) / len(pairs)),
        "mean_bias_kcal": round(sum(e - a for e, a in pairs) / len(pairs)),
        # for scale: always guessing this sample's average dish
        "guess_the_average_mape": round(summarize([(mean_actual, a) for _, a in pairs])["mape"], 1),
    }
    out = ROOT / "eval" / "results"
    out.mkdir(exist_ok=True)
    (out / "plates.json").write_text(json.dumps({"summary": report, "dishes": results}, indent=1), encoding="utf-8")
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), int(sys.argv[2]) if len(sys.argv) > 2 else 40)
