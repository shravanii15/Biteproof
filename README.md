# Biteproof

Proof for every bite: a grounded calorie tracker.

A calorie and nutrition tracker for home-cooked and mixed dishes, where every
number comes from USDA FoodData Central rather than a language model's guess.

**Status:** live at https://biteproof.onrender.com with sign-in, food search, meal logging,
plate photos and Menu X-Ray (photo estimates not yet evaluated for accuracy). Typed-sentence logging and Ask My Week are not built. See [PLAN.md](PLAN.md).

## Setup

```bash
python -m venv .venv
source .venv/Scripts/activate   # Windows Git Bash; use .venv/bin/activate elsewhere
pip install -e ".[dev]"
pytest
python -m calorie_tracker.ingest   # about 13 MB of USDA downloads
dbt build --project-dir dbt --profiles-dir dbt
```

To run the app, create a free Google OAuth client ID (Google Cloud Console >
APIs & Services > Credentials > OAuth client ID > Web application) and add
`http://localhost:8000` to its authorized JavaScript origins. Then copy
`.env.example` to `.env`, fill in the client ID, and run:

```bash
docker compose up -d db
set -a; source .env; set +a       # load the settings into this shell
python -m calorie_tracker.db      # creates tables and the app role
uvicorn calorie_tracker.api:app
```

Open http://localhost:8000.

To put it online for free, follow [DEPLOY.md](DEPLOY.md).

## Data

Nutrition data: U.S. Department of Agriculture, Agricultural Research Service,
[FoodData Central](https://fdc.nal.usda.gov/) (public domain). `tests/fixtures`
holds a small sample of it, and `vendor/usda` a verified copy of one release.

## Attribution

The idea of a photo-based calorie app comes from
[healthy-u-calories](https://github.com/utkarsh-portfolio/healthy-u-calories)
by Utkarsh (MIT license). No code from it is used here.
