"""Keep or reroll: the odds file, the vowel rule and serve.py's /local/odds.json.

Every odds file here is written to a temporary folder with invented numbers.
"""

import hashlib
import http.client
import json
import os
import subprocess
import sys
import threading
from functools import partial
from pathlib import Path

import pytest

from make_cases import CLI, ROOT

sys.path.insert(0, str(ROOT))
import anagrammar  # noqa: E402

# Invented rule: p = clamp(0.5 + 1.0 * (0.5 - r), 0.2, 0.8), 0.5 with nothing held.
RULE = {"vowels": "aeiou", "empty_share": 0.5, "target": 0.5, "base": 0.5,
        "slope": 1.0, "min": 0.2, "max": 0.8}


def odds_file(tmp_path, rule=RULE, **extra):
    path = tmp_path / "odds.json"
    path.write_text(json.dumps({"vowel_rule": rule, **extra}), encoding="utf-8")
    return path


def fixed_rng(*fractions):
    """An rng returning these fractions of 2**32, in turn."""
    vals = iter(int(f * 2 ** 32) for f in fractions)
    return lambda: next(vals)


def test_vowel_rule_chance_follows_held_tiles(tmp_path):
    odds, _ = anagrammar.read_odds(odds_file(tmp_path))
    draw = anagrammar.make_drawer(odds)
    vowel = lambda i: odds["vowels"][i]
    # Nothing held: p = 0.5. A first draw of 0.49 picks a vowel, 0.51 a consonant.
    assert vowel(draw(fixed_rng(0.49, 0.0), 0, 0))
    assert not vowel(draw(fixed_rng(0.51, 0.0), 0, 0))
    # All 4 held tiles vowels: r = 1, p = 0.5 - 0.5 = 0, clamped up to 0.2.
    assert vowel(draw(fixed_rng(0.19, 0.0), 4, 4))
    assert not vowel(draw(fixed_rng(0.21, 0.0), 4, 4))
    # No held vowels: r = 0, p = 1.0, clamped down to 0.8.
    assert vowel(draw(fixed_rng(0.79, 0.0), 0, 4))
    assert not vowel(draw(fixed_rng(0.81, 0.0), 0, 4))
    # 1 vowel of 4 held: r = 0.25, p = 0.75.
    assert vowel(draw(fixed_rng(0.74, 0.0), 1, 4))
    assert not vowel(draw(fixed_rng(0.76, 0.0), 1, 4))


def test_second_pick_is_weighted_within_the_pool(tmp_path):
    weights = {ch: 0 for ch in "abcdefghijklmnopqrstuvwxyz"}
    weights.update(a=1, e=3, t=1, s=1)
    odds, _ = anagrammar.read_odds(odds_file(tmp_path, weights=weights))
    draw = anagrammar.make_drawer(odds)
    letter = lambda i: chr(97 + i)
    # Vowel pool a:1, e:3 (total 4): a below 1/4, e above.
    assert letter(draw(fixed_rng(0.0, 0.24), 0, 0)) == "a"
    assert letter(draw(fixed_rng(0.0, 0.26), 0, 0)) == "e"
    # Consonant pool s:1, t:1, in a-z order.
    assert letter(draw(fixed_rng(0.99, 0.49), 0, 0)) == "s"
    assert letter(draw(fixed_rng(0.99, 0.51), 0, 0)) == "t"


def test_without_odds_draws_follow_tile_counts():
    draw = anagrammar.make_drawer(None)
    rng = anagrammar.mulberry32(1)
    seen = [0] * 26
    for _ in range(98 * 400):
        seen[draw(rng, 0, 0)] += 1
    for i, n in enumerate(seen):
        assert abs(n / 400 - anagrammar.TILE_COUNTS[i]) < 1.5


def test_mulberry32_known_values():
    """The reference mulberry32's first outputs for seed 1 (the JS twin is
    checked by the golden cases)."""
    rng = anagrammar.mulberry32(1)
    got = [rng() for _ in range(3)]
    assert got == [2693262067, 11749833, 2265367787]


