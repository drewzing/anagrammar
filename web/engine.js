// anagrammar engine: a port of anagrammar.py's search with no DOM use, so the
// page's worker and the node tests load the same file.
//
// Signatures are BigInt prime products, as in the Python version: anagrams
// share a signature, and a word fits a pool exactly when the pool's product
// divides by the word's. A 17-letter pool overflows a double, hence BigInt.
//
// Game data (Towers of Babble, read from the user's own install) arrives as
// opts.game: a Map from parseGame, or null. Nothing from the game is stored
// in this repository.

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

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Standard Scrabble tile values, a-z.
const TILES = [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10];

export function sc(word) {
  let s = 0;
  for (let i = 0; i < word.length; i++) s += TILES[word.charCodeAt(i) - A];
  return s;
}

// --group-by and --order-by fields. kind and budget need the game's data.
export const SINGLE_GROUPS = ["length", "kind", "first", "none"];
export const SINGLE_ORDERS = ["word", "length", "budget", "sc"];
export const MULTI_GROUPS = ["left", "words", "none"];
export const MULTI_ORDERS = ["rank", "word", "budget", "sc", "longest"];
const GAME_FIELDS = new Set(["kind", "budget"]);
export const KIND_ORDER = ["tower", "harvester", "mod"];
const TEXT_FIELDS = new Set(["kind", "cat"]);
// Fields that sort A to Z (or best first) by default; every number sorts high first.
const LOW_FIRST = new Set(["word", "rank"]);
// The highest --near the left-over suggestion tries.
export const NEAR_MAX = 3;

// Names used before v1.2, still accepted (babble.py's ALIASES and KIND_ALIASES).
export const ALIASES = {
  "firerate buff aura": "attack speed aura",
  "dmg buff aura": "damage aura",
  "armor buff aura": "armor aura",
  "armor shred": "shred",
  "multi harvest": "multi-harvest",
};
export const KIND_ALIASES = { action: "mod", quality: "mod" };

// An attribute's name as the game labels it; old names are aliases.
export function canonical(name, names) {
  if (names.size && !names.has(name)) {
    const alt = Object.prototype.hasOwnProperty.call(ALIASES, name) ? ALIASES[name] : null;
    if (alt !== null && names.has(alt)) return alt;
  }
  return name;
}

// Parse a word list (one word per line) the way load_words does.
export function parseWords(text) {
  const set = new Set();
  for (const line of text.split("\n")) set.add(line.trim().toLowerCase());
  return [...set];
}

// Parse the merged game list (babble.to_text): one word per line,
// word, kind, category, budget, effect, name=value;... tab-separated.
// Returns { words: normal-category words, game: Map(word -> info) } where
// info is { kind, cat, budget (text, as in the file), effect, attrs: Map(name -> number) }.
export function parseGame(text) {
  const game = new Map();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line) continue;
    const [word, kind = "", cat = "", budget = "0", effect = "", attrText = ""] = line.split("\t");
    const attrs = new Map();
    for (const part of attrText.split(";")) {
      if (!part) continue;
      const eq = part.lastIndexOf("=");
      attrs.set(part.slice(0, eq), Number(part.slice(eq + 1)));
    }
    game.set(word, { kind, cat, budget, effect, attrs });
  }
  const words = [];
  for (const [w, info] of game) if (info.cat === "normal") words.push(w);
  return { words, game };
}

// The sentence for required letters the pool lacks (the CLI prints it to stderr).
// ignored: Int32Array(26) of extra counts.
export function reqWarning(ignored, pool) {
  const items = [];
  let total = 0;
  for (let i = 0; i < 26; i++) {
    const n = ignored[i];
    if (!n) continue;
    total += n;
    const ch = String.fromCharCode(A + i);
    if (pool[i] === 0) items.push(ch.repeat(n));
    else items.push(n === 1 ? `another ${ch}` : `${n} more ${ch}`);
  }
  const text = items.length === 1 ? items[0] : items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
  return total === 1
    ? `Must contain letters: ${text} isn't in your letters, so it's being ignored.`
    : `Must contain letters: ${text} aren't in your letters, so they're being ignored.`;
}

