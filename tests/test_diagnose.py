import pytest

from calorie_tracker import db


@pytest.mark.parametrize(
    "value",
    [
        "",
        "s3cret",
        "postgresql://calorie_app:s3cret@host/db?nonsense=1",
        "postgresql://calorie_app:s3cret@127.0.0.1:1/db",
    ],
)
def test_diagnosis_names_the_problem_without_leaking_the_value(monkeypatch, value):
    monkeypatch.setenv("DATABASE_URL", value)
    result = db.diagnose()
    assert result != "ok"
    assert "s3cret" not in result


@pytest.mark.parametrize(
    "pasted", ["DATABASE_URL=postgresql://u:p@h/db?sslmode=require", "'postgresql://u:p@h/db?sslmode=require'\n"]
)
def test_stray_text_around_the_url_is_ignored(monkeypatch, pasted):
    monkeypatch.setenv("DATABASE_URL", pasted)
    assert db.database_url() == "postgresql://u:p@h/db?sslmode=require"
