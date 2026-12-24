"""Sign-in, meal logging and user isolation against a real Postgres.

Set TEST_DATABASE_ADMIN_URL to a disposable database; its meal data is wiped.
"""
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from fastapi.testclient import TestClient

from calorie_tracker import api, auth, db

ADMIN_URL = os.environ.get("TEST_DATABASE_ADMIN_URL")
pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="TEST_DATABASE_ADMIN_URL is not set")
# roles are shared by every database on a server, so reuse the local password
APP_PASSWORD = os.environ.get("APP_DB_PASSWORD", "local-dev-only")
RANGE = {"start": "2026-01-01T00:00:00Z", "end": "2027-01-01T00:00:00Z"}


@pytest.fixture
def client_for(warehouse_path, monkeypatch):
    parts = urlsplit(ADMIN_URL)
    app_url = urlunsplit(parts._replace(netloc=f"calorie_app:{APP_PASSWORD}@{parts.hostname}:{parts.port}"))
    db.init_schema(ADMIN_URL, APP_PASSWORD)
    with psycopg.connect(ADMIN_URL) as con:
        con.execute("truncate users cascade")
    monkeypatch.setenv("DATABASE_URL", app_url)
    monkeypatch.setenv("WAREHOUSE_PATH", str(warehouse_path))
    monkeypatch.setattr(auth, "verify_google_token", lambda name: {"sub": name, "given_name": name})
    api.warehouse.cache_clear()

    def sign_in(name):
        client = TestClient(api.app, base_url="https://testserver")
        assert client.post("/api/auth/google", json={"credential": name}).status_code == 200
        return client

    yield sign_in
    api.warehouse.cache_clear()


def log_butter(client):
    food = client.get("/api/foods", params={"q": "butter salted"}).json()[0]
    item = {"food_id": food["food_id"], "amount": 2, "unit": "tbsp"}
    response = client.post("/api/meals", json={"items": [item], "eaten_at": "2026-06-01T08:00:00Z"})
    assert response.status_code == 201
    return response.json()["meal_id"]


def test_signed_out_requests_are_rejected(client_for):
    anonymous = TestClient(api.app, base_url="https://testserver")
    assert anonymous.get("/api/meals", params=RANGE).status_code == 401
    assert anonymous.get("/api/foods", params={"q": "egg"}).status_code == 401


def test_logged_meal_comes_back_with_usda_numbers(client_for):
    client = client_for("asha")
    log_butter(client)
    item = client.get("/api/meals", params=RANGE).json()[0]["items"][0]
    assert item["food_id"]
    assert item["kcal"] == pytest.approx(717 * item["grams"] / 100, rel=0.05)


def test_saved_grams_match_the_portion_the_user_picked(client_for):
    client = client_for("asha")
    bread = client.get("/api/foods", params={"q": "bread whole wheat"}).json()[0]["food_id"]
    for portion in client.get(f"/api/foods/{bread}/portions").json():
        item = {"food_id": bread, "amount": 2, "unit": portion["unit"]}
        assert client.post("/api/meals", json={"items": [item]}).status_code == 201
        saved = client.get("/api/meals", params={**RANGE, "end": "2028-01-01T00:00:00Z"}).json()[0]["items"][0]
        assert saved["grams"] == pytest.approx(2 * portion["grams"])


def test_users_cannot_see_or_delete_each_others_meals(client_for):
    asha, ben = client_for("asha"), client_for("ben")
    meal_id = log_butter(asha)
    assert ben.get("/api/meals", params=RANGE).json() == []
    assert ben.delete(f"/api/meals/{meal_id}").status_code == 404
    assert len(asha.get("/api/meals", params=RANGE).json()) == 1


def test_database_blocks_reads_even_without_a_user_filter(client_for):
    log_butter(client_for("asha"))
    with db.connect() as con:
        assert con.execute("select count(*) as n from meals").fetchone()["n"] == 0
        assert con.execute("select count(*) as n from meal_items").fetchone()["n"] == 0


def test_logout_and_account_deletion(client_for):
    client = client_for("asha")
    log_butter(client)
    assert client.delete("/api/me").status_code == 204
    with psycopg.connect(ADMIN_URL) as con:
        assert con.execute("select count(*) from meals").fetchone()[0] == 0

    client = client_for("ben")
    token = client.cookies["session"]
    client.post("/api/auth/logout")
    client.cookies.set("session", token)
    assert client.get("/api/me").status_code == 401


