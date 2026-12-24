"""Taste Passport: what you like, and which dishes on a menu look like it.

No model is involved. Traits come from words in a dish's ingredient list, using the
rules below, so every reason shown to the user can be traced to an ingredient.
"""
import csv
import math
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from calorie_tracker import auth, db

router = APIRouter(prefix="/api/taste")

RULES = {
    "spicy": "chili chile jalapeno gochujang kimchi harissa curry sriracha chipotle cayenne berbere wasabi salsa szechuan hot sauce",
    "creamy": "cream butter coconut milk yogurt mayo mayonnaise cheese mascarpone paneer alfredo avocado",
    "tangy": "lemon lime vinegar tamarind yogurt tomato pickle feta kimchi dressing pineapple",
    "sweet": "sugar honey chocolate syrup cake ice cream cookie jam mango banana teriyaki",
    "savory": "soy sauce parmesan mushroom broth miso fish sauce garlic bacon",
    "chicken": "chicken duck turkey",
    "red meat": "beef pork lamb bacon ham sausage steak",
    "seafood": "fish shrimp prawn salmon tuna cod sardine crab clam octopus barnacle seafood",
    "cheese": "cheese paneer mozzarella parmesan feta cheddar mascarpone",
    "rice": "rice risotto",
    "noodles": "noodle pasta spaghetti fettuccine ramen udon macaroni",
    "bread": "bread bun tortilla naan pita dough crust",
    "beans": "bean chickpea lentil dal hummus tofu",
    "veggies": "lettuce spinach cucumber broccoli eggplant cabbage salad zucchini carrot vegetable",
    "egg": "egg",
    "fried": "fried",
    "grilled": "grilled",
}
PHRASES = ("coconut milk", "hot sauce", "soy sauce", "fish sauce", "ice cream")


def _pattern(words: str) -> re.Pattern:
    terms = [p for p in PHRASES if p in words]
    rest = words
    for phrase in terms:
        rest = rest.replace(phrase, "")
    terms += rest.split()
    # whole words, so "ham" doesn't match "hamburger"
    return re.compile(r"\b(?:" + "|".join(map(re.escape, terms)) + r")(?:s|es)?\b")


PATTERNS = {trait: _pattern(words) for trait, words in RULES.items()}


def traits(text: str) -> set[str]:
    text = text.lower()
    return {trait for trait, pattern in PATTERNS.items() if pattern.search(text)}


@lru_cache
def dishes() -> dict[str, dict]:
    with Path(__file__).with_name("dishes.csv").open(encoding="utf-8") as file:
        return {row["name"]: row for row in csv.DictReader(file)}


def _described(row: dict) -> set[str]:
    return traits(f"{row['name']} {row['ingredients']}")


def profile(rated: list[dict]) -> dict[str, float]:
    """Each like adds its traits, each dislike takes them away."""
    weights: dict[str, float] = {}
    for row in rated:
        for trait in _described(row):
            weights[trait] = weights.get(trait, 0) + (1 if row["liked"] else -1)
    return weights


def similarity(weights: dict[str, float], found: set[str]) -> float:
    """Cosine between the taste profile and a dish's traits."""
    size = math.sqrt(sum(w * w for w in weights.values())) * math.sqrt(len(found))
    return sum(weights.get(t, 0) for t in found) / size if size else 0.0


def picks(rated: list[dict], menu: list[str]) -> list[dict | None]:
    """For each menu dish, why it is a likely favourite, or None. At most three."""
    weights = profile(rated)
    liked = [row for row in rated if row["liked"]]
    scored = []
    for position, text in enumerate(menu):
        found = traits(text)
        score = similarity(weights, found)
        closest = max(liked, key=lambda row: len(found & _described(row)), default=None)
        shared = found & _described(closest) if closest else set()
        if score >= 0.4 and len(shared) >= 2:
            reason = sorted(shared, key=lambda t: (-weights.get(t, 0), t))[:3]
            scored.append((score, position, {"like": closest["name"], "traits": reason}))
    result: list[dict | None] = [None] * len(menu)
    for _, position, why in sorted(scored, key=lambda s: (-s[0], s[1]))[:3]:
        result[position] = why
    return result