// Turn raw options into the CLI's resolved letters, pool and required counts.
// Required letters the pool can't supply are dropped from the requirement:
// ignored holds them a-z (e.g. "qz"), and warning the sentence for them, or null.
export function resolveInput(opts) {
  const letters = cleanLetters(opts.letters);
  const pool = counts(letters);
  const want = counts(cleanLetters(opts.req));
  const must = new Int32Array(26);
  const extra = new Int32Array(26);
  let ignored = "";
  for (let i = 0; i < 26; i++) {
    must[i] = Math.min(want[i], pool[i]);
    extra[i] = want[i] - must[i];
    ignored += String.fromCharCode(A + i).repeat(extra[i]);
  }
  return { letters, pool, must, ignored, warning: ignored ? reqWarning(extra, pool) : null };
}

export const DEFAULTS = {
  letters: "", min: 3, blanks: 0, req: "", multi: false, maxWords: 3,
  include: "", near: 0, starts: "", top: 10, out: "",
  game: null, attrs: false, group: "", order: "", has: [], where: [],
  kinds: "", lookup: null,
};

// The message matches the CLI's; code lets the page word it for its own controls.
export class UsageError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- options

function gameOf(o) {
  return o.game && o.game.size ? o.game : null;
}

function asList(x) {
  if (x === undefined || x === null || x === "") return [];
  return Array.isArray(x) ? x : [x];
}

// "budget:desc,word" -> [["budget", true], ["word", false]].
export function parseOrder(text) {
  return text.split(",").map((part) => {
    const p = part.trim();
    const i = p.indexOf(":");
    const field = i < 0 ? p : p.slice(0, i);
    const way = i < 0 ? "" : p.slice(i + 1);
    if (!["", "asc", "desc"].includes(way)) {
      throw new UsageError("order-direction", `--order-by: use FIELD, FIELD:asc or FIELD:desc, not ${p}`);
    }
    return [field, way === "desc" || (way === "" && !LOW_FIRST.has(field))];
  });
}

// The checks the CLI makes before it reads any word list: --top (multi),
// --order-by syntax, then --group-by. A caller that loads game data itself should call this
// first to keep the CLI's order of errors; the search functions call it again.
// Returns { group, order: [[field, desc], ...], arranged, orders }.
export function checkArrange(opts) {
  const o = { ...DEFAULTS, ...opts };
  if (o.multi && o.top < 1) throw new UsageError("top", "--top must be 1 or more.");
  if (o.lookup !== null && o.lookup !== undefined) {
    if (cleanLetters(o.letters)) throw new UsageError("lookup-letters", "Give LETTERS or --lookup PATTERN, not both.");
    if (o.multi) throw new UsageError("lookup-multi", "--lookup can't be used with --multi.");
  }
  const [groups, orders] = o.multi ? [MULTI_GROUPS, MULTI_ORDERS] : [SINGLE_GROUPS, SINGLE_ORDERS];
  const arranged = Boolean(o.group || o.order);
  const group = o.group || groups[0];
  const order = parseOrder(o.order || orders[0]);
  if (!groups.includes(group)) {
    throw new UsageError("group", `--group-by must be one of: ${groups.join(", ")}`);
  }
  return { group, order, arranged, orders };
}

// Every attribute name any game word has.
export function attrNames(game) {
  const names = new Set();
  if (game) for (const info of game.values()) for (const n of info.attrs.keys()) names.add(n);
  return names;
}

function attrOf(game, w, name) {
  const info = game && game.get(w);
  return info && info.attrs.has(name) ? info.attrs.get(name) : null;
}

// A word's value for a filter field, or null if it has none.
export function wordValue(game, w, name) {
  if (name === "length") return w.length;
  if (name === "sc") return sc(w);
  const info = game ? game.get(w) : undefined;
  if (info === undefined) return null;
  if (TEXT_FIELDS.has(name)) return info[name];
  if (name === "budget") return Number(info.budget);
  return attrOf(game, w, name);
}

// Python's float() for the --where value, or null if it isn't a number.
function pyFloat(s) {
  const t = s.trim();
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t[0] === "-" ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  const D = "\\d(?:_?\\d)*";
  if (new RegExp(`^[+-]?(?:${D}(?:\\.(?:${D})?)?|\\.${D})(?:e[+-]?${D})?$`, "i").test(t)) {
    return Number(t.replace(/_/g, ""));
  }
  return null;
}

const FILTER = /^\s*(.+?)\s*(>=|<=|!=|>|<|=)\s*(.+?)\s*$/;
const OPS = {
  ">": (a, b) => a > b, ">=": (a, b) => a >= b, "<": (a, b) => a < b,
  "<=": (a, b) => a <= b, "=": (a, b) => a === b, "!=": (a, b) => a !== b,
};

