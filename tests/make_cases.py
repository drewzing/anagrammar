"""Record golden outputs from anagrammar.py into tests/cases.json.

Run only when the CLI's behaviour is meant to change:
    python tests/make_cases.py
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / "anagrammar.py"
POOL = "aelrstnodcipmughb"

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
]


def run(args):
    with tempfile.TemporaryDirectory() as tmp:
        out_path = Path(tmp) / "out.txt"
        args = [str(out_path) if a == "OUT" else a for a in args]
        p = subprocess.run([sys.executable, str(CLI), *args],
                           capture_output=True, text=True, encoding="utf-8")
        out_file = (out_path.read_text(encoding="utf-8")
                    if out_path.exists() else None)
        stdout = p.stdout.replace(str(out_path), "OUT")
    return {"stdout": stdout, "stderr": p.stderr, "code": p.returncode,
            "out_file": out_file}


def main():
    cases = []
    for name, args in CASES:
        cases.append({"name": name, "args": args, **run(args)})
        print(f"{name}: exit {cases[-1]['code']}, "
              f"{len(cases[-1]['stdout'].splitlines())} lines")
    (ROOT / "tests" / "cases.json").write_text(
        json.dumps(cases, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
