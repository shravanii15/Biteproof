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


def test_travel_ranks_one_cuisine_and_leaves_out_known_dishes():
    mine = [rated("butter chicken"), rated("margherita pizza")]
    result = taste.travel(mine, "Italian")
    names = [d["name"] for d in result["love"]]
    assert names and "margherita pizza" not in names
    assert all(taste.dishes()[n]["cuisine"] == "Italian" for n in names)
    assert not set(names) & {d["name"] for d in result["skip"]}


def test_travel_needs_a_favourite():
    assert taste.travel([], "Italian") == {"love": [], "skip": []}


def test_disliked_seafood_is_not_recommended_first():
    mine = [rated("butter chicken"), rated("grilled sardines", False)]
    first = taste.travel(mine, "Portuguese")["love"][0]
    assert "seafood" not in taste.traits(first["ingredients"])
