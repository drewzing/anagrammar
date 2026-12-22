"""Checks against your own installed copy of the game. Skipped unless the
ANAGRAMMAR_GAME environment variable names the game's install folder."""

import os
import sys
from pathlib import Path

import pytest

GAME = os.environ.get("ANAGRAMMAR_GAME", "")
pytestmark = pytest.mark.skipif(not GAME, reason="ANAGRAMMAR_GAME not set")


def test_real_game_loads():
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import babble
    game = babble.load(GAME)
    cats = {}
    for info in game.values():
        cats[info["cat"]] = cats.get(info["cat"], 0) + 1
    print(f"{len(game):,} words, {cats}")
    assert len(game) > 100_000
    assert cats.get("cursed", 0) > 0 and cats.get("blocked", 0) > 0
    assert all(i["type"] in babble.TYPE_ORDER for i in game.values())


def test_real_game_labels():
    """The game's labels replace internal names, and the old names still work."""
    import subprocess
    root = Path(__file__).resolve().parent.parent
    sys.path.insert(0, str(root))
    import babble
    game = babble.load(GAME)
    names = {n for i in game.values() for n in i["attrs"]}
    assert "attack speed aura" in names and "firerate buff aura" not in names

    def cli(*args):
        p = subprocess.run([sys.executable, str(root / "anagrammar.py"), *args],
                           capture_output=True, text=True, encoding="utf-8", cwd=root)
        assert p.returncode == 0, p.stderr
        return p.stdout
    assert "attack speed aura" in cli("practice", "--attrs")
    assert cli("practice", "--has", "firerate buff aura") == \
        cli("practice", "--has", "attack speed aura")
