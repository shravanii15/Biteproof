import pytest

from calorie_tracker import db


@pytest.mark.parametrize(
    "value",
    [
        "",
        "DATABASE_URL=postgresql://calorie_app:s3cret@host/db",
        "postgresql://calorie_app:s3cret@host/db\n",
        "postgresql://calorie_app:s3cret@host/db?nonsense=1",
        "postgresql://calorie_app:s3cret@127.0.0.1:1/db",
    ],
)
def test_diagnosis_names_the_problem_without_leaking_the_value(monkeypatch, value):
    monkeypatch.setenv("DATABASE_URL", value)
    result = db.diagnose()
    assert result != "ok"
    assert "s3cret" not in result
