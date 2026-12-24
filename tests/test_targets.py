import pytest
from pydantic import ValidationError

from calorie_tracker.targets import Profile, daily_targets


def person(**changes):
    values = dict(sex="female", age=25, height_cm=165, weight_kg=60, activity="light", goal="maintain")
    return Profile(**{**values, **changes})


def test_maintenance_matches_mifflin_st_jeor():
    # resting = 600 + 1031.25 - 125 - 161 = 1345.25; times 1.375
    assert daily_targets(person()).maintenance_kcal == 1850


def test_goals_move_the_target_and_macros_add_up():
    lose, keep, gain = (daily_targets(person(goal=g)) for g in ("lose", "maintain", "gain"))
    assert lose.kcal < keep.kcal < gain.kcal
    assert keep.protein_g * 4 + keep.carbs_g * 4 + keep.fat_g * 9 == pytest.approx(keep.kcal, abs=20)


def test_never_below_the_floor():
    result = daily_targets(person(age=80, height_cm=150, weight_kg=45, activity="sedentary", goal="lose"))
    assert result.kcal >= 1200
    assert result.note


def test_underweight_people_are_not_given_a_deficit():
    result = daily_targets(person(weight_kg=45, height_cm=175, goal="lose"))
    assert result.kcal == result.maintenance_kcal


@pytest.mark.parametrize("changes", [{"age": 16}, {"weight_kg": 20}, {"height_cm": 90}])
def test_children_and_implausible_values_are_rejected(changes):
    with pytest.raises(ValidationError):
        person(**changes)


def test_goals_differ_in_calories_and_protein():
    body = dict(sex="female", age=30, height_cm=165, weight_kg=70, activity="moderate")
    by_goal = {g: daily_targets(Profile(**body, goal=g))
               for g in ("lose", "lose_gentle", "recomp", "maintain", "gain")}
    assert by_goal["lose"].kcal < by_goal["lose_gentle"].kcal < by_goal["maintain"].kcal < by_goal["gain"].kcal
    assert by_goal["recomp"].protein_g > by_goal["lose"].protein_g > by_goal["maintain"].protein_g
    assert by_goal["lose"].weekly_kg < by_goal["lose_gentle"].weekly_kg < 0 == by_goal["maintain"].weekly_kg
