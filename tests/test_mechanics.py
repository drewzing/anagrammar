"""The stat explanations read from the game's code, using a made-up code file."""

import json
import struct
import sys

from make_cases import ROOT

sys.path.insert(0, str(ROOT))
import babble  # noqa: E402

ENTRIES = {"word": {"attrs": {"sparkle aura": 1.0, "multi-toss": 2.0}}}
LONG = "Every invented thing nearby sparkles a little more than it did before. "


def code_file(strings, name=b"#US"):
    """The smallest .NET-style file holding these strings."""
    heap = b"\0"
    for s in strings:
        raw = s.encode("utf-16-le") + b"\0"
        n = len(raw)
        heap += bytes([n]) if n < 0x80 else bytes([0x80 | n >> 8, n & 0xFF])
        heap += raw
    version = b"v4\0\0"
    title = name + b"\0" * (4 - len(name) % 4)
    start = 16 + len(version) + 4 + 8 + len(title)
    return (b"MZ junk" + b"BSJB" + b"\0" * 8 + struct.pack("<I", len(version)) + version
            + struct.pack("<HH", 0, 1) + struct.pack("<II", start, len(heap)) + title + heap)


def install(tmp_path, code):
    assets = tmp_path / "TowersOfBabble_Data" / "StreamingAssets"
    assets.mkdir(parents=True)
    (assets / "units.json").write_text(json.dumps({"units": []}), encoding="utf-8")
    if code is not None:
        managed = assets.parent / "Managed"
        managed.mkdir()
        (managed / "Assembly-CSharp.dll").write_bytes(code)
    return tmp_path


def test_reads_names_followed_by_their_text(tmp_path):
    code = code_file(["Unrelated", LONG + "Not a stat.", "Sparkle Aura", "short.", "Multi Toss",
                      LONG + "<color=#fff>Twice</color>.", "Sparkle Aura", LONG + "Yes."])
    assert babble.read_explanations(install(tmp_path, code), ENTRIES) == [
        {"name": "Multi Toss", "text": LONG + "Twice."},
        {"name": "Sparkle Aura", "text": LONG + "Yes."},
    ]


def test_unreadable_code_gives_nothing(tmp_path):
    for i, code in enumerate((None, b"", b"no header here", b"BSJB", code_file(["a"], b"#XX"))):
        assert babble.read_explanations(install(tmp_path / str(i), code), ENTRIES) == []
