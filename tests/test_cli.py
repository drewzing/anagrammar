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
    plain = subprocess.run([sys.executable, str(CLI), "listenpot", "--words", "enable-words.txt"],
                           cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8")
    assert plain.stdout == run(["listenpot"])["stdout"]


def test_letters_or_lookup_required():
    """With neither LETTERS nor --lookup, argparse reports the usage error."""
    got = run([])
    assert got["code"] == 2
    assert "give LETTERS, --lookup PATTERN or --reroll POOL" in got["stderr"]


def test_old_names_are_aliases():
    """--has, --where and --order-by give the same words for old and new names."""
    from make_cases import GAME
    G = ["--game", GAME]
    for old, new in (("firerate buff aura", "attack speed aura"),
                     ("dmg buff aura", "damage aura"), ("armor shred", "shred")):
        assert run(["--lookup", *G, "--has", old])["stdout"] == \
            run(["--lookup", *G, "--has", new])["stdout"]
        assert run(["--lookup", *G, "--where", f"{old}>0", "--order-by", old])["stdout"] == \
            run(["--lookup", *G, "--where", f"{new}>0", "--order-by", new])["stdout"]
    for old in ("action", "quality"):
        assert run(["listenpot", *G, "--where", f"type={old}"])["stdout"] == \
            run(["listenpot", *G, "--where", "type=mod"])["stdout"]
        assert run(["listenpot", *G, "--type", old])["stdout"] == \
            run(["listenpot", *G, "--type", "mod"])["stdout"]


def test_word_list_comments_are_skipped(tmp_path):
    from anagrammar import load_words
    path = tmp_path / "list.txt"
    path.write_text("# A note\ncat\n#dog\nowl\n", encoding="utf-8")
    assert load_words(path) == {"cat", "owl"}


@pytest.mark.parametrize("args", [
    ["listenpot"],
    ["--lookup", "*ing"],
    ["--reroll", "aeinrst", "--trials", "20"],
    ["--reroll", "listnox", "--game", "tests/fixtures/fake_game", "--goal", "budget", "--trials", "20"],
    ["--reroll", "listnox", "--game", "tests/fixtures/fake_game", "--goal", "filter", "--trials", "20"],
], ids=["single", "lookup", "reroll longest", "reroll budget", "reroll filter"])
def test_several_prefixes_match_the_same_filter(args):
    """--prefix "po, ti" keeps the words that start with either, like the filter with OR."""
    got = run([*args, "--prefix", "po, TI,"])
    assert got["stderr"] == "" and got["code"] == 0
    assert got == run([*args, "--filter", "word LIKE 'po*' OR word LIKE 'ti*'"])
    assert got["stdout"] != run([*args, "--prefix", "po"])["stdout"]


def test_goal_every_ignores_prefix():
    args = ["--reroll", "aeilrtxq", "--goal", "every", "--trials", "20"]
    assert run([*args, "--prefix", "po, ti"]) == run(args)
