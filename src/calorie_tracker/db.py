"""Postgres storage for users, sessions and meals.

The app connects as the `calorie_app` role. Row-level security limits that role to
the rows of the user named in `app.user_id`, so a query that forgets its
`where user_id = ...` still cannot read anyone else's meals.
"""
import os
import re
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

SCHEMA = Path(__file__).with_name("schema.sql")


def database_url() -> str:
    """DATABASE_URL, forgiving a pasted `DATABASE_URL=` prefix, quotes or newline."""
    value = os.environ.get("DATABASE_URL", "").strip()
    found = re.search(r"postgres(?:ql)?://[^\s'\"]+", value)
    return found.group() if found else value


def init_schema(admin_url: str, app_password: str) -> None:
    """Create tables, the app role and its policies. Safe to run repeatedly."""
    with psycopg.connect(admin_url) as con:
        exists = con.execute("select 1 from pg_roles where rolname = 'calorie_app'").fetchone()
        verb = "alter" if exists else "create"
        con.execute(
            psycopg.sql.SQL("{} role calorie_app login password {}").format(
                psycopg.sql.SQL(verb), psycopg.sql.Literal(app_password)
            )
        )
        con.execute(SCHEMA.read_text(encoding="utf-8"))


@lru_cache
def _pool(url: str) -> ConnectionPool:
    """Reuses connections: opening one to a hosted database takes longer than the query."""
    return ConnectionPool(
        url, min_size=0, max_size=5, max_idle=120, open=True,
        kwargs={"row_factory": dict_row}, check=ConnectionPool.check_connection,
    )


@contextmanager
def connect(user_id: str | None = None):
    """One transaction as the app role, optionally scoped to a user."""
    with _pool(database_url()).connection() as con:
        if user_id is not None:
            con.execute("select set_config('app.user_id', %s, true)", [str(user_id)])
        yield con


def update_schema(admin_url: str) -> None:
    """Apply new tables and policies. Leaves the app role and its password alone."""
    with psycopg.connect(admin_url) as con:
        con.execute(SCHEMA.read_text(encoding="utf-8"))


def diagnose() -> str:
    """Why the database is unusable, in words that never include the settings."""
    url = database_url()
    if not url:
        return "DATABASE_URL is not set"
    if not url.startswith(("postgresql://", "postgres://")):
        return "DATABASE_URL does not contain a postgresql:// connection string"
    try:
        with psycopg.connect(url, connect_timeout=10) as con:
            user = con.execute("select current_user").fetchone()[0]
            if user != "calorie_app":
                return "DATABASE_URL must use the calorie_app user"
            con.execute("select 1 from sessions limit 1")
    except psycopg.ProgrammingError:
        return "DATABASE_URL is not a valid connection string"
    except psycopg.errors.UndefinedTable:
        return "the tables are missing"
    except psycopg.OperationalError as error:
        if "password authentication failed" in str(error):
            return "the database rejected the password"
        return "cannot reach the database server"
    except psycopg.Error as error:
        return f"database error {error.sqlstate}"
    return "ok"


def main() -> None:
    init_schema(os.environ["DATABASE_ADMIN_URL"], os.environ["APP_DB_PASSWORD"])
    print("Schema is ready")


if __name__ == "__main__":
    main()
