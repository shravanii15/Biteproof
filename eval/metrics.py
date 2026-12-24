"""Error metrics shared by every evaluation run."""


def absolute_pct_error(predicted: float, actual: float) -> float:
    if actual <= 0:
        raise ValueError("actual value must be positive")
    return abs(predicted - actual) / actual * 100


def summarize(pairs: list[tuple[float, float]]) -> dict[str, float]:
    """Summarize (predicted, actual) pairs."""
    if not pairs:
        raise ValueError("no pairs to summarize")
    errors = [absolute_pct_error(p, a) for p, a in pairs]
    n = len(errors)
    return {
        "mape": sum(errors) / n,
        "within_10": sum(e <= 10 for e in errors) / n * 100,
        "within_20": sum(e <= 20 for e in errors) / n * 100,
    }
