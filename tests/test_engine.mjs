// web/engine.js must reproduce the CLI's golden outputs in tests/cases.json.
// Run: node tests/test_engine.mjs

import { readFileSync } from "node:fs";
import {
  parseWords, parseGame, checkArrange, singleWords, formatSingle, multiSearch,
  multiTop, formatMulti, multiAll, formatWrote, lookup, formatLookup, UsageError,
  reroll, formatReroll, parseOdds,
} from "../web/engine.js";

const root = new URL("../", import.meta.url);
const words = parseWords(readFileSync(new URL("words.txt", root), "utf8"));
const cases = JSON.parse(readFileSync(new URL("tests/cases.json", root), "utf8"));

// Just enough of anagrammar.py's argparse setup to read the recorded args.
function parseArgs(args) {
  const o = { out: "", has: [], where: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = () => args[++i];
    switch (a) {
      case "--min": o.min = +next(); break;
      case "--blanks": o.blanks = +next(); break;
      case "--req": o.req = next(); break;
      case "--multi": o.multi = true; break;
      case "--max-words": o.maxWords = +next(); break;
      case "--include": o.include = next(); break;
      case "--starts": o.starts = next(); break;
      case "--top": o.top = +next(); break;
      case "--out": o.out = next(); break;
      case "--words": o.wordsFile = next(); break;
      case "--game": o.gameDir = next(); break;
      case "--attrs": o.attrs = true; break;
      case "--has": o.has.push(next()); break;
      case "--where": o.where.push(next()); break;
      case "--group-by": o.group = next(); break;
      case "--order-by": o.order = next(); break;
      case "--kinds": o.kinds = next(); break;
      case "--filter": o.filter = next(); break;
      case "--prefix": o.prefix = next(); break;
      case "--contains": o.contains = next(); break;
      case "--contains-mode": o.containsMode = next(); break;
      case "--reroll": o.reroll = next(); break;
      case "--keep": o.keep = next(); break;
      case "--toss": o.toss = next(); break;
      case "--rerolls": o.rerolls = +next(); break;
      case "--goal": o.goal = next(); break;
      case "--trials": o.trials = +next(); break;
      case "--seed": o.seed = +next(); break;
      case "--odds": o.oddsFile = next(); break;
      case "--lookup":
        if (args[i + 1] !== undefined && !args[i + 1].startsWith("-")) o.lookup = next();
        else o.lookup = "";
        break;
      case "--near":
        if (args[i + 1] !== undefined && /^\d+$/.test(args[i + 1])) o.near = +next();
        else o.near = 2;
        break;
      default: o.letters = a;
    }
  }
  return o;
}

// What main() does before the search: arrange checks, then --words/--game,
// then reading the game's data. --game DIR reads DIR.txt, the merged list
// babble.to_text writes (tests/make_cases.py makes the fixture's).
function load(opts) {
  checkArrange(opts);
  if (opts.wordsFile && opts.gameDir) throw new UsageError("words-and-game", "Use --words or --game, not both.");
  if (!opts.gameDir) return { list: words, game: null };
  let text;
  try {
    text = readFileSync(new URL(opts.gameDir + ".txt", root), "utf8");
  } catch {
    throw new UsageError("game-unreadable", "Couldn't read the game's word list: No units.json found in "
      + `${opts.gameDir} or its TowersOfBabble_Data/StreamingAssets folder.`);
  }
  const g = parseGame(text);
  return { list: g.words, game: g.game };
}

function run(opts) {
  try {
    const { list, game } = load(opts);
    opts = { ...opts, game };
    // The CLI prints the --req warning to stderr before the results.
    const err = (r) => (r.warning ? r.warning + "\n" : "");
    if (opts.reroll !== undefined) {
      // make_cases runs the CLI with ANAGRAMMAR_ODDS=none: estimated odds
      // unless --odds names a file.
      if (opts.oddsFile) opts.odds = parseOdds(readFileSync(new URL(opts.oddsFile, root), "utf8"));
      return { stdout: formatReroll(reroll(list, opts)), stderr: "", code: 0, out_file: null };
    }
    if (opts.lookup !== undefined) return { stdout: formatLookup(lookup(list, opts)), stderr: "", code: 0, out_file: null };
    if (!opts.multi) {
      const r = singleWords(list, opts);
      return { stdout: formatSingle(r), stderr: err(r), code: 0, out_file: null };
    }
    const search = multiSearch(list, opts);
    // The CLI writes no file when a Contains letter is missing.
    if (opts.out && search.done === null && !search.containsWarning) {
      const lines = [];
      const n = multiAll(search, (l) => lines.push(l));
      return {
        stdout: formatWrote(search, n, opts.out, opts),
        stderr: err(search),
        code: 0,
        out_file: lines.map((l) => l + "\n").join(""),
      };
    }
    return { stdout: formatMulti(search, multiTop(search), opts), stderr: err(search), code: 0, out_file: null };
  } catch (e) {
    if (e instanceof UsageError) return { stdout: "", stderr: e.message + "\n", code: 1, out_file: null };
    throw e;
  }
}

let fail = 0;
for (const c of cases) {
  const t0 = performance.now();
  const got = run(parseArgs(c.args));
  const ms = (performance.now() - t0).toFixed(0);
  const errs = [];
  if (got.code !== c.code) errs.push(`exit ${got.code} != ${c.code}`);
  if (got.stdout !== c.stdout) errs.push("stdout differs");
  if (got.stderr !== c.stderr) errs.push(`stderr ${JSON.stringify(got.stderr)} != ${JSON.stringify(c.stderr)}`);
  if (got.out_file !== c.out_file) errs.push("out file differs");
  if (errs.length) {
    fail++;
    console.log(`FAIL ${c.name} (${ms} ms): ${errs.join("; ")}`);
    if (got.stdout !== c.stdout) {
      const a = got.stdout.split("\n"), b = c.stdout.split("\n");
      const i = a.findIndex((l, j) => l !== b[j]);
      console.log(`  first diff at line ${i}: got ${JSON.stringify(a[i])} want ${JSON.stringify(b[i])}`);
    }
  } else {
    console.log(`ok   ${c.name} (${ms} ms)`);
  }
}
// Page-only options: pinned and tossed rack positions (no CLI twin).
const checks = [];
function check(name, ok) {
  checks.push(name);
  if (!ok) { fail++; console.log(`FAIL ${name}`); } else console.log(`ok   ${name}`);
}
{
  const base = { reroll: "eeeeoo", trials: 20, seed: 2 };
  const byLetters = reroll(words, { ...base, keep: "e", toss: "ee" });
  const byPos = reroll(words, { ...base, pinned: [0], tossed: [1, 2] });
  check("tossed positions match --toss", formatReroll(byLetters) === formatReroll(byPos));
  // keep letters with tossed positions: the pin skips a tossed tile.
  const mixed = reroll(words, { ...base, keep: "e", tossed: [0] });
  check("pin skips a tossed tile", !mixed.tiles[0].pinned && mixed.tiles[0].tossed
    && mixed.tiles[1].pinned && !mixed.tiles[0].keep);
  let code = null;
  try { reroll(words, { ...base, pinned: [3], tossed: [3] }); } catch (e) { code = e.code; }
  check("same tile pinned and tossed", code === "toss-pinned");
}
console.log(`\n${cases.length + checks.length - fail}/${cases.length + checks.length} cases and checks pass`);
process.exit(fail ? 1 : 0);
