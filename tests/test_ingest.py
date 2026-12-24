import pytest

from calorie_tracker import ingest


def test_download_retries_dropped_connections(tmp_path, monkeypatch):
    calls = []

    def flaky(url, path):
        calls.append(url)
        if len(calls) < 3:
            raise ConnectionResetError("dropped")
        path.write_bytes(b"data")

    monkeypatch.setattr(ingest.urllib.request, "urlretrieve", flaky)
    monkeypatch.setattr(ingest.time, "sleep", lambda seconds: None)
    ingest.fetch("https://example.test/a.zip", tmp_path / "a.zip")
    assert (tmp_path / "a.zip").read_bytes() == b"data"

    calls.clear()
    with pytest.raises(ConnectionResetError):
        ingest.fetch("https://example.test/a.zip", tmp_path / "b.zip", attempts=2)


def test_vendored_files_match_their_recorded_checksums():
    copies = list((ingest.Path(__file__).parents[1] / ingest.VENDOR_DIR).glob("*.zip"))
    assert copies
    expected = {release: digest for release, digest in ingest.DATASETS.values()}
    for copy in copies:
        assert ingest.sha256(copy) == expected[copy.stem]