@pytest.mark.parametrize("bad", [
    {"vowel_rule": {**RULE, "slope": "x"}},
    {"weights": {"a": 1.5}},
    {"weights": {ch: 0 for ch in "abcdefghijklmnopqrstuvwxyz"}},
    {"vowel_rule": RULE, "weights": {"a": 0, "e": 0, "i": 0, "o": 0, "u": 0}},
    [],
    {"cost": {"normal": [0, 1, 2, 3, 4, 5, 6]}},  # fewer than 8 rerolls
    {"cost": {"normal": [0, 1, 2, 3, 4, 5, 6, -7]}},
    {"cost": {"normal": [0, 1, 2.5, 4, 5, 6, 7, 8]}},
    {"cost": []},
    {"cost": {"normal": {"label": 3, "ore": [0, 1, 2, 3, 4, 5, 6, 7]}}},
    {"cost": {"normal": {"label": " ", "ore": [0, 1, 2, 3, 4, 5, 6, 7]}}},
    {"cost": {"normal": {"label": "x"}}},      # no ore list
])
def test_bad_odds_files_are_refused(bad):
    with pytest.raises(ValueError):
        anagrammar.parse_odds(bad)


def run_cli(args, **env_extra):
    env = {k: v for k, v in os.environ.items() if k not in ("ANAGRAMMAR_GAME", "ANAGRAMMAR_ODDS")}
    env.update(env_extra)
    return subprocess.run([sys.executable, str(CLI), *args], cwd=ROOT, env=env,
                          capture_output=True, text=True, encoding="utf-8")


def test_odds_file_labels_and_changes_the_draws(tmp_path):
    path = str(odds_file(tmp_path))
    base = ["--reroll", "aeiqrtx", "--trials", "30"]
    game = run_cli([*base, "--odds", path], ANAGRAMMAR_ODDS="none")
    env = run_cli(base, ANAGRAMMAR_ODDS=path)
    est = run_cli(base, ANAGRAMMAR_ODDS="none")
    assert game.returncode == 0 and "Game odds." in game.stdout
    assert env.stdout == game.stdout          # ANAGRAMMAR_ODDS stands in for --odds
    assert "Estimated odds (Scrabble tile counts)." in est.stdout
    assert est.stdout.split("\n", 3)[3] != game.stdout.split("\n", 3)[3]


def test_unreadable_odds_file(tmp_path):
    bad = tmp_path / "odds.json"
    bad.write_text("{not json", encoding="utf-8")
    got = run_cli(["--reroll", "abc", "--odds", str(bad)])
    assert got.returncode == 1
    assert got.stderr.startswith("Couldn't read the odds file")


def fake_install(tmp_path, dll_bytes):
    data = tmp_path / "game" / "TowersOfBabble_Data"
    (data / "StreamingAssets").mkdir(parents=True)
    (data / "StreamingAssets" / "units.json").write_text("{}", encoding="utf-8")
    (data / "Managed").mkdir()
    (data / "Managed" / "Assembly-CSharp.dll").write_bytes(dll_bytes)
    return tmp_path / "game"


def test_odds_stale_compares_the_game_code_hash(tmp_path):
    game = fake_install(tmp_path, b"version one")
    same = {"sha256": hashlib.sha256(b"version one").hexdigest()}
    other = {"sha256": hashlib.sha256(b"version two").hexdigest()}
    assert not anagrammar.odds_stale(same, str(game))
    assert anagrammar.odds_stale(other, str(game))
    assert not anagrammar.odds_stale({}, str(game))            # no hash recorded
    assert not anagrammar.odds_stale(other, "")                # no game folder
    assert not anagrammar.odds_stale(other, str(tmp_path / "missing"))


@pytest.fixture
def server(tmp_path, monkeypatch):
    import http.server
    import serve
    monkeypatch.setattr(serve, "ODDS", tmp_path / "odds.json")
    handler = partial(serve.Handler, directory=str(ROOT))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd.server_address[1], tmp_path / "odds.json"
    httpd.shutdown()
    httpd.server_close()


