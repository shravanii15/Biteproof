import os
import subprocess
import sys
from pathlib import Path

import pytest

from calorie_tracker.ingest import load

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session")
def warehouse_path(tmp_path_factory):
    """A warehouse built by dbt from a small real USDA sample."""
    warehouse = tmp_path_factory.mktemp("wh") / "test.duckdb"
    load(ROOT / "tests" / "fixtures", warehouse)
    dbt = Path(sys.executable).with_name("dbt.exe" if os.name == "nt" else "dbt")
    out = tmp_path_factory.mktemp("dbt")
    subprocess.run(
        [str(dbt), "build", "--project-dir", "dbt", "--profiles-dir", "dbt",
         "--target-path", str(out / "target"), "--log-path", str(out / "logs")],
        cwd=ROOT, env={**os.environ, "WAREHOUSE_PATH": str(warehouse)}, check=True,
    )
    return warehouse
