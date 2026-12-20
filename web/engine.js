// anagrammar engine: a port of anagrammar.py's search with no DOM use, so the
// page's worker and the node tests load the same file.
//
// Signatures are BigInt prime products, as in the Python version: anagrams
// share a signature, and a word fits a pool exactly when the pool's product
// divides by the word's. A 17-letter pool overflows a double, hence BigInt.

const A = 97;
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41,
  43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101].map(BigInt);

export function cleanLetters(s) {
  return (s || "").toLowerCase().replace(/[^a-z]/g, "");
}

function isAlpha(w) {
  return w.length > 0 && /^[a-z]+$/.test(w);
}

function sig(word) {
  let p = 1n;
  for (let i = 0; i < word.length; i++) p *= PRIMES[word.charCodeAt(i) - A];
  return p;
}

function counts(word) {
  const c = new Int32Array(26);
  for (let i = 0; i < word.length; i++) c[word.charCodeAt(i) - A]++;
  return c;
}

// Parse a word list (one word per line) the way load_words does.
export function parseWords(text) {
  const set = new Set();
  for (const line of text.split("\n")) set.add(line.trim().toLowerCase());
  return [...set];
}

// Turn raw options into the CLI's resolved letters, pool and required counts.
export function resolveInput(opts) {
  let letters = cleanLetters(opts.letters);
  const pool = counts(letters);
  const must = counts(cleanLetters(opts.req));
  for (let i = 0; i < 26; i++) {
    if (pool[i] < must[i]) {
      letters += String.fromCharCode(A + i).repeat(must[i] - pool[i]);
      pool[i] = must[i];
    }
  }
  return { letters, pool, must };
}

export const DEFAULTS = {
  letters: "", min: 3, blanks: 0, req: "", multi: false, maxWords: 3,
  include: "", near: 0, starts: "", top: 10,
};

// The message matches the CLI's; code lets the page word it for its own controls.
export class UsageError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Single-word mode. Returns words sorted longest first, then a-z.
export function singleWords(words, opts) {
  const o = { ...DEFAULTS, ...opts };
  const { letters, pool, must } = resolveInput(o);
  const maxLen = letters.length + o.blanks;
  const hits = [];
  for (const w of words) {
    if (!isAlpha(w) || w.length < o.min || w.length > maxLen) continue;
    const c = counts(w);
    let ok = true;
    let short = 0;
    for (let i = 0; i < 26 && ok; i++) {
      if (c[i] < must[i]) ok = false;
      else if (c[i] > pool[i]) {
        short += c[i] - pool[i];
        if (short > o.blanks) ok = false;
      }
    }
    if (ok) hits.push(w);
  }
  hits.sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  return { letters, hits };
}

export function formatSingle(result) {
  const out = [];
  let current = null;
  for (const w of result.hits) {
    if (w.length !== current) {
      current = w.length;
      out.push(`\n--- ${current} letters ---`);
    }
    out.push(w);
  }
  out.push(`\n${result.hits.length} words from ${result.letters.length} letters.`);
  return out.join("\n") + "\n";
}

