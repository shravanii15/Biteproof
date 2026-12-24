from datetime import datetime, timedelta, timezone

from calorie_tracker import reminders

NOON_NEW_YORK = datetime(2026, 6, 1, 16, 10, tzinfo=timezone.utc)  # 12:10 there


def due(sent=None, now=NOON_NEW_YORK, last_meal=None):
    return list(reminders.due({"lunch": "12:00"}, sent or {}, "America/New_York", now, last_meal))


def test_due_once_in_local_time():
    assert due() == [("lunch", "2026-06-01", True)]
    assert due(sent={"lunch": "2026-06-01"}) == []
    assert due(now=NOON_NEW_YORK - timedelta(minutes=30)) == []
    assert due(now=NOON_NEW_YORK + timedelta(hours=3)) == []


def test_no_nudge_after_logging():
    assert due(last_meal=NOON_NEW_YORK - timedelta(minutes=30)) == [("lunch", "2026-06-01", False)]


def test_same_secret_same_keys():
    private, public = reminders.keys("x" * 40)
    assert reminders.keys("x" * 40) == (private, public)
    assert len(public) == 87 and len(private) == 43
