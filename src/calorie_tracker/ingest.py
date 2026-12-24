"""Download USDA FoodData Central and load it into the warehouse's `raw` schema.

    python -m calorie_tracker.ingest                     # download, verify, load
    python -m calorie_tracker.ingest --from-dir DIR      # load already-extracted CSVs
"""
import argparse
import datetime
import hashlib
import json
import os
import shutil
import time
import urllib.request
import zipfile
from pathlib import Path

import duckdb

BASE_URL = "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_"
# dataset -> (release, sha256 of the zip as first downloaded on 2026-12-23)
DATASETS = {
    "foundation": ("foundation_food_csv_2026-10-29", "c3158a5d1b758f56ef20ec76d93603d2bf872e739d51f5f3079e3ef46181351a"),
    "sr_legacy": ("sr_legacy_food_csv_2018-04", "b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0"),
    "survey": ("survey_food_csv_2024-10-31", "5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c"),
}
# Verified copies kept in the repo for files USDA serves unreliably: in December
# 2026 some of its servers returned a Foundation zip with no food tables.
VENDOR_DIR = Path("vendor/usda")
# table -> datasets that ship it
TABLES = {
    "food": ["foundation", "sr_legacy", "survey"],
    "food_nutrient": ["foundation", "sr_legacy", "survey"],
    "food_portion": ["foundation", "sr_legacy", "survey"],
    "measure_unit": ["foundation", "sr_legacy", "survey"],
    "food_category": ["foundation", "sr_legacy"],
    "wweia_food_category": ["survey"],
}


def sha256(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def fetch(url: str, target: Path, attempts: int = 4) -> None:
    """Download to a temporary file, retrying dropped connections."""
    partial = target.with_suffix(".part")
    for attempt in range(1, attempts + 1):
        try:
            urllib.request.urlretrieve(url, partial)
            break
        except OSError as error:
            if attempt == attempts:
                raise
            print(f"download failed ({error}), retrying")
            time.sleep(5 * attempt)
    partial.replace(target)


def download(data_dir: Path) -> Path:
    """Fetch and verify the zips, extract the needed CSVs, return their folder."""
    raw_dir = data_dir / "raw" / datetime.date.today().isoformat()
    csv_dir = data_dir / "csv"
    raw_dir.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for dataset, (release, expected) in DATASETS.items():
        url = f"{BASE_URL}{release}.zip"
        archive = raw_dir / f"{release}.zip"
        vendored = VENDOR_DIR / f"{release}.zip"
        if vendored.exists():
            shutil.copyfile(vendored, archive)
        elif not archive.exists():
            fetch(url, archive)
        actual = sha256(archive)
        if actual != expected:
            raise RuntimeError(f"checksum mismatch for {url}: got {actual}")
        manifest[dataset] = {"url": url, "sha256": actual}
        target = csv_dir / dataset
        target.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as zipped:
            for member in zipped.namelist():
                name = Path(member).name
                if name.removesuffix(".csv") in TABLES:
                    (target / name).write_bytes(zipped.read(member))
    (raw_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return csv_dir


def load(csv_dir: Path, warehouse: Path) -> None:
    warehouse.parent.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(str(warehouse)) as con:
        con.execute("create schema if not exists raw")
        for table, datasets in TABLES.items():
            selects = []
            for dataset in datasets:
                path = (csv_dir / dataset / f"{table}.csv").as_posix().replace("'", "''")
                selects.append(
                    f"select '{dataset}' as dataset, * from "
                    f"read_csv('{path}', header=true, all_varchar=true)"
                )
            con.execute(
                f"create or replace table raw.{table} as "
                + " union all by name ".join(selects)
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-dir", type=Path)
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    args = parser.parse_args()
    warehouse = Path(os.environ.get("WAREHOUSE_PATH", "data/warehouse.duckdb"))
    load(args.from_dir or download(args.data_dir), warehouse)
    print(f"Loaded raw tables into {warehouse}")


if __name__ == "__main__":
    main()