// Multi-word search setup. Returns an object whose combos(k, d) generator
// yields { words: [...], left: "..." } best ranked first, exactly as
// multi_mode's combos_of + expand do.
export function multiSearch(words, opts) {
  const o = { ...DEFAULTS, ...opts };
  const { letters } = resolveInput(o);
  let poolSig = sig(letters);
  let total = letters.length;
  let prefix = [];
  let maxWords = o.maxWords;
  let done = null;

  if (o.include) {
    const inc = cleanLetters(o.include);
    const incSig = sig(inc);
    if (poolSig % incSig) throw new UsageError("include-unbuildable", `"${inc}" can't be built from ${letters}.`);
    prefix = [inc];
    poolSig /= incSig;
    total -= inc.length;
    maxWords -= 1;
    if (total === 0) done = inc;
    else if (maxWords < 1) throw new UsageError("include-max-words", "--include uses up all of --max-words; raise --max-words.");
  }

  const groups = new Map();
  if (done === null) {
    for (const w of words) {
      if (isAlpha(w) && o.min <= w.length && w.length <= total) {
        const s = sig(w);
        if (poolSig % s === 0n) {
          const g = groups.get(s);
          if (g) g.push(w); else groups.set(s, [w]);
        }
      }
    }
    for (const ws of groups.values()) ws.sort();
  }

  const sigs = [...groups.keys()].sort((a, b) => {
    const la = groups.get(a)[0].length, lb = groups.get(b)[0].length;
    if (la !== lb) return lb - la;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const lens = sigs.map((s) => groups.get(s)[0].length);
  const index = new Map(sigs.map((s, i) => [s, i]));
  const minLen = o.min;

  function* removals(rem, d) {
    const cs = [];
    for (let li = 0; li < 26; li++) {
      const p = PRIMES[li];
      let n = 0;
      while (rem % p === 0n) { rem /= p; n++; }
      if (n) cs.push([li, p, n]);
    }
    function* go(pos, d, prod, out) {
      if (d === 0) { yield [prod, out]; return; }
      if (pos === cs.length) return;
      const [li, p, n] = cs[pos];
      for (let take = Math.min(n, d); take >= 0; take--) {
        yield* go(pos + 1, d - take, prod * p ** BigInt(take),
          out + String.fromCharCode(A + li).repeat(take));
      }
    }
    yield* go(0, d, 1n, "");
  }

  function* combosOf(k, d) {
    function* lastWord(rem, floor, chosen) {
      if (d === 0) {
        const i = index.get(rem);
        if (i !== undefined && i >= floor) yield [[...chosen, i], ""];
        return;
      }
      for (const [outProd, out] of removals(rem, d)) {
        const i = index.get(rem / outProd);
        if (i !== undefined && i >= floor) yield [[...chosen, i], out];
      }
    }

    function* rec(rem, remLen, cands, left, chosen) {
      if (left === 1) { yield* lastWord(rem, chosen[chosen.length - 1], chosen); return; }
      const use = remLen - d;
      const need = Math.ceil(use / left);
      for (let pos = 0; pos < cands.length; pos++) {
        const j = cands[pos];
        const L = lens[j];
        if (L < need) break;
        const s = sigs[j];
        if (rem % s) continue;
        const nrem = rem / s;
        const nlen = remLen - L;
        const nuse = nlen - d;
        if (nuse < minLen * (left - 1) || nuse > L * (left - 1)) continue;
        if (left === 2) {
          yield* rec(nrem, nlen, null, 1, [...chosen, j]);
        } else {
          const sub = [];
          for (let q = pos; q < cands.length; q++) if (nrem % sigs[cands[q]] === 0n) sub.push(cands[q]);
          yield* rec(nrem, nlen, sub, left - 1, [...chosen, j]);
        }
      }
    }

    if (total - d < minLen * k) return;
    if (k === 1) { yield* lastWord(poolSig, 0, []); return; }
    yield* rec(poolSig, total, sigs.map((_, i) => i), k, []);
  }

  const starts = cleanLetters(o.starts).split("").filter(Boolean);

  function* expand(combo, out) {
    const lists = combo.map((i) => groups.get(sigs[i]));
    const pick = new Array(lists.length);
    function* prod(depth) {
      if (depth === lists.length) {
        const ws = [...prefix, ...pick];
        if (starts.length && !starts.every((c) => ws.some((w) => w[0] === c))) return;
        yield { words: ws, left: out };
        return;
      }
      for (const w of lists[depth]) { pick[depth] = w; yield* prod(depth + 1); }
    }
    yield* prod(0);
  }

  function* combos(k, d) {
    for (const [combo, out] of combosOf(k, d)) yield* expand(combo, out);
  }

  return { letters, prefix, maxWords, near: o.near, top: o.top, done, combos };
}

export function lineOf(c) {
  return c.words.join(" ") + (c.left ? `   [left: ${c.left}]` : "");
}

function sectionHeading(n, d) {
  if (d === 0) return `\n=== All ${n} letters used ===`;
  return `\n=== ${n - d} of ${n} letters used (${d} left over) ===`;
}

function wordsHeading(n) {
  return `--- ${n} word${n !== 1 ? "s" : ""} ---`;
}

// Top-N view, grouped the way the CLI prints it. Returns structured sections.
export function multiTop(search) {
  const { near, top, maxWords, prefix } = search;
  const sections = [];
  let capped = false;
  for (let d = 0; d <= near; d++) {
    const sec = { left: d, groups: [] };
    let shown = 0;
    for (let k = 1; k <= maxWords; k++) {
      let group = null;
      for (const c of search.combos(k, d)) {
        if (shown >= top) break;
        if (!group) { group = { words: k + prefix.length, combos: [] }; sec.groups.push(group); }
        group.combos.push(c);
        shown++;
      }
      if (shown >= top) { capped = true; break; }
    }
    sec.count = shown;
    sections.push(sec);
  }
  return { sections, capped };
}

// Text identical to the CLI's stdout for multi mode (without --out).
export function formatMulti(search, view, opts = {}) {
  const out = [];
  if (opts.blanks) out.push("Note: --blanks is ignored in multi mode.\n");
  if (search.done !== null) {
    out.push(search.done, "\n1 combination found.");
    return out.join("\n") + "\n";
  }
  const n = search.letters.length;
  const show = search.near > 0;
  let grand = 0;
  for (const sec of view.sections) {
    if (show) out.push(sectionHeading(n, sec.left));
    for (const g of sec.groups) {
      out.push((show ? "" : "\n") + wordsHeading(g.words));
      for (const c of g.combos) out.push(lineOf(c));
    }
    if (show && sec.count === 0) out.push("(none)");
    grand += sec.count;
  }
  if (grand === 0) {
    out.push("No combinations found. Try raising --max-words, lowering --min, or adding --near.");
  } else if (view.capped) {
    const per = show ? " per section" : "";
    out.push(`\nShowing top ${search.top}${per}. Use --top N to show more, or --out FILE to save them all.`);
  } else {
    out.push(`\n${grand} combination${grand !== 1 ? "s" : ""} found.`);
  }
  return out.join("\n") + "\n";
}

// Every combo, in the --out file format. onLine is called per line; returns count.
export function multiAll(search, onLine) {
  const show = search.near > 0;
  const n = search.letters.length;
  let count = 0;
  if (search.done !== null) { onLine(search.done); return 1; }
  for (let d = 0; d <= search.near; d++) {
    if (show) onLine(sectionHeading(n, d).replace(/^\n/, ""));
    for (let k = 1; k <= search.maxWords; k++) {
      for (const c of search.combos(k, d)) { onLine(lineOf(c)); count++; }
    }
    if (show) onLine("");
  }
  return count;
}
