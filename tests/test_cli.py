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


def test_game_from_environment():
    """ANAGRAMMAR_GAME stands in for --game, and --words overrides it."""
    import os
    import subprocess
    import sys
    from make_cases import CLI, GAME, ROOT
    env = {**os.environ, "ANAGRAMMAR_GAME": GAME}
    via_env = subprocess.run([sys.executable, str(CLI), "listenpot"], cwd=ROOT, env=env,
                             capture_output=True, text=True, encoding="utf-8")
    via_flag = run(["listenpot", "--game", GAME])
    assert via_env.stdout == via_flag["stdout"]
    plain = subprocess.run([sys.executable, str(CLI), "listenpot", "--words", "words.txt"],
                           cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8")
    assert plain.stdout == run(["listenpot"])["stdout"]
