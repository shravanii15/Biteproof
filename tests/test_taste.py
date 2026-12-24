from calorie_tracker import taste


def rated(name, liked=True):
    return {"name": name, "ingredients": taste.dishes()[name]["ingredients"], "liked": liked}


MENU = [
    "Paneer makhani: paneer, butter, cream, tomato, chili",
    "Plain cucumber salad: cucumber, lettuce",
    "Cheeseburger: beef, cheese, bun",
]


def test_picks_what_resembles_the_favourites():
    first, second, _ = taste.picks([rated("butter chicken")], MENU)
    assert first["like"] == "butter chicken" and "creamy" in first["traits"]
    assert second is None


def test_dislikes_lower_the_score():
    liked = [rated("butter chicken")]
    before = taste.similarity(taste.profile(liked), taste.traits(MENU[0]))
    after = taste.similarity(taste.profile([*liked, rated("palak paneer", False)]), taste.traits(MENU[0]))
    assert after < before


def test_no_favourites_no_picks():
    assert taste.picks([], MENU) == [None, None, None]


def test_words_match_whole():
    assert "red meat" not in taste.traits("hamburger bun")
    assert "veggies" in taste.traits("Tomatoes and carrots")


def test_every_listed_dish_has_traits():
    assert all(taste.traits(d["ingredients"]) for d in taste.dishes().values())
    assert len(taste.dishes()) > 80
