import pytest

from calorie_tracker.setup_neon import app_url, parse_owner_url

COPIED = "psql 'postgresql://owner:secret@ep-a-pooler.example.neon.tech/neondb?sslmode=require'"


def test_builds_the_app_url_from_what_neon_copies():
    owner = parse_owner_url(COPIED)
    assert owner == "postgresql://owner:secret@ep-a.example.neon.tech/neondb?sslmode=require"
    assert app_url(owner, "new") == (
        "postgresql://calorie_app:new@ep-a.example.neon.tech/neondb?sslmode=require"
    )


@pytest.mark.parametrize("pasted", ["", "hello", "postgresql://owner:****@ep-a.neon.tech/neondb"])
def test_rejects_unusable_input(pasted):
    with pytest.raises(ValueError):
        parse_owner_url(pasted)
