"""Bitey: meal reminders sent as web push notifications.

A background thread checks the schedule every 30 seconds while the server is awake.
Something outside has to keep a free server awake (see DEPLOY.md). REMINDER_SECRET
derives the push signing key and protects /api/reminders/run.
"""
import base64
import hashlib
import hmac
import json
import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, Header, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator
from pywebpush import WebPushException, webpush

from calorie_tracker import auth, db

router = APIRouter(prefix="/api/reminders")

# a late scheduler run still delivers, but lunch is not announced at dinner
LATE = timedelta(hours=2)
# already logged around this meal, so there is nothing to remind about
RECENT = timedelta(minutes=30)
# only the browser makers' push services; the server must not call arbitrary URLs
PUSH_HOSTS = ("fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com")
# about logging, never about how much someone ate
LINES = {
    "breakfast": [
        "Coffee doesn't count as a personality. What did you eat? ☕",
        "Your toast called. It wants to be remembered 🍞",
        "Plot twist: you actually had breakfast today? Show me 👀",
        "Good morning, main character. What's fuelling the episode? 🎬",
        "I've been up for hours waiting for egg news 🍳",
    ],
    "lunch": [
        "That desk salad won't log itself 🥗",
        "Spill. Not the soup, the lunch details 🍜",
        "Your lunch had a great run. Give it a proper send-off 🌯",
        "I smelled something good and I have questions 🕵️",
        "Meeting could've been an email. Lunch should be a photo 📸",
    ],
    "dinner": [
        "Tonight's episode: what was on the plate? 🍿",
        "Chef's kiss or cereal over the sink? No judgement 🥣",
        "Dinner tea, please. I'm all ears 🫖",
        "You ate. I saw nothing. Help me out 🙈",
        "Last call for today's food gossip 🌙",
    ],
}
Slot = Literal["breakfast", "lunch", "dinner"]


def _secret() -> str:
    secret = os.environ.get("REMINDER_SECRET", "").strip()
    return secret if len(secret) >= 32 else ""


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def keys(secret: str) -> tuple[str, str]:
    """(private, public) push signing keys; the same secret always gives the same pair."""
    number = int.from_bytes(hashlib.sha256(f"bitey-vapid:{secret}".encode()).digest())
    private = ec.derive_private_key(number, ec.SECP256R1())
    point = private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return _b64(number.to_bytes(32)), _b64(point)


def due(slots: dict, sent: dict, zone: str, now: datetime, last_meal: datetime | None):
    """(slot, local date, worth sending) for every reminder whose time has come."""
    local = now.astimezone(ZoneInfo(zone))
    today = local.date().isoformat()
    for slot, clock in slots.items():
        hour, minute = map(int, clock.split(":"))
        at = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if at <= local < at + LATE and sent.get(slot) != today:
            yield slot, today, last_meal is None or last_meal < at - RECENT


class Keys(BaseModel):
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=10, max_length=100)