def test_profile_gives_targets_and_stays_private(client_for):
    asha, ben = client_for("asha"), client_for("ben")
    profile = {"sex": "female", "age": 25, "height_cm": 165, "weight_kg": 60,
               "activity": "light", "goal": "maintain"}
    assert asha.put("/api/profile", json=profile).json()["targets"]["kcal"] == 1850
    assert asha.get("/api/profile").json()["profile"]["weight_kg"] == 60
    assert ben.get("/api/profile").json() == {"profile": None, "targets": None}
    assert asha.put("/api/profile", json={**profile, "age": 15}).status_code == 422
    assert asha.delete("/api/profile").status_code == 204
    assert asha.get("/api/profile").json()["targets"] is None


def test_recipe_logs_one_serving_and_stays_private(client_for):
    asha, ben = client_for("asha"), client_for("ben")
    butter = asha.get("/api/foods", params={"q": "butter salted"}).json()[0]["food_id"]
    recipe = {"name": "Big batch", "servings": 4,
              "items": [{"food_id": butter, "amount": 200, "unit": "g"}]}
    recipe_id = asha.post("/api/recipes", json=recipe).json()["recipe_id"]
    [saved] = asha.get("/api/recipes").json()
    assert saved["per_serving"]["kcal"] == pytest.approx(717 * 0.5, rel=0.05)
    assert ben.get("/api/recipes").json() == []
    assert ben.post(f"/api/recipes/{recipe_id}/log").status_code == 404
    assert asha.post(f"/api/recipes/{recipe_id}/log").status_code == 201
    [meal] = asha.get("/api/meals", params={**RANGE, "end": "2028-01-01T00:00:00Z"}).json()
    assert meal["items"][0]["grams"] == pytest.approx(50)
    assert meal["name"] == "Big batch"
    assert asha.delete(f"/api/recipes/{recipe_id}").status_code == 204


def test_reminders_send_once_and_stay_private(client_for, monkeypatch):
    from calorie_tracker import reminders

    secret = "s" * 40
    monkeypatch.setenv("REMINDER_SECRET", secret)
    sent = []
    monkeypatch.setattr(reminders, "_push", lambda row, title, body: sent.append(body) or True)
    asha, ben = client_for("asha"), client_for("ben")
    clock = datetime.now(timezone.utc).strftime("%H:%M")
    body = {
        "subscription": {"endpoint": "https://web.push.apple.com/abc",
                         "keys": {"p256dh": "p" * 40, "auth": "a" * 20}},
        "timezone": "UTC", "slots": {"lunch": clock},
    }
    assert asha.put("/api/reminders", json=body).status_code == 204
    bad = {**body, "subscription": {**body["subscription"], "endpoint": "https://example.com/x"}}
    assert asha.put("/api/reminders", json=bad).status_code == 422
    assert ben.get("/api/reminders").json()["slots"] is None

    anyone = TestClient(api.app, base_url="https://testserver")
    assert anyone.post("/api/reminders/run", headers={"X-Reminder-Key": "wrong"}).status_code == 401
    run = lambda: anyone.post("/api/reminders/run", headers={"X-Reminder-Key": secret}).json()
    assert run()["sent"] == 1
    assert run()["sent"] == 0
    assert len(sent) == 1
    # saving the same time again stays quiet; a new time may ring again today
    assert asha.put("/api/reminders", json=body).status_code == 204
    assert run()["sent"] == 0
    earlier = (datetime.now(timezone.utc) - timedelta(minutes=1)).strftime("%H:%M")
    if earlier != clock and earlier < clock:
        assert asha.put("/api/reminders", json={**body, "slots": {"lunch": earlier}}).status_code == 204
        assert run()["sent"] == 1


def test_goal_preview_stores_nothing(client_for):
    asha = client_for("asha")
    body = {"sex": "female", "age": 30, "height_cm": 165, "weight_kg": 65,
            "activity": "light", "goal": "maintain"}
    options = asha.post("/api/profile/preview", json=body).json()
    assert options["lose"]["kcal"] < options["maintain"]["kcal"] < options["gain"]["kcal"]
    assert asha.get("/api/profile").json()["profile"] is None


def test_tastes_stay_private_and_only_listed_dishes_are_accepted(client_for):
    asha, ben = client_for("asha"), client_for("ben")
    assert asha.put("/api/taste", json={"name": "butter chicken"}).status_code == 204
    assert asha.put("/api/taste", json={"name": "made up dish"}).status_code == 422
    assert asha.get("/api/taste").json()["rated"] == [{"name": "butter chicken", "liked": True}]
    assert ben.get("/api/taste").json()["rated"] == []
    menu = {"dishes": ["chicken, butter, cream, tomato"]}
    assert asha.post("/api/taste/match", json=menu).json()[0]["like"] == "butter chicken"
    assert ben.post("/api/taste/match", json=menu).json() == [None]
    assert asha.delete("/api/taste", params={"name": "butter chicken"}).status_code == 204
