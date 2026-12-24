"""The game's load-time stat changes, with invented numbers in a made-up folder."""

import json
import sys

from make_cases import ROOT

sys.path.insert(0, str(ROOT))
import babble  # noqa: E402

UNITS = {
    "defaults": [
        {"kind": "TOWER", "damage": 2.0, "range": 10.0},
        {"kind": "HARVESTER", "harvestRange": 6.0, "harvestAmount": 1, "harvestInterval": 1},
    ],
    "units": [
        {"word": "plain", "kind": "TOWER", "budget": 1, "damage": 2.0, "range": 10.0},
        {"word": "strong", "kind": "TOWER", "budget": 1, "damage": 7.5, "range": 12.0},
        {"word": "near", "kind": "HARVESTER", "budget": 1, "harvestRange": 5.0},
        {"word": "far", "kind": "HARVESTER", "budget": 1, "harvestRange": 8.0},
    ],
}
SCALES = {"towerDamageBaselineScale": 4.0, "towerRangeBaselineScale": 1.5, "harvesterRangeBonusScale": 2.5}


def load(tmp_path, balance):
    (tmp_path / "units.json").write_text(json.dumps(UNITS), encoding="utf-8")
    if balance is not None:
        (tmp_path / "balance.json").write_text(balance, encoding="utf-8")
    return babble.load(tmp_path)


def test_scales_are_applied(tmp_path):
    d = load(tmp_path, json.dumps(SCALES))
    # Every tower gains default * (scale - 1).
    assert (d["plain"]["attrs"]["dmg"], d["plain"]["attrs"]["range"]) == (8.0, 15.0)
    assert (d["strong"]["attrs"]["dmg"], d["strong"]["attrs"]["range"]) == (13.5, 17.0)
    # Only the harvester range above the default is scaled.
    assert d["near"]["attrs"]["range"] == 5.0
    assert d["far"]["attrs"]["range"] == 11.0
    # Values equal to the default still stay out of the effect line.
    assert d["plain"]["effect"] == "-"
    assert d["strong"]["effect"] == "dmg 13.5, range 17"
    assert "range 11" in d["far"]["effect"]


def test_missing_or_unusable_scales_change_nothing(tmp_path):
    for balance in (None, "{}", json.dumps(dict.fromkeys(SCALES, 0)), "not json", "[]"):
        d = load(tmp_path, balance)
        assert d["strong"]["attrs"]["dmg"] == 7.5
        assert d["strong"]["attrs"]["range"] == 12.0
        assert d["far"]["attrs"]["range"] == 8.0
