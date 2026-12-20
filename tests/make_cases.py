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

CASES = [
    ("single", [POOL]),
    ("single min 5", [POOL, "--min", "5"]),
    ("single blanks", ["retains", "--blanks", "1"]),
    ("single req", [POOL, "--req", "g"]),
    ("single req adds letters", ["tesa", "--req", "qu"]),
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
    # Arrange on the plain word list.
    ("single group first order sc", ["retains", "--group-by", "first",
                                     "--order-by", "sc:desc,word"]),
    ("single group none order length", ["listenpot", "--group-by", "none",
                                        "--order-by", "length,word:desc"]),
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
                                    "--order-by", "armor", "--min", "5"]),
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
]


def run(args):
    with tempfile.TemporaryDirectory() as tmp:
        out_path = Path(tmp) / "out.txt"
        args = [str(out_path) if a == "OUT" else a for a in args]
        # Run from the repo root, and never pick up the user's own game folder.
        env = {k: v for k, v in os.environ.items() if k != "ANAGRAMMAR_GAME"}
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
