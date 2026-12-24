import pytest

from eval.metrics import summarize


def test_summarize():
    result = summarize([(105, 100), (85, 100), (150, 100)])
    assert result["mape"] == pytest.approx(70 / 3)
    assert result["within_10"] == pytest.approx(100 / 3)
    assert result["within_20"] == pytest.approx(200 / 3)


@pytest.mark.parametrize("pairs", [[], [(10, 0)]])
def test_summarize_rejects_bad_input(pairs):
    with pytest.raises(ValueError):
        summarize(pairs)
