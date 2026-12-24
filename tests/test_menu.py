import duckdb
import pytest

from calorie_tracker import gemini, menu
from calorie_tracker.search import FoodIndex


@pytest.fixture(scope="module")
def index(warehouse_path):
    with duckdb.connect(str(warehouse_path), read_only=True) as con:
        yield FoodIndex(con)


def fake_model(monkeypatch, index, tip="Ask for butter on the side", picked=None):
    butter = index.search("butter salted", 1)[0].food
    dish = {
        "name": "Buttered thing", "description": "", "uncertainty": "butter amount unknown", "tip": tip,
        "ingredients": [
            {"food": "butter salted", "grams_low": 5, "grams_typical": 10, "grams_high": 20},
            {"food": "unobtainium", "grams_low": 50, "grams_typical": 90, "grams_high": 100},
        ],
    }
    replies = iter([
        {"dishes": [dish]},
        {"picks": [{"query": "butter salted", "food_id": picked or butter.food_id}]},
    ])
    monkeypatch.setattr(gemini, "generate_json", lambda *a, **k: next(replies))
    return butter


def test_numbers_come_from_usda_not_the_model(monkeypatch, index):
    butter = fake_model(monkeypatch, index)
    [dish] = menu.analyze(index, ("image/jpeg", "x"))
    assert dish["typical"]["kcal"] == pytest.approx(butter.kcal * 0.10)
    assert dish["low"]["kcal"] < dish["typical"]["kcal"] < dish["high"]["kcal"]
    assert dish["items"][0]["food_id"] == butter.food_id
    assert dish["items"][0]["per_100g"]["kcal"] == butter.kcal
    assert dish["missing"] == ["unobtainium"]
    assert dish["confidence"] == "low"


def test_model_cannot_pick_an_unoffered_food_or_add_numbers(monkeypatch, index):
    fake_model(monkeypatch, index, tip="Saves 200 calories", picked=999999999)
    [dish] = menu.analyze(index, ("image/jpeg", "x"))
    assert dish["items"] == []
    assert dish["tip"] == ""


def test_missing_key_is_reported(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(gemini.AIUnavailable):
        gemini.generate_json("hi", {})
