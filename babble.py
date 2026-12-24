"""
babble.py - read the word list and word details from an installed copy of
Towers of Babble, for local use with anagrammar.

Reads the game's files and changes nothing. Nothing from the game is stored
in this repository: point anagrammar at your own install instead.

    python anagrammar.py LETTERS --game "<game folder>"
    python serve.py --game "<game folder>"
    python babble.py "<game folder>" --dump FILE   (write the merged list)

The game folder can be the install folder, its TowersOfBabble_Data folder or
the StreamingAssets folder inside it.
"""

import argparse
import json
import re
import struct
import sys
from pathlib import Path

TYPE_NAMES = {
    "TOWER": "tower",
    "HARVESTER": "harvester",
    "MODIFIER_ACTION": "mod",
    "MODIFIER_QUALITY": "mod",
}
TYPE_ORDER = ["tower", "harvester", "mod"]
# Type names from before v1.2, still accepted for mod.
TYPE_ALIASES = {"action": "mod", "quality": "mod"}

# The game's own labels for internal stat names (from its code strings),
# lowercased. Any other name shows with underscores turned into spaces.
LABELS = {
    "firerate_buff_aura": "attack speed aura",
    "dmg_buff_aura": "damage aura",
    "armor_buff_aura": "armor aura",
    "armor_shred": "shred",
    "multi_harvest": "multi-harvest",
}
# The names used before v1.2 (underscores as spaces), still accepted.
ALIASES = {raw.replace("_", " "): label for raw, label in LABELS.items()}


def stat_label(name):
    """The attribute name shown for an internal stat name."""
    return LABELS.get(name, name.replace("_", " "))

# Tower stats: (key in units.json, attribute name, display label).
# The label shows only when a word's value differs from the game's tower default.
TOWER_STATS = [("damage", "dmg", "dmg {}"), ("range", "range", "range {}"),
               ("attackInterval", "every", "every {}s"), ("health", "hp", "hp {}"),
               ("armor", "armor", "armor {}")]


def fmt(x):
    """Shortest form of a number: 66.0 -> "66", 66.2 -> "66.2"."""
    x = float(x)
    return str(int(x)) if x.is_integer() else repr(x)


def find_assets(path):
    p = Path(path)
    for d in (p, p / "StreamingAssets", p / "TowersOfBabble_Data" / "StreamingAssets"):
        if (d / "units.json").is_file():
            return d
    raise FileNotFoundError(
        f"No units.json found in {path} or its TowersOfBabble_Data/StreamingAssets folder.")


def read_list(path):
    if not path.is_file():
        return set()
    with open(path, encoding="utf-8", errors="ignore") as f:
        return {w.strip().lower() for w in f if w.strip()}


