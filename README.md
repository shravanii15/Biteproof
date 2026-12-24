# Grounded calorie tracker

A calorie and nutrition tracker for home-cooked and mixed dishes, where every
number comes from USDA FoodData Central rather than a language model's guess.

**Status:** USDA data warehouse and unit conversion work. Meal logging is not built yet. See [PLAN.md](PLAN.md).

## Setup

```bash
python -m venv .venv
source .venv/Scripts/activate   # Windows Git Bash; use .venv/bin/activate elsewhere
pip install -e ".[dev]"
pytest
python -m calorie_tracker.ingest   # about 13 MB of USDA downloads
dbt build --project-dir dbt --profiles-dir dbt
uvicorn calorie_tracker.api:app --reload
```

## Data

Nutrition data: U.S. Department of Agriculture, Agricultural Research Service,
[FoodData Central](https://fdc.nal.usda.gov/) (public domain). `tests/fixtures`
holds a small sample of it.

## Attribution

The idea of a photo-based calorie app comes from
[healthy-u-calories](https://github.com/utkarsh-portfolio/healthy-u-calories)
by Utkarsh (MIT license). No code from it is used here.
