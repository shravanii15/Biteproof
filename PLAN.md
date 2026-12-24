# Plan

## Audit (2026-12-23)

### healthy-u-calories (MIT, Copyright 2025 Utkarsh)

- **Stack:** Python, Streamlit, `google.generativeai`, python-dotenv.
- **Structure:** `app.py`, `requirements.txt`, `README.md`, `LICENSE`, `.gitignore`, `.env`.
- **What it does:** uploads a food photo and asks Gemini for calories and advice.
- **Problems (from reading the code, not running it):** nutrition numbers come
  straight from an LLM; it calls `gemini-1.5-flash`, which is likely retired;
  submitting without an image raises an error; an API key is committed in `.env`.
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

- **DuckDB** for USDA food data (built by dbt, read-only at run time).
- **Postgres** for meal logs: Ask My Week needs a read-only database role, which
  DuckDB does not have. Its queries also need food and nutrient tables, so those
  will be copied into Postgres after each dbt build.

## Milestones

- [ ] 1. Audit, plan, skeleton, CI (CI not yet run on GitHub)
- [x] 2. USDA ingestion, dbt models and tests, unit conversion
- [ ] 3. Agent with four tools, text meal logging, core test set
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