// A test for --has and --where (word -> boolean), or null when neither is given.
export function makeFilter(game, has, where) {
  if (!has.length && !where.length) return null;
  const names = attrNames(game);
  const known = new Set([...names, ...TEXT_FIELDS, "budget", "length", "sc"]);
  const tests = [];
  for (const raw of has) {
    const name = canonical(raw.trim().toLowerCase(), names);
    if (!names.has(name)) throw new UsageError("has-unknown", `--has: no word has an attribute called ${name}.`);
    tests.push((w) => wordValue(game, w, name) !== null);
  }
  for (const expr of where) {
    const m = FILTER.exec(expr.toLowerCase());
    if (!m) throw new UsageError("where-syntax", `--where: use "NAME OP VALUE", e.g. "armor>5", not ${expr}`);
    const name = canonical(m[1], names);
    const op = m[2];
    let want = m[3];
    if (!known.has(name)) throw new UsageError("where-unknown", `--where: no word has an attribute called ${name}.`);
    if (TEXT_FIELDS.has(name)) {
      if (op !== "=" && op !== "!=") throw new UsageError("where-text-op", `--where: ${name} can only use = or !=.`);
      if (name === "kind" && Object.prototype.hasOwnProperty.call(KIND_ALIASES, want)) want = KIND_ALIASES[want];
    } else {
      const n = pyFloat(want);
      if (n === null) throw new UsageError("where-number", `--where: ${name} needs a number, not ${want}`);
      want = n;
    }
    const test = OPS[op];
    tests.push((w) => {
      const v = wordValue(game, w, name);
      return v !== null && test(v, want);
    });
  }
  return (w) => tests.every((t) => t(w));
}

// --kinds "tower,mod" (or an array) -> Set of kinds; null when every kind is wanted.
export function parseKinds(kinds) {
  const parts = Array.isArray(kinds) ? kinds : String(kinds || "").trim().toLowerCase().split(/[,\s]+/);
  const out = new Set();
  for (let k of parts) {
    k = String(k).toLowerCase();
    if (!k) continue;
    if (Object.prototype.hasOwnProperty.call(KIND_ALIASES, k)) k = KIND_ALIASES[k];
    if (!KIND_ORDER.includes(k)) throw new UsageError("kinds-unknown", `--kinds: use tower, harvester or mod, not ${k}`);
    out.add(k);
  }
  return out.size ? out : null;
}

// Every option check, in the CLI's order (after the word list is read).
function prepare(o) {
  const checked = checkArrange(o);
  const { group, arranged, orders } = checked;
  const game = gameOf(o);
  const names = attrNames(game);
  const order = checked.order.map(([f, desc]) => [canonical(f, names), desc]);
  for (const [field] of order) {
    if (!orders.includes(field) && !names.has(field)) {
      throw new UsageError("order", `--order-by must use: ${orders.join(", ")}` + (game ? ", or an attribute name" : ""));
    }
  }
  const has = asList(o.has), where = asList(o.where);
  if ((has.length || where.length) && !game) {
    throw new UsageError("filter-needs-game", "--has and --where need the game's data (--game).");
  }
  const match = makeFilter(game, has, where);
  const needs = [group, ...order.map(([f]) => f)].filter((f) => GAME_FIELDS.has(f)).sort();
  if (needs.length && !game) {
    throw new UsageError("arrange-needs-game", `--group-by/--order-by ${needs[0]} needs the game's data (--game).`);
  }
  if (o.attrs && !game) throw new UsageError("attrs-needs-game", "--attrs needs the game's data (--game).");
  const kindsGiven = Array.isArray(o.kinds) ? o.kinds.length > 0 : Boolean(o.kinds);
  if (kindsGiven && !game) throw new UsageError("kinds-needs-game", "--kinds needs the game's data (--game).");
  const kinds = parseKinds(o.kinds);
  const kindOk = kinds ? (w) => { const g = game.get(w); return g !== undefined && kinds.has(g.kind); } : null;
  if (o.multi && o.out && (arranged || o.attrs)) {
    throw new UsageError("out-arranged", "--out saves every combo in rank order; it can't be used with "
      + "--group-by, --order-by or --attrs.");
  }
  return { game, group, order, match, kinds, kindOk, attrs: Boolean(o.attrs) };
}

