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
    assert all(i["kind"] in babble.KIND_ORDER for i in game.values())
