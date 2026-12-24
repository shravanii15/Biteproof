"""Daily nutrition targets from body measurements. General estimates, not medical advice.

Resting energy: Mifflin-St Jeor equation. Fibre: 14 g per 1,000 kcal (US Dietary
Guidelines). Nothing here uses a language model.
"""
from typing import Literal

from pydantic import BaseModel, Field

ACTIVITY = {"sedentary": 1.2, "light": 1.375, "moderate": 1.55, "active": 1.725, "athlete": 1.9}
FLOOR = {"female": 1200, "male": 1500}
PROTEIN_PER_KG = {
    "lose_gentle": 1.4, "lose": 1.6, "recomp": 1.8, "maintain": 1.0, "perform": 1.6, "gain": 1.6,
}
# daily calories below maintenance: (at most this many, at most this share)
DEFICIT = {"lose_gentle": (250, 0.1), "lose": (500, 0.2), "recomp": (200, 0.08)}
KCAL_PER_KG = 7700  # rough energy in a kilogram of body weight
UNDERWEIGHT_BMI = 18.5


class Profile(BaseModel):
    sex: Literal["female", "male"]
    age: int = Field(ge=18, le=100)  # adults only
    height_cm: float = Field(ge=120, le=230)
    weight_kg: float = Field(ge=35, le=300)
    activity: Literal["sedentary", "light", "moderate", "active", "athlete"]
    goal: Literal["lose_gentle", "lose", "recomp", "maintain", "perform", "gain"]


class Targets(BaseModel):
    kcal: int
    protein_g: int
    carbs_g: int
    fat_g: int
    fiber_g: int
    maintenance_kcal: int
    resting_kcal: int
    weekly_kg: float  # expected change; negative means losing
    note: str


def daily_targets(profile: Profile) -> Targets:
    metres = profile.height_cm / 100
    bmi = profile.weight_kg / metres**2
    resting = (
        10 * profile.weight_kg + 6.25 * profile.height_cm - 5 * profile.age
        + (5 if profile.sex == "male" else -161)
    )
    maintenance = resting * ACTIVITY[profile.activity]

    goal, note = profile.goal, ""
    if goal in DEFICIT and bmi < UNDERWEIGHT_BMI:
        goal, note = "maintain", "Your weight is already low, so this target maintains it. A doctor can advise you."
    if goal in DEFICIT:
        most, share = DEFICIT[goal]
        kcal = maintenance - min(most, maintenance * share)
    elif goal == "gain":
        kcal = maintenance + 300
    else:
        kcal = maintenance
    floor = FLOOR[profile.sex]
    if kcal < floor:
        kcal, note = floor, note or "Set to a minimum level. Going lower needs medical supervision."

    # protein scales with weight, but not beyond the top of the healthy range
    reference_kg = min(profile.weight_kg, 25 * metres**2)
    protein = PROTEIN_PER_KG[goal] * reference_kg
    fat = kcal * 0.3 / 9
    return Targets(
        kcal=round(kcal / 10) * 10,
        protein_g=round(protein),
        carbs_g=round((kcal - protein * 4 - fat * 9) / 4),
        fat_g=round(fat),
        fiber_g=round(kcal / 1000 * 14),
        maintenance_kcal=round(maintenance / 10) * 10,
        resting_kcal=round(resting / 10) * 10,
        weekly_kg=0 if goal in ("maintain", "perform") else round((kcal - maintenance) * 7 / KCAL_PER_KG, 2),
        note=note,
    )