// ---------------------------------------------------------------- arranging

// Sort items by each [field, desc] in order; ties keep the incoming order.
// A field not in keys is a game attribute: value(item, field) gives its
// number, or null, and items without it sort last either way.
export function arrange(items, order, keys, value) {
  let out = items.slice();
  for (let i = order.length - 1; i >= 0; i--) {
    const [field, desc] = order[i];
    const dir = desc ? -1 : 1;
    const k = Object.prototype.hasOwnProperty.call(keys, field) ? keys[field] : null;
    const dec = out.map((it) => [k ? k(it) : value(it, field), it]);
    dec.sort(k
      ? (a, b) => cmp(a[0], b[0]) * dir
      : (a, b) => {
        if (a[0] === null || b[0] === null) return (a[0] === null) - (b[0] === null);
        return cmp(a[0], b[0]) * dir;
      });
    out = dec.map((d) => d[1]);
  }
  return out;
}

// Split items into [group, items] pairs, groups sorted by compareGroups.
function grouped(items, key, compareGroups) {
  const groups = new Map();
  for (const it of items) {
    const g = key(it);
    if (groups.has(g)) groups.get(g).push(it); else groups.set(g, [it]);
  }
  return [...groups].sort((a, b) => compareGroups(a[0], b[0]));
}

function pad(s, n) { s = String(s); return s.length >= n ? s : s + " ".repeat(n - s.length); }
function lpad(s, n) { s = String(s); return s.length >= n ? s : " ".repeat(n - s.length) + s; }

// One fixed-width details line: word, kind, budget, Scrabble score, effect.
export function row(word, info) {
  return `${pad(word, 15)} ${pad(info.kind, 9)} ${lpad(info.budget, 7)} ${lpad(sc(word), 3)}  ${info.effect}`;
}

// The game's cursed and blocked words that fit, longest first then a-z.
function extras(game, fits) {
  const out = { cursed: [], blocked: [] };
  if (!game) return out;
  for (const [w, info] of game) {
    if ((info.cat === "cursed" || info.cat === "blocked") && fits(w)) out[info.cat].push(w);
  }
  for (const ws of Object.values(out)) ws.sort((a, b) => b.length - a.length || cmp(a, b));
  return out;
}

// Plain per-word details for the page:
// { word: { kind, cat, budget (text), effect, attrs: { name: number }, sc } }.
function infoFor(game, wordLists) {
  const info = {};
  if (!game) return info;
  for (const ws of wordLists) {
    for (const w of ws) {
      const g = game.get(w);
      if (!g || info[w]) continue;
      info[w] = { kind: g.kind, cat: g.cat, budget: g.budget, effect: g.effect,
        attrs: Object.fromEntries(g.attrs), sc: sc(w) };
    }
  }
  return info;
}

function showFn(r) {
  return r.attrs ? (w) => row(w, r.game.get(w)) : (w) => w;
}

function extrasLines(r, out) {
  const show = showFn(r);
  for (const cat of ["cursed", "blocked"]) {
    if (!r[cat].length) continue;
    out.push(`\n--- ${cat} words ---`);
    for (const w of r[cat]) out.push(show(w));
  }
}

// ---------------------------------------------------------------- single

const SINGLE_GROUPING = {
  length: [(w) => w.length, (a, b) => b - a, (n) => `${n} letters`],
  kind: [null, (a, b) => {
    const ia = KIND_ORDER.includes(a) ? KIND_ORDER.indexOf(a) : KIND_ORDER.length;
    const ib = KIND_ORDER.includes(b) ? KIND_ORDER.indexOf(b) : KIND_ORDER.length;
    return ia - ib || cmp(a, b);
  }, (k) => k],
  first: [(w) => w[0], cmp, (c) => c],
};

