"""Build the warehouse from a small real USDA sample and query it."""
import os
import subprocess
import sys
from pathlib import Path

import duckdb
import pytest

from calorie_tracker.ingest import load
from calorie_tracker.portions import convert_portion

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    warehouse = tmp_path_factory.mktemp("wh") / "test.duckdb"
    load(ROOT / "tests" / "fixtures", warehouse)
    dbt = Path(sys.executable).with_name("dbt.exe" if os.name == "nt" else "dbt")
    out = tmp_path_factory.mktemp("dbt")
    subprocess.run(
        [str(dbt), "build", "--project-dir", "dbt", "--profiles-dir", "dbt",
         "--target-path", str(out / "target"), "--log-path", str(out / "logs")],
        cwd=ROOT, env={**os.environ, "WAREHOUSE_PATH": str(warehouse)}, check=True,
    )
    with duckdb.connect(str(warehouse), read_only=True) as connection:
        yield connection


def food_id(con, name):
    return con.execute("select food_id from foods where name = ?", [name]).fetchone()[0]


def test_lab_samples_are_not_foods(con):
    types = {r[0] for r in con.execute("select distinct data_type from foods").fetchall()}
    assert types <= {"foundation_food", "sr_legacy_food", "survey_fndds_food"}


def test_survey_nutrient_numbers_are_mapped(con):
    row = con.execute(
        "select kcal from nutrients_per_100g where food_id = ?", [food_id(con, "Butter, salted")]
    ).fetchone()
    assert row[0] == pytest.approx(717, rel=0.05)


def test_household_unit(con):
    result = convert_portion(con, food_id(con, "Butter, salted"), 2, "tablespoons")
    assert result.grams == pytest.approx(28.4, abs=0.5)
    assert result.sources


def test_volume_derived_from_another_volume(con):
    butter = food_id(con, "Butter, salted")
    tbsp = convert_portion(con, butter, 1, "tbsp")
    ml = convert_portion(con, butter, 14.786765, "ml")
    assert ml.grams == pytest.approx(tbsp.grams, rel=0.01)


def test_several_matching_portions_give_a_range(con):
    result = convert_portion(con, food_id(con, "Bread, whole wheat"), 1, "slice")
    assert result.low < result.grams < result.high


def test_mass_and_unknown_units(con):
    butter = food_id(con, "Butter, salted")
    assert convert_portion(con, butter, 1, "lb").grams == pytest.approx(453.59, abs=0.01)
    assert convert_portion(con, butter, 1, "fillet") is None
    with pytest.raises(ValueError):
        convert_portion(con, butter, 0, "g")
