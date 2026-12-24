"""Sign in with Google, then a session cookie. No passwords are ever stored."""
import hashlib
import os
import secrets
from datetime import timedelta

from fastapi import Cookie, HTTPException
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from calorie_tracker import db

COOKIE = "session"
SESSION_LIFE = timedelta(days=30)


def verify_google_token(credential: str) -> dict:
    client_id = os.environ.get("GOOGLE_CLIENT_ID")
    if not client_id:
        raise HTTPException(503, "Sign-in is not configured")
    try:
        return id_token.verify_oauth2_token(credential, google_requests.Request(), client_id)
    except ValueError:
        raise HTTPException(401, "Google sign-in failed") from None


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(claims: dict) -> str:
    token = secrets.token_urlsafe(32)
    with db.connect() as con:
        user = con.execute(
            """insert into users (google_sub, name) values (%s, %s)
               on conflict (google_sub) do nothing returning user_id""",
            [claims["sub"], claims.get("given_name") or claims.get("name") or "friend"],
        ).fetchone() or con.execute(
            "select user_id from users where google_sub = %s", [claims["sub"]]
        ).fetchone()
        con.execute("delete from sessions where expires_at < now()")
        con.execute(
            "insert into sessions values (%s, %s, now() + %s)",
            [_hash(token), user["user_id"], SESSION_LIFE],
        )
    return token


def end_session(token: str) -> None:
    with db.connect() as con:
        con.execute("delete from sessions where token_hash = %s", [_hash(token)])


def current_user(session: str | None = Cookie(default=None)) -> dict:
    if session:
        with db.connect() as con:
            user = con.execute(
                """select u.user_id, u.name from sessions s join users u using (user_id)
                   where s.token_hash = %s and s.expires_at > now()""",
                [_hash(session)],
            ).fetchone()
        if user:
            return user
    raise HTTPException(401, "Please sign in")
