"""anagrammar.py must still produce the recorded golden outputs."""

import json
from pathlib import Path

import pytest

from make_cases import run

CASES = json.loads((Path(__file__).with_name("cases.json")).read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_cli_matches_golden(case):
    got = run(case["args"])
    assert got["code"] == case["code"]
    assert got["stdout"] == case["stdout"]
    assert got["stderr"] == case["stderr"]
    assert got["out_file"] == case["out_file"]
