"""Record golden outputs from anagrammar.py into tests/cases.json.

Run only when the CLI's behaviour is meant to change:
    python tests/make_cases.py
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / "anagrammar.py"
POOL = "aelrstnodcipmughb"
# Invented game data in the game's file layout (no real game data in this repo).
GAME = "tests/fixtures/fake_game"
G = ["--game", GAME]
# An odds file with invented numbers, to test the vowel-rule code path.
ODDS = "tests/fixtures/odds_invented.json"

CASES = [
    ("single", [POOL]),
    ("single min 5", [POOL, "--min", "5"]),
    ("single blanks", ["retains", "--blanks", "1"]),
    ("single req", [POOL, "--req", "g"]),
    ("single req not in pool", ["tesa", "--req", "qu"]),
    ("single req extra copy", ["listen", "--req", "eez"]),
    ("single req one missing", ["listen", "--req", "tz"]),
    ("multi req ignored", [POOL, "--multi", "--req", "z", "--top", "3"]),
    ("single none", ["zzq"]),
    ("multi", [POOL, "--multi"]),
    ("multi max 4", [POOL, "--multi", "--max-words", "4"]),
    ("multi include", [POOL, "--multi", "--include", "trouble"]),
    ("multi starts", [POOL, "--multi", "--starts", "p"]),
    ("multi starts two", [POOL, "--multi", "--starts", "pb"]),
    ("multi near", [POOL, "--multi", "--near"]),
    ("multi near 3 top 5", [POOL, "--multi", "--near", "3", "--top", "5"]),
    ("multi top 40", [POOL, "--multi", "--top", "40"]),
    ("multi min 4", [POOL, "--multi", "--min", "4"]),
    ("multi blanks note", ["listen", "--multi", "--blanks", "1"]),
    ("multi none", ["zzqx", "--multi"]),
    ("multi include whole pool", ["trouble", "--multi", "--include", "trouble"]),
    ("multi include impossible", ["abc", "--multi", "--include", "zebra"]),
    ("multi include uses max", ["troublecat", "--multi", "--include", "trouble",
                                "--max-words", "1"]),
    ("multi uncapped", ["listenpot", "--multi", "--top", "1000"]),
    ("multi max 4 uncapped", ["listenpotad", "--multi", "--max-words", "4",
                              "--top", "100000"]),
    ("multi near uncapped", ["listenpot", "--multi", "--near", "2", "--top", "100000",
                             "--min", "2"]),
    ("multi out", ["listenpot", "--multi", "--out", "OUT"]),
    ("multi out near", ["listenpot", "--multi", "--near", "--out", "OUT"]),
    # Nothing found: suggest the first higher --near (up to 3) that finds combos.
    ("multi near suggestion", ["listenpotq", "--multi"]),
    ("multi near suggestion capped", ["listenpotq", "--multi", "--top", "2"]),
    ("multi near suggestion from near 1", ["listenpotqz", "--multi", "--near", "1"]),
    ("multi near suggestion one", ["catqzx", "--multi", "--min", "3"]),
    ("multi group words", ["listenpot", "--multi", "--group-by", "words", "--top", "8"]),
    # Arrange on the plain word list.
    ("single group first order sc", ["retains", "--group-by", "first",
                                     "--order-by", "sc:desc,word"]),
    ("single group none order length", ["listenpot", "--group-by", "none",
                                        "--order-by", "length,word:desc"]),
    ("single order sc high first", ["retains", "--group-by", "none", "--order-by", "sc"]),
    ("single order length asc", ["retains", "--group-by", "none",
                                 "--order-by", "length:asc,word"]),
    ("multi order sc group none", ["listenpot", "--multi", "--order-by", "sc:desc",
                                   "--group-by", "none", "--top", "8"]),
    ("multi group left near", ["listenpot", "--multi", "--near", "1",
                               "--group-by", "left", "--top", "12"]),
    ("multi order longest", ["listenpot", "--multi", "--order-by", "longest:desc,word",
                             "--top", "10"]),
    # Game data from the fixture.
    ("game single", ["listenpot", *G]),
    ("game single attrs", ["listenpot", *G, "--attrs"]),
    ("game single group kind", ["listenpot", *G, "--group-by", "kind",
                                "--order-by", "budget:desc", "--attrs"]),
    ("game single order attr", ["listenpot", *G, "--group-by", "none",
                                "--order-by", "armor:desc,word", "--attrs"]),
    ("game single order attr asc", ["listenpot", *G, "--group-by", "none",
                                    "--order-by", "armor:asc", "--min", "5"]),
    ("game single order attr high first", ["listenpot", *G, "--group-by", "none",
                                           "--order-by", "armor", "--min", "5"]),
    # In-game labels, and the names used before v1.2 as aliases.
    ("game labels", ["rate", *G, "--attrs"]),
    ("game has label", ["rate", *G, "--has", "attack speed aura"]),
    ("game has alias", ["rate", *G, "--has", "firerate buff aura"]),
    ("game where alias", ["rate", *G, "--where", "firerate buff aura>5", "--attrs"]),
    ("game where label", ["rate", *G, "--where", "attack speed aura>5", "--attrs"]),
    ("game order alias", ["rate", *G, "--group-by", "none",
                          "--order-by", "firerate buff aura:asc", "--attrs"]),
    ("game order alias damage", ["listenpot", *G, "--group-by", "none",
                                 "--order-by", "dmg buff aura", "--attrs"]),
    ("game has alias shred", ["rate", *G, "--has", "armor shred"]),
    ("game where kind mod", ["listenpot", *G, "--where", "kind=mod"]),
    ("game where kind alias", ["listenpot", *G, "--where", "kind=action"]),
    ("game where kind alias ne", ["listenpot", *G, "--where", "kind!=quality"]),
    # --kinds.
    ("game kinds", ["listenpot", *G, "--kinds", "tower,mod", "--group-by", "kind"]),
    ("game kinds alias", ["listenpot", *G, "--kinds", "quality", "--attrs"]),
    ("game kinds spaces", ["listenpot", *G, "--kinds", "Tower Harvester"]),
    ("game multi kinds", ["listenpot", *G, "--multi", "--kinds", "tower,harvester",
                          "--attrs", "--top", "5"]),
    ("game multi kinds near", ["listenpot", *G, "--multi", "--kinds", "mod", "--near", "2"]),
    ("game multi kinds out", ["listenpot", *G, "--multi", "--kinds", "harvester,mod",
                              "--out", "OUT"]),
    # --lookup.
    ("lookup exact", ["--lookup", "trouble"]),
    ("lookup question", ["--lookup", "?uzz"]),
    ("lookup star", ["--lookup", "*zzz*"]),
    ("lookup mixed", ["--lookup", "qu?z*", "--group-by", "none", "--order-by", "length"]),
    ("lookup none", ["--lookup", "qqq*"]),
    ("lookup blank game", ["--lookup", *G]),
    ("lookup game arranged", ["--lookup", "s*t", *G, "--kinds", "mod,harvester",
                              "--group-by", "kind", "--order-by", "budget", "--attrs"]),
    ("lookup game has alias", ["--lookup", "*", *G, "--has", "dmg buff aura",
                               "--order-by", "damage aura", "--group-by", "none", "--attrs"]),
    ("lookup game where", ["--lookup", "?o*", *G, "--where", "kind=tower"]),
    ("game single has", ["listenpot", *G, "--has", "burn aura", "--attrs"]),
    ("game single where", ["listenpot", *G, "--where", "kind=tower",
                           "--where", "hp>=100", "--attrs"]),
    ("game single where text ne", ["listenpot", *G, "--where", "kind != tower",
                                   "--where", "budget<30"]),
    ("game multi", ["listenpot", *G, "--multi", "--top", "6"]),
    ("game multi attrs", ["listenpot", *G, "--multi", "--top", "4", "--attrs"]),
    ("game multi order budget near", ["listenpot", *G, "--multi", "--near", "1",
                                      "--order-by", "budget:desc", "--top", "5"]),
    ("game multi order attr", ["listenpot", *G, "--multi", "--order-by", "slow:desc",
                               "--group-by", "none", "--top", "6"]),
    ("game multi has", ["listenpot", *G, "--multi", "--has", "slow", "--top", "6"]),
    ("game multi include", ["listenpot", *G, "--multi", "--include", "listen",
                            "--attrs"]),
    ("game multi include whole", ["listen", *G, "--multi", "--include", "listen",
                                  "--attrs"]),
    ("game multi include unlisted", ["listenpot", *G, "--multi", "--include", "pistol",
                                     "--attrs", "--order-by", "budget:desc"]),
    ("game multi out", ["listenpot", *G, "--multi", "--out", "OUT"]),
    ("game multi none", ["zzq", *G, "--multi"]),
    # Keep or reroll (estimated odds; ODDS is an invented odds file).
    ("reroll longest", ["--reroll", "aeiqrtx", "--trials", "60", "--seed", "1"]),
    ("reroll longest pinned", ["--reroll", "aeiqrtxz", "--keep", "zq", "--trials", "40",
                               "--seed", "7"]),
    ("reroll every", ["--reroll", "aeilrtxq", "--goal", "every", "--trials", "40",
                      "--seed", "3"]),
    ("reroll every max 2 min 4", ["--reroll", "eesttrn", "--goal", "every", "--max-words", "2",
                                  "--min", "4", "--trials", "40", "--seed", "11"]),
    ("reroll duplicates", ["--reroll", "eeeeoo", "--keep", "e", "--trials", "40",
                           "--seed", "2"]),
    ("reroll default seed", ["--reroll", "qzxv", "--trials", "30"]),
    ("reroll keep all pinned", ["--reroll", "tea", "--keep", "eat", "--trials", "10"]),
    ("reroll game longest", ["--reroll", "listnox", *G, "--trials", "40", "--seed", "5"]),
    ("reroll game budget", ["--reroll", "listnox", *G, "--goal", "budget", "--trials", "40",
                            "--seed", "5"]),
    ("reroll game filter has", ["--reroll", "lisnqx", *G, "--goal", "filter",
                                "--has", "burn aura", "--trials", "40", "--seed", "9"]),
    ("reroll game filter kinds", ["--reroll", "lisnqx", *G, "--goal", "filter",
                                  "--kinds", "harvester", "--trials", "40", "--seed", "9"]),
    ("reroll game every kinds", ["--reroll", "lisnetx", *G, "--goal", "every",
                                 "--kinds", "tower,mod", "--trials", "40", "--seed", "4"]),
    ("reroll odds file", ["--reroll", "aeiqrtx", "--odds", ODDS, "--trials", "60",
                          "--seed", "1"]),
    ("reroll odds file game", ["--reroll", "listnox", *G, "--goal", "budget",
                               "--odds", ODDS, "--trials", "40", "--seed", "5"]),
    ("err reroll letters", ["abc", "--reroll", "abc"]),
    ("err reroll lookup", ["--reroll", "abc", "--lookup", "x"]),
    ("err reroll multi", ["--reroll", "abc", "--multi"]),
    ("err reroll empty", ["--reroll", "12"]),
    ("err reroll trials", ["--reroll", "abc", "--trials", "0"]),
    ("err reroll keep", ["--reroll", "abc", "--keep", "zz"]),
    ("err reroll budget no game", ["--reroll", "abc", "--goal", "budget"]),
    ("err reroll filter no game", ["--reroll", "abc", "--goal", "filter"]),
    ("err reroll filter no filter", ["--reroll", "abc", *G, "--goal", "filter"]),
    # Usage errors.
    ("err attrs no game", ["listenpot", "--attrs"]),
    ("err group kind no game", ["listenpot", "--group-by", "kind"]),
    ("err order budget no game", ["listenpot", "--multi", "--order-by", "budget"]),
    ("err has no game", ["listenpot", "--has", "slow"]),
    ("err bad group", ["listenpot", "--multi", "--group-by", "length"]),
    ("err bad order", ["listenpot", "--order-by", "rank"]),
    ("err bad direction", ["listenpot", "--order-by", "word:up"]),
    ("err top zero", ["listenpot", "--multi", "--top", "0"]),
    ("err top negative", ["listenpot", "--multi", "--top", "-1"]),
    ("err unknown attr", ["listenpot", *G, "--order-by", "flight"]),
    ("err has unknown", ["listenpot", *G, "--has", "flight"]),
    ("err where syntax", ["listenpot", *G, "--where", "armor"]),
    ("err where text op", ["listenpot", *G, "--where", "kind>tower"]),
    ("err where number", ["listenpot", *G, "--where", "armor>lots"]),
    ("err out arrange", ["listenpot", "--multi", "--out", "OUT", "--order-by", "sc"]),
    ("err words and game", ["listenpot", "--words", "words.txt", *G]),
    ("err game missing", ["listenpot", "--game", "tests/fixtures/no_such_game"]),
    ("err kinds unknown", ["listenpot", *G, "--kinds", "tower,wall"]),
    ("err kinds no game", ["listenpot", "--kinds", "tower"]),
    ("err lookup letters", ["abc", "--lookup", "x"]),
    ("err lookup multi", ["--lookup", "x", "--multi"]),
    ("err lookup no game attrs", ["--lookup", "x", "--attrs"]),
]


def run(args):
    with tempfile.TemporaryDirectory() as tmp:
        out_path = Path(tmp) / "out.txt"
        args = [str(out_path) if a == "OUT" else a for a in args]
        # Run from the repo root, and never pick up the user's own game folder.
        # Reroll cases use Scrabble tile counts unless they name an --odds file,
        # even when local/odds.json exists.
        env = {k: v for k, v in os.environ.items() if k != "ANAGRAMMAR_GAME"}
        env["ANAGRAMMAR_ODDS"] = "none"
        p = subprocess.run([sys.executable, str(CLI), *args], cwd=ROOT, env=env,
                           capture_output=True, text=True, encoding="utf-8")
        out_file = (out_path.read_text(encoding="utf-8")
                    if out_path.exists() else None)
        stdout = p.stdout.replace(str(out_path), "OUT")
    return {"stdout": stdout, "stderr": p.stderr, "code": p.returncode,
            "out_file": out_file}


def main():
    # The merged list the web engine reads for the game cases.
    sys.path.insert(0, str(ROOT))
    import babble
    (ROOT / GAME).with_suffix(".txt").write_text(
        babble.to_text(babble.load(ROOT / GAME)), encoding="utf-8", newline="\n")
    cases = []
    for name, args in CASES:
        cases.append({"name": name, "args": args, **run(args)})
        print(f"{name}: exit {cases[-1]['code']}, "
              f"{len(cases[-1]['stdout'].splitlines())} lines")
    (ROOT / "tests" / "cases.json").write_text(
        json.dumps(cases, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
