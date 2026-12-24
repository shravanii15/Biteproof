"""Compare plate prompts on weighed dishes, without touching the dishes used for reporting.

    python eval/tune_plates.py <download folder> <split: train|test> <dishes> <variant>...

Each dish is scored twice from the same model answer: as photographed, and with the
follow-up question answered with its most likely option.
"""
import base64
import csv
import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT)]

from calorie_tracker import gemini, menu  # noqa: E402
from calorie_tracker.api import warehouse  # noqa: E402
from eval.run_plates import SEED, fetch, truths  # noqa: E402

VARIANTS = {"before": menu.PLATE_PROMPT.replace(menu.SIZING, ""), "app": menu.PLATE_PROMPT}


def masses(folder: Path) -> dict[str, float]:
    found = {}
    for name in ("dish_metadata_cafe1.csv", "dish_metadata_cafe2.csv"):
        with (folder / name).open(encoding="utf-8") as file:
            found.update({row[0]: float(row[2]) for row in csv.reader(file) if row})
    return found


def sample(folder: Path, split: str, wanted: int, skip: set[str]) -> list[str]:
    calories = truths(folder)
    listed = fetch(f"dish_ids/splits/rgb_{split}_ids.txt", folder / f"{split}_ids.txt")
    ids = sorted(i for i in listed.read_text().split() if calories.get(i, 0) >= 50)
    random.Random(SEED).shuffle(ids)
    chosen = []
    for dish in ids:
        if len(chosen) == wanted:
            break
        if dish not in skip and fetch(f"imagery/realsense_overhead/{dish}/rgb.png", folder / f"{dish}.png"):
            chosen.append(dish)
    return chosen


def estimate(image: Path, prompt: str) -> dict | None:
    photo = ("image/png", base64.b64encode(image.read_bytes()).decode())
    for _ in range(3):
        try:
            dishes = menu.analyze(warehouse().index, [photo], prompt)
            break
        except gemini.AIUnavailable as error:
            print("  waiting:", error, flush=True)
            time.sleep(45)
    else:
        raise SystemExit("The AI service stayed unavailable")
    if not dishes or not dishes[0]["items"]:
        return None
    dish = dishes[0]
    options = (dish["question"] or {}).get("options", [])
    extra = options[1]["item"] if len(options) > 1 else None
    return {
        "kcal": dish["typical"]["kcal"],
        "grams": sum(i["grams"] for i in dish["items"]),
        "extra_kcal": extra["per_100g"]["kcal"] * extra["grams"] / 100 if extra else 0,
    }


def score(rows: list[dict], key) -> str:
    errors = sorted(abs(key(r) - r["actual"]) / r["actual"] * 100 for r in rows)
    bias = sum(key(r) - r["actual"] for r in rows) / len(rows)
    within = sum(e <= 20 for e in errors)
    return (f"mean {sum(errors) / len(errors):5.1f}%  median {errors[len(errors) // 2]:5.1f}%  "
            f"within 20%: {within}/{len(rows)}  bias {bias:+.0f} kcal")


def main(folder: Path, split: str, wanted: int, variants: list[str]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    reported = ROOT / "eval" / "results" / "plates.json"
    skip = {d["dish"] for d in json.loads(reported.read_text(encoding="utf-8"))["dishes"]}
    ids = sample(folder, split, wanted, skip)
    calories, weights = truths(folder), masses(folder)
    store = folder / f"{split}-{wanted}.json"
    done = json.loads(store.read_text()) if store.exists() else {}
    for name in variants:
        rows = done.setdefault(name, {})
        for dish in ids:
            if dish in rows:
                continue
            result = estimate(folder / f"{dish}.png", VARIANTS[name])
            rows[dish] = result and {**result, "actual": calories[dish], "actual_grams": weights[dish]}
            store.write_text(json.dumps(done))
            print(name, dish, result and round(result["kcal"]), round(calories[dish]), flush=True)
            time.sleep(4)
    for name in variants:
        rows = [r for r in done[name].values() if r]
        mass = sum(r["grams"] for r in rows) / sum(r["actual_grams"] for r in rows)
        print(f"\n{name}: {len(rows)} dishes, estimated weight is {mass:.0%} of the true weight")
        print("  as photographed    ", score(rows, lambda r: r["kcal"]))
        print("  likely answer added", score(rows, lambda r: r["kcal"] + r["extra_kcal"]))


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), sys.argv[2], int(sys.argv[3]), sys.argv[4:])