def read_scales(path):
    """The stat scales in balance.json, as (tower damage, tower range, harvester
    range). 1.0 (no change) for a missing file or value."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    out = []
    for key in ("towerDamageBaselineScale", "towerRangeBaselineScale", "harvesterRangeBonusScale"):
        v = data.get(key) if isinstance(data, dict) else None
        out.append(float(v) if isinstance(v, (int, float)) and v > 0 else 1.0)
    return tuple(out)


def scale_unit(unit, defaults, scales):
    """The unit as the game loads it: towers gain a flat share of the default
    damage and range, and harvester range above the default is scaled."""
    damage, tower_range, harvest_range = scales
    base = defaults.get(unit.get("kind", ""), {})
    out = dict(unit)
    if unit.get("kind") == "TOWER":
        for key, scale in (("damage", damage), ("range", tower_range)):
            if key in unit and key in base:
                out[key] = round(unit[key] + base[key] * (scale - 1), 3)
    elif unit.get("kind") == "HARVESTER":
        v, low = unit.get("harvestRange"), base.get("harvestRange")
        if v is not None and low is not None and v > low:
            out["harvestRange"] = round(low + (v - low) * harvest_range, 3)
    return out


def describe(unit, defaults):
    """A word's game effects as (display line, {attribute: number}).
    The line is e.g. "hp 188, armor 5.9"; the attributes hold every stat,
    defaults included, so words can be sorted and filtered by them."""
    kind = unit.get("kind", "")
    base = defaults.get(kind, {})
    parts = []
    attrs = {}
    if kind == "TOWER":
        for key, name, label in TOWER_STATS:
            v = unit.get(key, base.get(key))
            if v is None:
                continue
            attrs[name] = float(v)
            if v != base.get(key):
                parts.append(label.format(fmt(v)))
    elif kind == "HARVESTER":
        res = unit.get("harvestResources", base.get("harvestResources", []))
        amount = unit.get("harvestAmount", base.get("harvestAmount", 0))
        every = unit.get("harvestInterval", base.get("harvestInterval", 0))
        parts.append(f"{'+'.join(res) or 'nothing'} {fmt(amount)} every {fmt(every)}s")
        attrs["harvest"] = float(amount)
        attrs["every"] = float(every)
        for r in res:
            attrs[r] = float(amount)
        for key, name in (("harvestRange", "range"), ("health", "hp")):
            v = unit.get(key, base.get(key))
            if v is None:
                continue
            attrs[name] = float(v)
            if v != base.get(key):
                parts.append(f"{name} {fmt(v)}")
    for s in unit.get("specials") or []:
        name = stat_label(s["name"])
        attrs[name] = float(s["value"])
        parts.append(f"{name} {fmt(s['value'])}")
    for d in unit.get("deltas") or []:
        stat = stat_label(d["stat"])
        v = float(d["value"])
        attrs[stat] = v
        if d["op"] == "add":
            parts.append(f"{'-' if v < 0 else '+'}{fmt(abs(v))} {stat}")
        elif d["op"] == "mult":
            parts.append(f"x{fmt(v)} {stat}")
        elif d["op"] == "grant":
            parts.append(f"grants {stat} {fmt(v)}")
        else:
            parts.append(f"{d['op']} {stat} {fmt(v)}")
    return ", ".join(parts) or "-", attrs


# Explained in the game under these names, besides the stats words have.
OTHER_TOPICS = ("curse", "harvest amount", "harvest interval", "meta words", "semantic bonuses")


def code_strings(data):
    """The text strings stored in a .NET file, in order (its #US heap)."""
    meta = data.index(b"BSJB")
    pos = meta + 16 + struct.unpack_from("<I", data, meta + 12)[0] + 2
    count = struct.unpack_from("<H", data, pos)[0]
    pos += 2
    heap = b""
    for _ in range(count):
        start, size = struct.unpack_from("<II", data, pos)
        end = data.index(b"\0", pos + 8)
        if data[pos + 8:end] == b"#US":
            heap = data[meta + start:meta + start + size]
        pos += 8 + ((end - pos - 8) // 4 + 1) * 4  # names are padded to 4 bytes
    out = []
    i = 1
    while i < len(heap):
        b = heap[i]
        if b < 0x80:
            size, i = b, i + 1
        elif b < 0xC0:
            size, i = (b & 0x3F) << 8 | heap[i + 1], i + 2
        else:
            size, i = (b & 0x1F) << 24 | heap[i + 1] << 16 | heap[i + 2] << 8 | heap[i + 3], i + 4
        if size:
            out.append(heap[i:i + size - 1].decode("utf-16-le", "replace"))
        i += size
    return out


def read_explanations(path, entries):
    """The game's own explanations of the stats its words have, as
    [{"name", "text"}] in name order. They are in the game's code, as a name
    followed by its text. Empty if they can't be found."""
    dll = find_assets(path).parent / "Managed" / "Assembly-CSharp.dll"
    try:
        strings = code_strings(dll.read_bytes())
    except (OSError, ValueError, IndexError, struct.error):
        return []
    plain = lambda s: s.lower().replace("-", " ")
    wanted = {plain(n) for i in entries.values() for n in i["attrs"]} | set(OTHER_TOPICS)
    found = {}
    for name, text in zip(strings, strings[1:]):
        key = plain(name)
        if key in wanted and key not in found and len(text) > 60 and text.rstrip()[-1:] in (".", ")"):
            found[key] = {"name": name, "text": re.sub(r"<[^>]*>", "", text)}
    return [found[k] for k in sorted(found)]


def load(path):
    """Return {word: info} from the game's files. info has type, cat
    ("normal", "cursed" or "blocked"), budget (as text), effect (display line)
    and attrs ({attribute name: number})."""
    assets = find_assets(path)
    with open(assets / "units.json", encoding="utf-8") as f:
        data = json.load(f)
    defaults = {d["kind"]: d for d in data.get("defaults", [])}
    scales = read_scales(assets / "balance.json")
    scaled = {k: scale_unit(d, defaults, scales) for k, d in defaults.items()}
    cursed = read_list(assets / "cursed_words.txt")
    blocked = read_list(assets / "blacklist.txt")
    out = {}
    for u in data["units"]:
        w = str(u.get("word", "")).lower()
        if not w or not all("a" <= c <= "z" for c in w):
            continue
        cat = "blocked" if w in blocked else "cursed" if w in cursed else "normal"
        kind = TYPE_NAMES.get(u.get("kind", ""), str(u.get("kind", "")).lower())
        effect, attrs = describe(scale_unit(u, defaults, scales), scaled)
        out[w] = {"type": kind, "cat": cat, "budget": fmt(u.get("budget", 0)),
                  "effect": effect, "attrs": attrs}
    return out


def to_text(entries):
    """The merged list the local web page reads, sorted by word, one line each:
    word, type, category, budget, effect, attributes (name=value;...), tab-separated."""
    lines = []
    for w, i in sorted(entries.items()):
        attrs = ";".join(f"{n}={fmt(v)}" for n, v in i["attrs"].items())
        lines.append(f"{w}\t{i['type']}\t{i['cat']}\t{i['budget']}\t{i['effect']}\t{attrs}\n")
    return "".join(lines)


def main():
    p = argparse.ArgumentParser(description="Read Towers of Babble's word list.")
    p.add_argument("game", help="the game's install folder")
    p.add_argument("--dump", default="", help="write the merged list to this file")
    args = p.parse_args()
    try:
        entries = load(args.game)
    except (FileNotFoundError, json.JSONDecodeError, KeyError) as e:
        sys.exit(str(e))
    cats = {}
    for i in entries.values():
        cats[i["cat"]] = cats.get(i["cat"], 0) + 1
    print(f"{len(entries):,} words: " + ", ".join(f"{n:,} {c}" for c, n in sorted(cats.items())))
    if args.dump:
        with open(args.dump, "w", encoding="utf-8", newline="\n") as f:
            f.write(to_text(entries))
        print(f"Wrote {args.dump}")


if __name__ == "__main__":
    main()
