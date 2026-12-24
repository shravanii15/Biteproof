# Biteproof

**Proof for every bite.** A phone-first calorie tracker where an AI reads your food, and every
nutrition value comes from USDA FoodData Central.

**Live:** https://biteproof.onrender.com (sign in with Google; on a phone, add it to your home screen)

| Today | Menu X-Ray | Proof | Taste Passport | Progress |
|---|---|---|---|---|
| ![Daily calories left](docs/screenshots/today.png) | ![Dishes estimated from a menu photo](docs/screenshots/menu-xray.png) | ![USDA source and arithmetic for one ingredient](docs/screenshots/proof.png) | ![Dishes to try in a new cuisine](docs/screenshots/passport.png) | ![Monthly calendar](docs/screenshots/progress.png) |

## The problem

Many photo-based calorie apps show a number you can't check. Biteproof splits the job: a
language model does the part it is suited to (reading a menu, naming foods, estimating
weights), and a database does the arithmetic. Tap **✓ proof** next to an ingredient to see
the USDA entry, the value per 100 g and the sum.

## Features

- **Snap a plate**, review and correct the weights, and answer one follow-up question about
  what a photo can't show, such as cooking oil.
- **Menu X-Ray:** photograph up to four pages of a menu, then search dishes, sort by protein,
  or ask what fits in the calories you have left.
- **Taste Passport:** name dishes you love and rate meals; likely favourites are marked on
  scanned menus, and before a trip it suggests what to order in a cuisine, with reasons. Traits come from ingredient rules, not a model, and the
  172-dish list was written with AI help and is not yet checked. Whether people like the picks has not been tested.
- **Can I Have It?** Name a craving and see how much of it fits today.
- **A daily target** from a short quiz (Mifflin-St Jeor equation, six goals, adults only).
- **Recipes**, a **progress calendar** with a weekly summary and one suggestion, and a shareable
  **Bite Receipt** of your day.
- **Meal reminders** as web push notifications.

| Sign-in | Bite Receipt | Peach theme | Chaos theme |
|---|---|---|---|
| ![Sign-in page](docs/screenshots/sign-in.png) | ![A day's meals as a receipt](docs/screenshots/receipt.png) | ![Peach theme](docs/screenshots/theme-peach.png) | ![Chaos theme](docs/screenshots/theme-chaos.png) |

*Screenshots use demo data and a made-up menu.*

## How a photo becomes numbers

```mermaid
flowchart LR
    A[Photo] --> B[Model: list dishes,<br/>ingredients, weight ranges]
    B --> C[Search USDA foods<br/>for each ingredient]
    C --> D[Model: pick one id<br/>from the shortlist]
    D --> E[Code: values per 100 g<br/>× grams]
    E --> F[Range, confidence,<br/>proof]
```

Guardrails:

- The model is never asked for calories or nutrients, and its output schema has no field for them.
- Only a food id that the search offered is accepted.
- Ingredients with no USDA match are listed as "not counted" rather than guessed.
- A model-written tip that contains a digit is dropped.

The model does estimate **weights**, which is the largest source of error. That is why results
are shown as ranges and every plate weight can be edited.

## Data pipeline

USDA CSV releases → Python ingest (retries, checksums) → **dbt on DuckDB** → a read-only
food warehouse built into the Docker image.

- **13,448 foods** and **35,848 portion sizes** from three USDA datasets: Foundation,
  SR Legacy and FNDDS.
- Duplicate names are resolved by completeness, then dataset, then date.
- A missing nutrient stays null and is never filled with zero.
- dbt tests cover uniqueness, referential integrity and plausible value ranges.

## Engineering notes

- **Search:** ranked matching in plain Python. An inverted index cut the average search from
  117 ms to 22 ms on my development machine, with identical results over a set of 20 queries.
- **Isolation:** PostgreSQL row-level security. The app connects as a restricted role, so a
  query that forgets its `where user_id = ...` still returns only the signed-in user's rows.
- **Sign-in:** Google Sign-In, no passwords. Session tokens are stored hashed, in an HttpOnly,
  Secure, SameSite cookie.
- **Reminders:** a background clock keeps the schedule in memory, so idle minutes don't wake
  the database.
- **Cost:** runs entirely on free tiers, which shaped the design: the warehouse ships inside
  the image, and photo scans are limited to 10 per user per day.
- **Tests:** 57 pytest tests, including user isolation against a real Postgres. CI also builds
  the dbt project and the Docker image.

**Stack:** Python 3.12, FastAPI, DuckDB, dbt, PostgreSQL (Neon), Gemini API, vanilla
JavaScript PWA with no build step, Docker, Render, GitHub Actions.

## Accuracy

Plate-photo estimates are compared with weighed meals from
[Nutrition5k](https://github.com/google-research-datasets/Nutrition5k) (Google Research,
CC BY 4.0). A change to the portion-size instructions was tried on 30 practice dishes, then
scored once on 40 dishes it had not seen:

| Calories, 40 unseen dishes | Before | After |
|---|---|---|
| Mean absolute percentage error | 34.4% | 31.9% |
| Median | 32.5% | 30.3% |
| Within 20% of the weighed value | 11 of 40 | 14 of 40 |
| Average bias | 71 kcal under | 59 kcal under |

The gain is small and could be partly chance: the same instructions scored 32.7% and 34.4%
on two different samples of 40. Always guessing a sample's average dish scored 63.0% on the
first sample. These are cafeteria plates, one overhead photo each, with no user corrections.
Menu estimates have not been evaluated. Scripts and per-dish results are in [eval/](eval/).

## Limitations

- **Photo estimates are rough** (see Accuracy) and tend to run low, so check the weights.
- USDA data is strongest for US foods. Home and restaurant recipes can differ a lot.
- Typed-sentence logging and asking questions about your history are not built.
- Photos are sent to Google's free AI tier, which may use them to improve its products.
- Estimates for healthy adults, not medical advice.

## Run it locally

```bash
python -m venv .venv
source .venv/Scripts/activate   # Windows Git Bash; use .venv/bin/activate elsewhere
pip install -c constraints.txt -e ".[dev]"
pytest
python -m calorie_tracker.ingest   # about 13 MB of USDA downloads
dbt build --project-dir dbt --profiles-dir dbt
```

Create a free Google OAuth client ID (Google Cloud Console > APIs & Services > Credentials >
OAuth client ID > Web application) and add `http://localhost:8000` to its authorized
JavaScript origins. Copy `.env.example` to `.env`, fill in the values, then:

```bash
docker compose up -d db
set -a; source .env; set +a       # load the settings into this shell
python -m calorie_tracker.db      # creates tables and the app role
uvicorn calorie_tracker.api:app
```

Open http://localhost:8000. Photo scans also need a free `GEMINI_API_KEY`. To put it online,
follow [DEPLOY.md](DEPLOY.md). Design decisions are in [PLAN.md](PLAN.md).

## Data and attribution

Nutrition data: U.S. Department of Agriculture, Agricultural Research Service,
[FoodData Central](https://fdc.nal.usda.gov/) (public domain). `tests/fixtures` holds a small
sample of it, and `vendor/usda` a verified copy of one release.

Fonts: Manrope, Instrument Serif and Syne, under the SIL Open Font License.

The idea of a photo-based calorie app comes from
[healthy-u-calories](https://github.com/utkarsh-portfolio/healthy-u-calories) by Utkarsh
(MIT license). No code from it is used here.