// Arrange and group the words that pass fits, as single mode and lookup print them.
function listWords(words, p, fits) {
  const { game } = p;
  let hits = [];
  for (const w of words) if (isAlpha(w) && fits(w)) hits.push(w);
  hits.sort(cmp);
  const keys = {
    word: (w) => w, length: (w) => w.length, sc,
    budget: (w) => Number(game.get(w).budget),
  };
  hits = arrange(hits, p.order, keys, (w, f) => attrOf(game, w, f));

  let groups;
  if (p.group === "none") {
    groups = hits.length ? [{ key: null, heading: null, words: hits }] : [];
  } else {
    const [key, compareGroups, heading] = SINGLE_GROUPING[p.group];
    const k = key || ((w) => game.get(w).kind);
    groups = grouped(hits, k, compareGroups).map(([g, ws]) => ({ key: g, heading: heading(g), words: ws }));
  }
  const ex = extras(game, fits);
  return {
    hits: groups.flatMap((g) => g.words), count: hits.length, groups,
    cursed: ex.cursed, blocked: ex.blocked,
    info: infoFor(game, [hits, ex.cursed, ex.blocked]),
    attrs: p.attrs, group: p.group, order: p.order, game, kinds: p.kinds,
  };
}

// Single-word mode. Returns {
//   letters, hits (every word, in display order), count,
//   groups: [{ key, heading (e.g. "6 letters"; null when --group-by none), words }],
//   cursed, blocked (game words that fit, longest first), info (per word, see infoFor),
//   attrs, group, order, game, kinds (Set, or null for all),
//   ignored (required letters the pool lacks, a-z, e.g. "qz"), warning (sentence or null) }.
export function singleWords(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: false };
  const p = prepare(o);
  const { match, kindOk } = p;
  const { letters, pool, must, ignored, warning } = resolveInput(o);
  const maxLen = letters.length + o.blanks;

  function fits(w) {
    if (w.length < o.min || w.length > maxLen) return false;
    const c = counts(w);
    let short = 0;
    for (let i = 0; i < 26; i++) {
      if (c[i] < must[i]) return false;
      if (c[i] > pool[i]) {
        short += c[i] - pool[i];
        if (short > o.blanks) return false;
      }
    }
    return (!match || match(w)) && (!kindOk || kindOk(w));
  }

  return { letters, ignored, warning, ...listWords(words, p, fits) };
}

// Text identical to the CLI's stdout for single mode.
export function formatSingle(result) {
  return formatList(result, `${result.count} words from ${result.letters.length} letters.`);
}

function formatList(result, summary) {
  const out = [];
  const show = showFn(result);
  for (const g of result.groups) {
    out.push(g.heading === null ? "" : `\n--- ${g.heading} ---`);
    for (const w of g.words) out.push(show(w));
  }
  out.push(`\n${summary}`);
  extrasLines(result, out);
  return out.join("\n") + "\n";
}

// --lookup PATTERN: * any run of letters, ? one letter; blank lists every word.
export function cleanPattern(s) {
  return (s || "").toLowerCase().replace(/[^a-z*?]/g, "");
}

function patternRegex(pattern) {
  if (!pattern) return /^[a-z]*$/;
  return new RegExp("^" + [...pattern].map((c) => (c === "*" ? "[a-z]*" : c === "?" ? "[a-z]" : c)).join("") + "$");
}

// Look up words by pattern (opts.lookup), with the same filters, kinds and
// arranging as single mode; letters are not used. Returns singleWords' shape
// with pattern (cleaned) in place of letters, ignored and warning.
export function lookup(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: false, letters: "", lookup: opts.lookup ?? "" };
  const p = prepare(o);
  const { match, kindOk } = p;
  const pattern = cleanPattern(o.lookup);
  const rx = patternRegex(pattern);
  const fits = (w) => rx.test(w) && (!match || match(w)) && (!kindOk || kindOk(w));
  return { pattern, ...listWords(words, p, fits) };
}

// Text identical to the CLI's stdout for --lookup.
export function formatLookup(result) {
  const n = result.count;
  return formatList(result, `${n} word${n !== 1 ? "s" : ""} match ${result.pattern || "*"}.`);
}

// ---------------------------------------------------------------- multi

