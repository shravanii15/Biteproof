FROM python:3.12-slim
WORKDIR /app

COPY pyproject.toml constraints.txt ./
COPY src ./src
RUN pip install --no-cache-dir -c constraints.txt .

# Build the food warehouse into the image: the free host has no permanent disk.
COPY dbt ./dbt
COPY vendor ./vendor
RUN python -m calorie_tracker.ingest \
    && dbt build --project-dir dbt --profiles-dir dbt \
    && rm -rf data/raw data/csv dbt/target dbt/logs logs

RUN useradd --no-create-home app
USER app
CMD ["sh", "-c", "exec uvicorn calorie_tracker.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
