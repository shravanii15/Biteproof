# Plan

## Audit (2026-12-23)

### healthy-u-calories (MIT, Copyright 2025 Utkarsh)

- **Stack:** Python, Streamlit, `google.generativeai`, python-dotenv.
- **Structure:** `app.py`, `requirements.txt`, `README.md`, `LICENSE`, `.gitignore`, `.env`.
- **What it does:** uploads a food photo and asks Gemini for calories and advice.
- **Problems (from reading the code, not running it):** nutrition numbers come
  straight from an LLM; it calls `gemini-1.5-flash`, which is likely retired;
  submitting without an image raises an error.
- **Decision:** reuse no code.

### REA (MIT, Copyright 2026 morluto)

- **Stack:** TypeScript/Node CLI and MCP server. Only the README, license and
  package file were reviewed; it was not installed or run.
- **What it does:** helps a coding agent analyze apps, websites and binaries.
- **Decision:** not used. Nothing in scope needs reverse engineering.

## Reused and replaced

| Existing | Replaced with | Why |
|---|---|---|
| Gemini guesses calories | Claude agent that looks up USDA entries | Every number must be traceable |
| Single Streamlit script | FastAPI plus a light frontend | Typed, testable API |
| No data layer | USDA data in DuckDB, modeled with dbt | Source of all nutrition values |
| No tests | pytest, dbt tests, GitHub Actions | Measured quality |

## Stack decisions

The project must cost nothing to run and work on phones for anyone.

- **AI:** Gemini free tier, not the Claude API (which is paid). One call splits a
  meal or menu into ingredients; code does the USDA lookups. The provider is
  swappable, and users may add their own free key.
- **Works without AI:** search, portions and meal logging never call a model.
- **Frontend:** installable web app served by FastAPI, not Streamlit.
- **Accounts:** Sign in with Google; no passwords stored. Postgres row-level
  security keeps each user's meals private.
- **Hosting:** Render (web) and Neon (Postgres) free plans.
- **DuckDB** for USDA food data, read-only at run time.
- **Postgres** for users and meals. Ask My Week will need food tables copied into
  it and a separate read-only role.

Free limits can change. Google may use free-tier AI input to improve its
products, so the app must say so before sending anything.

## Milestones

- [ ] 1. Audit, plan, skeleton, CI (CI not yet run on GitHub)
- [x] 2. USDA ingestion, dbt models and tests, unit conversion
- [ ] 3. Search, sign-in, logging and web app (done); AI text logging, recipes
  and core test set (to do)
- [ ] 4. Core evaluation: LLM-only vs keyword baseline vs grounded
- [ ] 5. Menu X-Ray and its evaluation
- [ ] 6. Ask My Week, guardrails and 50-question evaluation
- [ ] 7. Docker, live demo, README, demo video

## Evaluation integrity

- Report hand-built USDA meals separately from published recipes: they share a
  data source with the grounded agent and would flatter it.
- Published recipe labels are often calculated estimates; list this as a limitation.
- Fix the held-out split before any prompt tuning.
- Start collecting recipes in week 1.

## Carried into step 3

- Some foods have no household portions, so `search_food` should prefer ones that do.
- Portions with unit `other` keep their description for the agent to choose from.

## Scope change (2026-12-23)

Daily calorie and macro targets were out of scope for version 1. They were added
at the owner's request, for adults only, with a calorie floor, no deficit for
underweight users, and none during pregnancy or breastfeeding.