// Multi-word search setup. Returns an object whose combos(k, d) generator
// yields { words: [...], left: "..." } best ranked first, exactly as
// multi_mode's combos_of + expand do (--starts, --has and --where applied).
// It also carries the resolved options (group, order, attrs), game, and the
// cursed and blocked words that fit.
export function multiSearch(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: true };
  const p = prepare(o);
  const { game, match, kindOk } = p;
  const { letters, ignored, warning } = resolveInput(o);
  let poolSig = sig(letters);
  let total = letters.length;
  let prefix = [];
  let maxWords = o.maxWords;
  let done = null;

  const inc = cleanLetters(o.include);
  if (inc) {
    const incSig = sig(inc);
    if (poolSig % incSig) throw new UsageError("include-unbuildable", `"${inc}" can't be built from ${letters}.`);
    prefix = [inc];
    poolSig /= incSig;
    total -= inc.length;
    maxWords -= 1;
    if (total === 0) done = inc;
    else if (maxWords < 1) throw new UsageError("include-max-words", "--include uses up all of --max-words; raise --max-words.");
  }

  // Cursed and blocked words are checked against the pool left after
  // --include, as the CLI's extra_fits does.
  const ex = extras(game, (w) => o.min <= w.length && w.length <= letters.length
    && poolSig % sig(w) === 0n && (!match || match(w)) && (!kindOk || kindOk(w)));

  const groups = new Map();
  if (done === null) {
    for (const w of words) {
      // --kinds: every word of a combo must be a checked kind.
      if (isAlpha(w) && o.min <= w.length && w.length <= total && (!kindOk || kindOk(w))) {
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
      const pr = PRIMES[li];
      let n = 0;
      while (rem % pr === 0n) { rem /= pr; n++; }
      if (n) cs.push([li, pr, n]);
    }
    function* go(pos, d, prod, out) {
      if (d === 0) { yield [prod, out]; return; }
      if (pos === cs.length) return;
      const [li, pr, n] = cs[pos];
      for (let take = Math.min(n, d); take >= 0; take--) {
        yield* go(pos + 1, d - take, prod * pr ** BigInt(take),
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
        // --starts: each listed letter must begin at least one word.
        if (starts.length && !starts.every((c) => ws.some((w) => w[0] === c))) return;
        // --has / --where: at least one word must match.
        if (match && !ws.some(match)) return;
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

  return {
    letters, prefix, maxWords, near: o.near, top: o.top, blanks: o.blanks, done, combos,
    game, attrs: p.attrs, group: p.group, order: p.order, kinds: p.kinds, ignored, warning,
    cursed: ex.cursed, blocked: ex.blocked,
  };
}

export function lineOf(c) {
  return c.words.join(" ") + (c.left ? `   [left: ${c.left}]` : "");
}

function sectionHeading(n, d) {
  if (d === 0) return `\n=== All ${n} letters used ===`;
  return `\n=== ${n - d} of ${n} letters used (${d} left over) ===`;
}

function wordsLabel(n) {
  return `${n} word${n !== 1 ? "s" : ""}`;
}

const MULTI_GROUPING = {
  words: [(c) => c.words.length, (a, b) => a - b, wordsLabel],
  // Combos that leave nothing over get no heading of their own.
  left: [(c) => c.left, (a, b) => a.length - b.length || cmp(a, b),
    (l) => (l ? `left: ${l}` : null)],
};

// Top-N view, arranged and grouped the way the CLI prints it. Returns {
//   sections: [{ left: letters left over, count, groups: [{ key, heading
//     ("2 words", "left: p"; null when --group-by none, and for the
//     combos that leave nothing over when grouped by left),
//     words (word count; only when grouped by words),
//     combos: [{ words, left, rank, line }] }] }],
//   capped,
//   details: every shown word a-z (the --word details-- list), or the
//     --include word when it uses every letter,
//   cursed, blocked, info (per word, see infoFor),
//   suggestion: when nothing was found, the first higher near (up to NEAR_MAX)
//     that finds combos: { near, count, capped } (count is cut at top when
//     capped), else null }.
export function multiTop(search) {
  const { near, top, maxWords, game } = search;
  const sections = [];
  const shown = new Set();
  let capped = false;
  if (search.done !== null) {
    const details = game && game.has(search.done) ? [search.done] : [];
    return { sections, capped, details, cursed: search.cursed, blocked: search.blocked,
      info: infoFor(game, [details, search.cursed, search.blocked]), suggestion: null };
  }
  // The best `top` combos that leave d letters over, and whether top cut them off.
  function topItems(d) {
    const items = [];
    for (let k = 1; k <= maxWords; k++) {
      for (const c of search.combos(k, d)) {
        if (items.length >= top) break;
        items.push({ ...c, rank: items.length, line: lineOf(c) });
      }
      if (items.length >= top) return [items, true];
    }
    return [items, false];
  }
  const keys = {
    rank: (c) => c.rank, word: (c) => c.line,
    // A word not in the game's list (only possible via --include) counts 0;
    // the CLI raises KeyError instead.
    budget: (c) => c.words.reduce((s, w) => s + (game && game.has(w) ? Number(game.get(w).budget) : 0), 0),
    sc: (c) => c.words.reduce((s, w) => s + sc(w), 0),
    longest: (c) => Math.max(...c.words.map((w) => w.length)),
  };
  const comboValue = (c, field) => {
    const vals = [];
    for (const w of c.words) {
      const v = attrOf(game, w, field);
      if (v !== null) vals.push(v);
    }
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  for (let d = 0; d <= near; d++) {
    let [items, cut] = topItems(d);
    capped = capped || cut;
    items = arrange(items, search.order, keys, comboValue);
    let groups;
    if (search.group === "none") {
      groups = items.length ? [{ key: null, heading: null, combos: items }] : [];
    } else {
      const [key, compareGroups, heading] = MULTI_GROUPING[search.group];
      groups = grouped(items, key, compareGroups).map(([g, cs]) => {
        const grp = { key: g, heading: heading(g), combos: cs };
        if (search.group === "words") grp.words = g;
        return grp;
      });
    }
    for (const c of items) for (const w of c.words) shown.add(w);
    sections.push({ left: d, count: items.length, groups });
  }
  // Only game words have details. (The CLI raises KeyError here when an
  // --include word is not in the game's list; this skips it instead.)
  const details = [...shown].filter((w) => !game || game.has(w)).sort(cmp);
  let suggestion = null;
  if (sections.every((sec) => sec.count === 0)) {
    for (let d = near + 1; d <= NEAR_MAX; d++) {
      const [items, cut] = topItems(d);
      if (items.length) { suggestion = { near: d, count: items.length, capped: cut }; break; }
    }
  }
  return { sections, capped, details, cursed: search.cursed, blocked: search.blocked,
    info: infoFor(game, [details, search.cursed, search.blocked]), suggestion };
}

function blanksNote(search, opts) {
  return search.blanks || opts.blanks ? "Note: --blanks is ignored in multi mode.\n" : null;
}

// Text identical to the CLI's stdout for multi mode (without --out).
export function formatMulti(search, view, opts = {}) {
  const out = [];
  const note = blanksNote(search, opts);
  if (note) out.push(note);
  const r = { attrs: search.attrs, game: search.game, cursed: search.cursed, blocked: search.blocked };
  const show = showFn(r);
  if (search.done !== null) {
    out.push(search.done, "\n1 combination found.");
    if (search.attrs && view.details.length) out.push("\n--- word details ---", ...view.details.map(show));
    extrasLines(r, out);
    return out.join("\n") + "\n";
  }
  const n = search.letters.length;
  const sections = search.near > 0;
  let grand = 0;
  for (const sec of view.sections) {
    if (sections) out.push(sectionHeading(n, sec.left));
    for (const g of sec.groups) {
      if (g.heading === null) { if (!sections) out.push(""); }
      else out.push((sections ? "" : "\n") + `--- ${g.heading} ---`);
      for (const c of g.combos) out.push(lineOf(c));
    }
    if (sections && sec.count === 0) out.push("(none)");
    grand += sec.count;
  }
  if (grand === 0) {
    out.push("No combinations found. Try raising --max-words, lowering --min, or adding --near.");
    const sg = view.suggestion;
    if (sg) {
      const n = sg.capped ? `at least ${sg.count}` : String(sg.count);
      out.push(`Try --near ${sg.near}: it finds ${n} combination${sg.capped || sg.count !== 1 ? "s" : ""}.`);
    }
  } else if (view.capped) {
    const per = sections ? " per section" : "";
    out.push(`\nShowing top ${search.top}${per}. Use --top N to show more, or --out FILE to save them all.`);
  } else {
    out.push(`\n${grand} combination${grand !== 1 ? "s" : ""} found.`);
  }
  if (search.attrs && view.details.length) out.push("\n--- word details ---", ...view.details.map(show));
  extrasLines(r, out);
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

// The CLI's stdout after multiAll wrote `count` combos to the file `name`.
export function formatWrote(search, count, name, opts = {}) {
  const out = [];
  const note = blanksNote(search, opts);
  if (note) out.push(note);
  out.push(`Wrote ${count.toLocaleString("en-US")} combinations to ${name}`);
  extrasLines({ attrs: false, cursed: search.cursed, blocked: search.blocked }, out);
  return out.join("\n") + "\n";
}