def travel(rated: list[dict], cuisine: str, k: int = 5) -> dict:
    """Dishes of one cuisine you'd probably love, and a couple you might skip."""
    weights = profile(rated)
    liked = [row for row in rated if row["liked"]]
    known = {row["name"] for row in rated}
    pool = [(d, _described(d)) for d in dishes().values() if d["cuisine"] == cuisine and d["name"] not in known]
    if not liked or not pool:
        return {"love": [], "skip": []}
    scores = {d["name"]: similarity(weights, found) for d, found in pool}
    chosen: list[tuple[dict, set[str]]] = []
    rest = [entry for entry in pool if scores[entry[0]["name"]] > 0.2]
    while rest and len(chosen) < k:
        # a small penalty for resembling what is already listed, so the list has variety
        def value(entry):
            alike = max((len(entry[1] & t) / len(entry[1] | t) for _, t in chosen), default=0)
            return scores[entry[0]["name"]] - 0.25 * alike

        best = max(rest, key=value)
        rest.remove(best)
        chosen.append(best)

    def card(dish: dict, found: set[str]) -> dict:
        closest = max(liked, key=lambda row: len(found & _described(row)))
        shared = found & _described(closest)
        return {
            "name": dish["name"], "ingredients": dish["ingredients"],
            "like": closest["name"] if shared else None,
            "traits": sorted(shared, key=lambda t: (-weights.get(t, 0), t))[:3],
        }

    listed = {d["name"] for d, _ in chosen}
    unlikely = sorted(
        (e for e in pool if e[0]["name"] not in listed and scores[e[0]["name"]] < 0.25),
        key=lambda e: (scores[e[0]["name"]], e[0]["name"]),
    )[:2]
    skip = [
        {**card(d, found), "unusual": sorted(t for t in found if weights.get(t, 0) <= 0)[:3]}
        for d, found in unlikely
    ]
    return {"love": [card(d, found) for d, found in chosen], "skip": skip}


class Rating(BaseModel):
    """Either a dish from our list, or a meal described by the USDA foods in it."""

    name: str = Field(min_length=1, max_length=80)
    liked: bool = True
    food_names: list[str] = Field(default=[], max_length=50)


class Menu(BaseModel):
    dishes: list[str] = Field(max_length=100)


def _rated(user_id) -> list[dict]:
    with db.connect(user_id) as con:
        return con.execute(
            "select name, ingredients, liked from tastes where user_id = %s order by name", [user_id]
        ).fetchall()


@router.get("")
def my_taste(user: dict = Depends(auth.current_user)) -> dict:
    rated = _rated(user["user_id"])
    weights = profile(rated)
    top = sorted((t for t, w in weights.items() if w > 0), key=lambda t: (-weights[t], t))[:5]
    return {
        "rated": [{"name": r["name"], "liked": r["liked"]} for r in rated], "top": top,
        "cuisines": sorted({d["cuisine"] for d in dishes().values()}),
    }


@router.get("/travel")
def suggestions(cuisine: str = Query(max_length=40), user: dict = Depends(auth.current_user)) -> dict:
    return travel(_rated(user["user_id"]), cuisine)


@router.get("/dishes")
def find_dishes(q: str = Query(min_length=1, max_length=60), user: dict = Depends(auth.current_user)) -> list[dict]:
    wanted = q.lower()
    found = [d for d in dishes().values() if wanted in f"{d['name']} {d['cuisine']}".lower()]
    # the plain name first ("tacos" before "tacos al pastor"), then names starting with it
    found.sort(key=lambda d: (d["name"] != wanted, not d["name"].startswith(wanted), len(d["name"])))
    return found[:8]


@router.put("", status_code=204)
def rate(body: Rating, user: dict = Depends(auth.current_user)) -> None:
    if body.food_names:
        ingredients = "; ".join(body.food_names)[:2000]
    elif body.name in dishes():
        ingredients = dishes()[body.name]["ingredients"]
    else:
        raise HTTPException(422, "Pick a dish from the list")
    with db.connect(user["user_id"]) as con:
        con.execute(
            """insert into tastes (user_id, name, ingredients, liked) values (%s, %s, %s, %s)
               on conflict (user_id, name) do update
               set ingredients = excluded.ingredients, liked = excluded.liked""",
            [user["user_id"], body.name, ingredients, body.liked],
        )


@router.delete("", status_code=204)
def forget(name: str = Query(max_length=80), user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        con.execute("delete from tastes where user_id = %s and name = %s", [user["user_id"], name])


@router.post("/match")
def match(body: Menu, user: dict = Depends(auth.current_user)) -> list[dict | None]:
    return picks(_rated(user["user_id"]), [d[:2000] for d in body.dishes])
