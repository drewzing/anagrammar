// web/engine.js must reproduce the CLI's golden outputs in tests/cases.json.
// Run: node tests/test_engine.mjs

import { readFileSync } from "node:fs";
import {
  parseWords, singleWords, formatSingle, multiSearch, multiTop, formatMulti,
  multiAll, UsageError,
} from "../web/engine.js";

const root = new URL("../", import.meta.url);
const words = parseWords(readFileSync(new URL("words.txt", root), "utf8"));
const cases = JSON.parse(readFileSync(new URL("tests/cases.json", root), "utf8"));

// Just enough of anagrammar.py's argparse setup to read the recorded args.
function parseArgs(args) {
  const o = { out: "" };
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
      case "--near":
        if (args[i + 1] !== undefined && /^\d+$/.test(args[i + 1])) o.near = +next();
        else o.near = 2;
        break;
      default: o.letters = a;
    }
  }
  return o;
}

function run(opts) {
  try {
    if (!opts.multi) return { stdout: formatSingle(singleWords(words, opts)), code: 0, out_file: null };
    const search = multiSearch(words, opts);
    if (opts.out && search.done === null) {
      const lines = [];
      const n = multiAll(search, (l) => lines.push(l));
      const note = opts.blanks ? "Note: --blanks is ignored in multi mode.\n\n" : "";
      return {
        stdout: `${note}Wrote ${n.toLocaleString("en-US")} combinations to ${opts.out}\n`,
        code: 0,
        out_file: lines.map((l) => l + "\n").join(""),
      };
    }
    return { stdout: formatMulti(search, multiTop(search), opts), code: 0, out_file: null };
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
  if (c.code !== 0 && got.stderr !== c.stderr) errs.push(`stderr ${JSON.stringify(got.stderr)} != ${JSON.stringify(c.stderr)}`);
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
console.log(`\n${cases.length - fail}/${cases.length} cases match the CLI`);
process.exit(fail ? 1 : 0);
