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


def test_hidden_extra_question_is_grounded(monkeypatch, index):
    butter = index.search("butter salted", 1)[0].food
    dish = {
        "name": "Plate", "description": "", "uncertainty": "fat", "tip": "", "ingredients": [],
        "question": "Cooked in butter?",
        "options": [{"label": "No", "food": "", "grams": 0},
                    {"label": "A little", "food": "butter salted", "grams": 5},
                    {"label": "Magic", "food": "unobtainium", "grams": 5}],
    }
    replies = iter([{"dishes": [dish]},
                    {"picks": [{"query": "butter salted", "food_id": butter.food_id}]}])
    monkeypatch.setattr(gemini, "generate_json", lambda *a, **k: next(replies))
    [result] = menu.analyze(index, [("image/jpeg", "x")], menu.PLATE_PROMPT)
    options = result["question"]["options"]
    assert [o["label"] for o in options] == ["No", "A little"]
    assert options[0]["item"] is None
    assert options[1]["item"]["food_id"] == butter.food_id


def test_liquids_and_dough_are_searched_as_what_they_are():
    assert menu.search_terms("chicken broth") == "soup chicken broth ready to serve"
    assert menu.search_terms("beef stock") == "soup beef broth ready to serve"
    assert menu.search_terms("pizza dough") == "bread french or vienna"
    assert menu.search_terms("chicken breast grilled") == "chicken breast grilled"
