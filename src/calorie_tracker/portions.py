"""Turn a household amount into grams using a food's USDA portions."""
from dataclasses import dataclass
from statistics import median

import duckdb

MASS_GRAMS = {"g": 1.0, "kg": 1000.0, "oz": 28.349523, "lb": 453.59237}
# US volume units in millilitres
VOLUME_ML = {"ml": 1.0, "tsp": 4.928922, "tbsp": 14.786765, "fl_oz": 29.57353, "cup": 236.588236}


@dataclass(frozen=True)
class Grams:
    grams: float
    low: float
    high: float
    sources: tuple[str, ...]  # USDA portion descriptions used; empty for mass units


def _scaled(amount: float, per_unit: list[float], sources: list[str]) -> Grams:
    return Grams(
        grams=amount * median(per_unit),
        low=amount * min(per_unit),
        high=amount * max(per_unit),
        sources=tuple(sources),
    )


def convert_portion(
    con: duckdb.DuckDBPyConnection, food_id: int, amount: float, unit: str
) -> Grams | None:
    """Return grams with a range, or None if USDA gives no way to convert."""
    if amount <= 0:
        raise ValueError("amount must be positive")
    text = unit.strip().lower()
    if text not in MASS_GRAMS and text not in VOLUME_ML:
        row = con.execute("select unit from unit_aliases where alias = ?", [text]).fetchone()
        text = row[0] if row else text
    if text in MASS_GRAMS:
        return _scaled(amount, [MASS_GRAMS[text]], [])

    rows = con.execute(
        "select unit, grams, description from portions where food_id = ? order by portion_id",
        [food_id],
    ).fetchall()
    exact = [(grams, description) for u, grams, description in rows if u == text]
    if not exact and text in VOLUME_ML:
        # derive from another volume, e.g. tbsp from this food's cup weight
        exact = [
            (grams * VOLUME_ML[text] / VOLUME_ML[u], description)
            for u, grams, description in rows
            if u in VOLUME_ML
        ]
    if not exact:
        return None
    return _scaled(amount, [g for g, _ in exact], [d for _, d in exact])
