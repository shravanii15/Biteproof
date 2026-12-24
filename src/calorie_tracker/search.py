"""Ranked food search over the warehouse. No AI involved."""
import re
from bisect import bisect_left
from dataclasses import dataclass

import duckdb


def tokens(text: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    # crude singular form so "eggs" matches "egg" and "tomatoes" matches "tomato"
    return [
        w[:-2] if w.endswith("oes") else w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w
        for w in words
    ]


# words USDA uses for the plain, everyday version of a food
GENERIC = {"nfs", "whole", "raw"}


@dataclass(frozen=True)
class Food:
    food_id: int
    name: str
    data_type: str
    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fiber_g: float | None
    has_portions: bool


@dataclass(frozen=True)
class Match:
    food: Food
    score: float


class FoodIndex:
    """All foods with complete macros, held in memory."""

    def __init__(self, con: duckdb.DuckDBPyConnection):
        rows = con.execute(
            """
            select f.food_id, f.name, f.data_type, n.kcal, n.protein_g, n.carbs_g, n.fat_g, n.fiber_g,
                   exists(select 1 from portions p where p.food_id = f.food_id)
            from foods f join nutrients_per_100g n using (food_id)
            where f.has_all_macros
            """
        ).fetchall()
        self.foods = {row[0]: Food(*row) for row in rows}
        self._tokens = {food_id: tokens(food.name) for food_id, food in self.foods.items()}
        self._heads = {food_id: set(tokens(food.name.split(",")[0])) for food_id, food in self.foods.items()}
        # word -> foods containing it, so a search only scores foods that can match
        self._by_word: dict[str, set[int]] = {}
        for food_id, words in self._tokens.items():
            for word in words:
                self._by_word.setdefault(word, set()).add(food_id)
        self._words = sorted(self._by_word)

    def _candidates(self, wanted: list[str]) -> set[int]:
        found: set[int] = set()
        for word in wanted:
            if len(word) <= 2:
                found |= self._by_word.get(word, set())
                continue
            # every indexed word starting with this one sits in one sorted run
            at = bisect_left(self._words, word)
            while at < len(self._words) and self._words[at].startswith(word):
                found |= self._by_word[self._words[at]]
                at += 1
        return found

    def search(self, query: str, limit: int = 10) -> list[Match]:
        wanted = list(dict.fromkeys(tokens(query)))
        if not wanted:
            return []
        matches = []
        for food_id in self._candidates(wanted):
            name = self._tokens[food_id]
            # a query word counts if a name word starts with it
            hits = [w for w in wanted if any(n == w or (len(w) > 2 and n.startswith(w)) for n in name)]
            if not hits:
                continue
            coverage = len(hits) / len(wanted)
            # USDA names run from general to specific: "Egg, whole, raw"
            head = 1.0 if self._heads[food_id] <= set(wanted) else 0.0
            generic = 1.0 if GENERIC.intersection(name) else 0.0
            precision = min(len(hits) / len(name), 1.0)
            score = 0.55 * coverage + 0.2 * head + 0.1 * generic + 0.15 * precision
            matches.append(Match(self.foods[food_id], round(score, 3)))
        matches.sort(key=lambda m: (-m.score, not m.food.has_portions, len(m.food.name), m.food.food_id))
        return matches[:limit]