class Subscription(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: Keys

    @field_validator("endpoint")
    @classmethod
    def known_push_service(cls, value: str) -> str:
        parts = urlsplit(value)
        host = parts.hostname or ""
        if parts.scheme != "https" or not any(host == h or host.endswith(f".{h}") for h in PUSH_HOSTS):
            raise ValueError("Not a push service")
        return value


class Settings(BaseModel):
    subscription: Subscription
    timezone: str = Field(max_length=64)
    slots: dict[Slot, str] = Field(min_length=1)

    @field_validator("timezone")
    @classmethod
    def real_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown time zone") from None
        return value

    @field_validator("slots")
    @classmethod
    def clock_times(cls, value: dict) -> dict:
        for clock in value.values():
            datetime.strptime(clock, "%H:%M")
        return value


def _push(row: dict, title: str, body: str) -> bool:
    """Send one notification. False if the phone no longer wants them."""
    try:
        webpush(
            {"endpoint": row["endpoint"], "keys": {"p256dh": row["p256dh"], "auth": row["auth"]}},
            json.dumps({"title": title, "body": body}),
            vapid_private_key=keys(_secret())[0],
            vapid_claims={"sub": os.environ.get("PUBLIC_URL", "https://biteproof.onrender.com")},
            ttl=int(LATE.total_seconds()),
            timeout=10,
        )
    except WebPushException as error:
        if error.response is not None and error.response.status_code in (404, 410):
            return False
        raise
    return True


def _forget(user_id, endpoint: str) -> None:
    with db.connect(user_id) as con:
        con.execute("delete from push_subscriptions where endpoint = %s and user_id = %s", [endpoint, user_id])


@router.get("")
def settings(user: dict = Depends(auth.current_user)) -> dict:
    if not _secret():
        return {"public_key": None, "slots": None}
    with db.connect(user["user_id"]) as con:
        row = con.execute(
            "select slots from push_subscriptions where user_id = %s limit 1", [user["user_id"]]
        ).fetchone()
    return {"public_key": keys(_secret())[1], "slots": row and row["slots"]}


@router.put("", status_code=204)
def save(body: Settings, user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        con.execute(
            """insert into push_subscriptions (user_id, endpoint, p256dh, auth, timezone, slots)
               values (%s, %s, %s, %s, %s, %s)
               on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh,
                   auth = excluded.auth, timezone = excluded.timezone, slots = excluded.slots,
                   -- a time the user has just changed may ring again today
                   sent = coalesce((select jsonb_object_agg(key, value)
                       from jsonb_each(push_subscriptions.sent)
                       where push_subscriptions.slots ->> key = excluded.slots ->> key), '{}')""",
            [user["user_id"], body.subscription.endpoint, body.subscription.keys.p256dh,
             body.subscription.keys.auth, body.timezone, Jsonb(body.slots)],
        )
    forget_schedule()


@router.delete("", status_code=204)
def stop(user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        con.execute("delete from push_subscriptions where user_id = %s", [user["user_id"]])
    forget_schedule()


@router.post("/test")
def test_notification(user: dict = Depends(auth.current_user)) -> dict[str, int]:
    if not _secret():
        raise HTTPException(503, "Reminders aren't set up yet")
    with db.connect(user["user_id"]) as con:
        rows = con.execute(
            "select * from push_subscriptions where user_id = %s", [user["user_id"]]
        ).fetchall()
    sent = 0
    for row in rows:
        try:
            if _push(row, "Bitey 🐣", "It's Bitey 👋 I'll be nosy at meal times. Politely."):
                sent += 1
            else:
                _forget(user["user_id"], row["endpoint"])
        except Exception:  # noqa: BLE001 - reported as "nothing sent"
            pass
    return {"sent": sent}


# the schedule is kept in memory so an idle minute never wakes the database
_schedule: list[dict] | None = None


def forget_schedule() -> None:
    global _schedule
    _schedule = None


def _targets() -> list[dict]:
    with db.connect() as con:
        return con.execute("select * from reminder_targets()").fetchall()


def send_due(now: datetime) -> dict[str, int]:
    global _schedule
    counts = {"sent": 0, "failed": 0}
    if _schedule is None:
        _schedule = _targets()
    if not any(next(due(r["slots"], r["sent"], r["timezone"], now, None), None) for r in _schedule):
        return counts
    for row in _targets():  # fresh: who has logged, and what has already gone out
        for slot, today, wanted in due(row["slots"], row["sent"], row["timezone"], now, row["last_meal"]):
            # claimed first, so two runs can't both send and a failure isn't repeated
            with db.connect(row["user_id"]) as con:
                claimed = con.execute(
                    """update push_subscriptions set sent = sent || %s
                       where user_id = %s and endpoint = %s and sent ->> %s is distinct from %s""",
                    [Jsonb({slot: today}), row["user_id"], row["endpoint"], slot, today],
                ).rowcount
            if not claimed or not wanted:
                continue
            line = LINES[slot][now.toordinal() % len(LINES[slot])]
            try:
                if _push(row, "Bitey 🐣", line):
                    counts["sent"] += 1
                else:
                    _forget(row["user_id"], row["endpoint"])
            except Exception as error:  # noqa: BLE001 - one bad phone must not stop the rest
                print(f"Reminder failed: {type(error).__name__}")
                counts["failed"] += 1
    forget_schedule()  # `sent` has changed
    return counts


def start_clock() -> threading.Event | None:
    """Check for due reminders in the background. Set the returned event to stop."""
    if not (_secret() and db.database_url()):
        return None
    stop_clock = threading.Event()

    def tick() -> None:
        while not stop_clock.wait(30):
            try:
                send_due(datetime.now(timezone.utc))
            except Exception as error:  # noqa: BLE001 - try again on the next tick
                print(f"Reminder check failed: {type(error).__name__}")

    threading.Thread(target=tick, daemon=True, name="reminders").start()
    return stop_clock


@router.post("/run")
def run(x_reminder_key: str = Header(default="")) -> dict[str, int]:
    secret = _secret()
    if not secret or not hmac.compare_digest(x_reminder_key.encode(), secret.encode()):
        raise HTTPException(401, "Not allowed")
    forget_schedule()
    return send_due(datetime.now(timezone.utc))