def get(port, path, host=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", path, headers={"Host": host or f"127.0.0.1:{port}"})
    r = c.getresponse()
    body = r.read()
    c.close()
    return r.status, r.getheader("Content-Type"), body


def test_serve_odds_only_when_present(server):
    port, path = server
    assert get(port, "/local/odds.json")[0] == 404
    path.write_text('{"vowel_rule": null}', encoding="utf-8")
    status, ctype, body = get(port, "/local/odds.json")
    assert status == 200 and ctype == "application/json"
    assert body == b'{"vowel_rule": null}'
    # The same Host and dot-path checks as every other path.
    assert get(port, "/local/odds.json", host="evil.example:80")[0] == 403
    assert get(port, "/local/.odds.json")[0] == 404
    assert get(port, "/local/other.json")[0] == 404


INVENTED = str(ROOT / "tests" / "fixtures" / "odds_invented.json")


def cost_lines(out):
    return [line for line in out.splitlines() if line.startswith("Ore cost")]


def test_cost_line_sums_each_schedule_for_n_rerolls():
    # The fixture's invented schedules: plain 2, 3, 5, 7, 9, 10, 12, 15;
    # dear 2, 6, 11, 20, 31, 45, 60, 80.
    for n, want in [(2, "5 (plain), 8 (dear)"), (3, "10 (plain), 19 (dear)"),
                    (4, "17 (plain), 39 (dear)"), (8, "63 (plain), 255 (dear)")]:
        got = run_cli(["--reroll", "aeiqrtx", "--odds", INVENTED, "--rerolls", str(n),
                       "--trials", "5"])
        assert got.returncode == 0, got.stderr
        assert cost_lines(got.stdout) == [f"Ore cost of {n} rerolls: {want}."]


def test_no_cost_line_without_a_cost_entry_or_for_one_reroll(tmp_path):
    base = ["--reroll", "aeiqrtx", "--trials", "5"]
    no_cost = run_cli([*base, "--odds", str(odds_file(tmp_path)), "--rerolls", "3"])
    estimated = run_cli([*base, "--rerolls", "3"], ANAGRAMMAR_ODDS="none")
    one = run_cli([*base, "--odds", INVENTED])
    for got in (no_cost, estimated, one):
        assert got.returncode == 0, got.stderr
        assert cost_lines(got.stdout) == []
    assert "These figures are a floor" in estimated.stdout
    assert "floor" not in one.stdout


def test_cost_label_replaces_the_schedule_name(tmp_path):
    path = odds_file(tmp_path, cost={"plain": [2, 3, 5, 7, 9, 10, 12, 15],
                                     "DearRerolls": {"label": "dear", "ore": [2, 6, 11, 20, 31, 45, 60, 80]}})
    got = run_cli(["--reroll", "aeiqrtx", "--odds", str(path), "--rerolls", "2", "--trials", "5"])
    assert got.returncode == 0, got.stderr
    assert cost_lines(got.stdout) == ["Ore cost of 2 rerolls: 5 (plain), 8 (dear)."]


def first_figures(out):
    """{keep set: its first figure} from the keep sets table."""
    rows = out.split("--- keep sets tried", 1)[1].splitlines()[2:]
    return {r.split()[0]: r.split()[2] for r in rows if r.strip()}


@pytest.mark.parametrize("goal", ["longest", "every"])
def test_first_reroll_figure_holds_for_every_n(goal):
    """Common random numbers: the 1 reroll column matches --rerolls 1 for every set."""
    base = ["--reroll", "aeirqtx", "--keep", "e", "--toss", "q", "--goal", goal,
            "--trials", "40", "--seed", "3"]
    one = first_figures(run_cli([*base, "--rerolls", "1"], ANAGRAMMAR_ODDS="none").stdout)
    for n in (2, 4, 8):
        got = first_figures(run_cli([*base, "--rerolls", str(n)], ANAGRAMMAR_ODDS="none").stdout)
        shared = set(one) & set(got)
        assert shared
        assert {k: got[k] for k in shared} == {k: one[k] for k in shared}


def test_one_reroll_is_unchanged_by_the_multi_reroll_code():
    """--rerolls 1 is the default and gives the same text as leaving it out."""
    base = ["--reroll", "listnox", "--trials", "20"]
    assert run_cli([*base, "--rerolls", "1"]).stdout == run_cli(base).stdout
