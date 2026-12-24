"""One-time setup of a hosted database.

    python -m calorie_tracker.setup_neon

Asks for the owner connection string, creates the tables, and saves the limited
app connection string (the one to give the web host) in `.env.neon`.
"""
import re
import secrets
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from calorie_tracker import db

OUTPUT = Path(".env.neon")


def parse_owner_url(pasted: str) -> str:
    """Accept the string as copied, even wrapped as `psql '...'`."""
    found = re.search(r"postgres(?:ql)?://[^\s'\"]+", pasted)
    if not found or "@" not in found.group():
        raise ValueError("That doesn't look like a postgresql:// connection string")
    if "*" in urlsplit(found.group()).netloc:
        raise ValueError("The password is hidden (****). Show it in Neon, then copy again")
    # table setup needs a direct connection, not the pooler
    return found.group().replace("-pooler.", ".")


def app_url(owner_url: str, password: str) -> str:
    parts = urlsplit(owner_url)
    host = parts.netloc.rsplit("@", 1)[1]
    return urlunsplit(parts._replace(netloc=f"calorie_app:{password}@{host}"))


def main() -> None:
    try:
        owner = parse_owner_url(input("Paste the Neon connection string, then press Enter:\n> "))
    except ValueError as error:
        raise SystemExit(str(error))
    if "--update" in sys.argv:
        db.update_schema(owner)
        print("\nTables are up to date. The app's password is unchanged.")
        return
    password = secrets.token_urlsafe(24)
    db.init_schema(owner, password)
    OUTPUT.write_text(f"DATABASE_URL={app_url(owner, password)}\n", encoding="utf-8")
    print(f"\nTables are ready. The app's connection string is saved in {OUTPUT}.")
    print("Give that value to Render. Don't share it anywhere else.")


if __name__ == "__main__":
    main()
