"""Daily nutrition targets from body measurements. General estimates, not medical advice.

Resting energy: Mifflin-St Jeor equation. Fibre: 14 g per 1,000 kcal (US Dietary
Guidelines). Nothing here uses a language model.
"""
from typing import Literal

from pydantic import BaseModel, Field

ACTIVITY = {"sedentary": 1.2, "light": 1.375, "moderate": 1.55, "active": 1.725}
FLOOR = {"female": 1200, "male": 1500}
PROTEIN_PER_KG = {"lose": 1.4, "maintain": 1.0, "gain": 1.6}
UNDERWEIGHT_BMI = 18.5


class Profile(BaseModel):
    sex: Literal["female", "male"]
    age: int = Field(ge=18, le=100)  # adults only
    height_cm: float = Field(ge=120, le=230)
    weight_kg: float = Field(ge=35, le=300)
    activity: Literal["sedentary", "light", "moderate", "active"]
    goal: Literal["lose", "maintain", "gain"]


class Targets(BaseModel):
    kcal: int
    protein_g: int
    carbs_g: int
    fat_g: int
    fiber_g: int
    maintenance_kcal: int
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
    if goal == "lose" and bmi < UNDERWEIGHT_BMI:
        goal, note = "maintain", "Your weight is already low, so this target maintains it. A doctor can advise you."
    if goal == "lose":
        kcal = maintenance - min(500, maintenance * 0.2)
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
        note=note,
    )
