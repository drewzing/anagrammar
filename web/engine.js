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

// --group-by and --order-by fields. type and budget need the game's data.
export const SINGLE_GROUPS = ["length", "type", "first", "none"];
export const SINGLE_ORDERS = ["word", "length", "budget", "sc"];
export const MULTI_GROUPS = ["left", "words", "none"];
export const MULTI_ORDERS = ["rank", "word", "budget", "sc", "longest"];
const GAME_FIELDS = new Set(["type", "budget"]);
export const TYPE_ORDER = ["tower", "harvester", "mod"];
const TEXT_FIELDS = new Set(["type", "cat"]);
// The values type and cat take: any other value is an error, not an empty list.
export const TEXT_VALUES = { type: ["tower", "harvester", "mod"], cat: ["normal", "cursed", "blocked"] };
// ["a", "b", "c"] -> "a, b or c".
const orList = (items) => (items.length === 1 ? items[0] : items.slice(0, -1).join(", ") + " or " + items[items.length - 1]);
// Fields that sort A to Z (or best first) by default; every number sorts high first.
const LOW_FIRST = new Set(["word", "rank"]);
// The highest --near the left-over suggestion tries.
export const NEAR_MAX = 3;

// Names used before v1.2, still accepted (babble.py's ALIASES and TYPE_ALIASES).
export const ALIASES = {
  "firerate buff aura": "attack speed aura",
  "dmg buff aura": "damage aura",
  "armor buff aura": "armor aura",
  "armor shred": "shred",
  "multi harvest": "multi-harvest",
};
export const TYPE_ALIASES = { action: "mod", quality: "mod" };

// An attribute's name as the game labels it; old names are aliases.
export function canonical(name, names) {
  if (names.size && !names.has(name)) {
    const alt = Object.prototype.hasOwnProperty.call(ALIASES, name) ? ALIASES[name] : null;
    if (alt !== null && names.has(alt)) return alt;
  }
  return name;
}

// Parse a word list (one word per line) the way load_words does. Lines that start with # are comments.
export function parseWords(text) {
  const set = new Set();
  for (const line of text.split("\n")) if (!line.startsWith("#")) set.add(line.trim().toLowerCase());
  return [...set];
}

// Parse the merged game list (babble.to_text): one word per line,
// word, type, category, budget, effect, name=value;... tab-separated.
// Returns { words: normal-category words, game: Map(word -> info) } where
// info is { type, cat, budget (text, as in the file), effect, attrs: Map(name -> number) }.
export function parseGame(text) {
  const game = new Map();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line) continue;
    const [word, type = "", cat = "", budget = "0", effect = "", attrText = ""] = line.split("\t");
    const attrs = new Map();
    for (const part of attrText.split(";")) {
      if (!part) continue;
      const eq = part.lastIndexOf("=");
      attrs.set(part.slice(0, eq), Number(part.slice(eq + 1)));
    }
    game.set(word, { type, cat, budget, effect, attrs });
  }
  const words = [];
  for (const [w, info] of game) if (info.cat === "normal") words.push(w);
  return { words, game };
}

// Letters the pool lacks, as words: [text, how many]. ignored: Int32Array(26) of extra counts.
function missingText(ignored, pool) {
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
  return [text, total];
}

// The sentence for required letters the pool lacks (the CLI prints it to stderr).
// ignored: Int32Array(26) of extra counts.
export function reqWarning(ignored, pool) {
  const [text, total] = missingText(ignored, pool);
  return total === 1
    ? `Must contain letters: ${text} isn't in your letters, so it's being ignored.`
    : `Must contain letters: ${text} aren't in your letters, so they're being ignored.`;
}

// The sentence for Contains letters the pool lacks: no combo can match.
// missing: Int32Array(26) of extra counts.
export function containsWarning(missing, pool) {
  const [text, total] = missingText(missing, pool);
  return `Contains letters: ${text} ${total === 1 ? "isn't" : "aren't"} in your letters, so nothing can match.`;
}

// Starts with text as a list: "pre, un" is ["pre", "un"]. Commas or spaces separate.
export function prefixList(s) {
  return (s || "").split(/[, \t\r\n]/).map(cleanLetters).filter(Boolean);
}

const startsWithAny = (w, prefixes) => !prefixes.length || prefixes.some((p) => w.startsWith(p));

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
  types: "", lookup: null, filter: "", prefix: "", contains: "", containsMode: "word",
  reroll: null, keep: "", pinned: null, toss: "", tossed: null, rerolls: 1, goal: "longest", trials: 200, seed: 1, odds: null,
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
  if (o.reroll !== null && o.reroll !== undefined) {
    if (cleanLetters(o.letters)) throw new UsageError("reroll-letters", "Give LETTERS or --reroll POOL, not both.");
    if (o.lookup !== null && o.lookup !== undefined) throw new UsageError("reroll-lookup", "--reroll can't be used with --lookup.");
    if (o.multi) throw new UsageError("reroll-multi", "--reroll can't be used with --multi.");
  } else if (o.lookup !== null && o.lookup !== undefined) {
    if (cleanLetters(o.letters)) throw new UsageError("lookup-letters", "Give LETTERS or --lookup PATTERN, not both.");
    if (o.multi) throw new UsageError("lookup-multi", "--lookup can't be used with --multi.");
  }
  if (prefixList(o.prefix).length && o.multi) throw new UsageError("prefix-multi", "--prefix can't be used with --multi; use --starts.");
  if (cleanLetters(o.contains) && !o.multi) throw new UsageError("contains-single", "--contains only works with --multi.");
  if (!["word", "run", "combo"].includes(o.containsMode ?? "word")) {
    throw new UsageError("contains-mode", "--contains-mode: use word, run or combo.");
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

// Every attribute name any game word has. Collected once per game: don't change the Set.
const nameSets = new WeakMap(); // game -> names
export function attrNames(game) {
  let names = game && nameSets.get(game);
  if (names) return names;
  names = new Set();
  if (game) {
    for (const info of game.values()) for (const n of info.attrs.keys()) names.add(n);
    nameSets.set(game, names);
  }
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
      if (name === "type" && Object.prototype.hasOwnProperty.call(TYPE_ALIASES, want)) want = TYPE_ALIASES[want];
      if (!TEXT_VALUES[name].includes(want)) {
        throw new UsageError("where-value", `--where: unknown ${name} ${want}: use ${orList(TEXT_VALUES[name])}.`);
      }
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

// --type "tower,mod" (or an array) -> Set of types; null when every type is wanted.
export function parseTypes(types) {
  const parts = Array.isArray(types) ? types : String(types || "").trim().toLowerCase().split(/[,\s]+/);
  const out = new Set();
  for (let k of parts) {
    k = String(k).toLowerCase();
    if (!k) continue;
    if (Object.prototype.hasOwnProperty.call(TYPE_ALIASES, k)) k = TYPE_ALIASES[k];
    if (!TYPE_ORDER.includes(k)) throw new UsageError("types-unknown", `--type: use tower, harvester or mod, not ${k}`);
    out.add(k);
  }
  return out.size ? out : null;
}


// ---------------------------------------------------------------- --filter
//
// An SQL-style expression, parsed by hand. anagrammar.py has a twin written to
// the same grammar, so errors match word for word:
//
//   expr    := and (OR and)*
//   and     := not (AND not)*
//   not     := NOT not | primary
//   primary := "(" expr ")" | ALL "(" expr ")" | COMBO "(" expr ")"
//            | HAS name | field compare
//   compare := op value | LIKE value | CONTAINS value | IN "(" value ("," value)* ")"
//
// Keywords are case-insensitive. A field or value is a bare word or a quoted
// string ('...' or "..."); numbers may have a sign and a decimal point.
// Multi: a combo is kept when any word matches; ALL(e) needs every word,
// COMBO(e) tests the combo's own fields.

const FILTER_KEYWORDS = new Set(["and", "or", "not", "like", "in", "contains", "has", "all", "combo"]);

// A --filter problem. pos is the 1-based character position, reason the
// message without the "--filter: position N: " lead and the final period.
export class FilterError extends UsageError {
  constructor(pos, reason) {
    super("filter", `--filter: position ${pos}: ${reason}.`);
    this.pos = pos;
    this.reason = reason;
  }
}

const isDigit = (c) => c >= "0" && c <= "9" && c.length === 1;
const isNameStart = (c) => c.length === 1 && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_");

// Tokens as { type, text, pos (1-based), value }. Types: ( ) , op num str name kw end.
export function filterTokens(text) {
  const toks = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const nxt = i + 1 < n ? text[i + 1] : "";
    if (" \t\r\n".includes(c)) {
      i++;
    } else if ("(),".includes(c)) {
      toks.push({ type: c, text: c, pos: i + 1, value: c });
      i++;
    } else if ("<>!=".includes(c)) {
      const two = text.slice(i, i + 2);
      if (two === "<=" || two === ">=" || two === "!=") {
        toks.push({ type: "op", text: two, pos: i + 1, value: two });
        i += 2;
      } else if (c === "!") {
        throw new FilterError(i + 1, 'unexpected "!" (use != or NOT)');
      } else {
        toks.push({ type: "op", text: c, pos: i + 1, value: c });
        i++;
      }
    } else if (c === "'" || c === '"') {
      const j = text.indexOf(c, i + 1);
      if (j < 0) throw new FilterError(i + 1, "this quote is never closed");
      toks.push({ type: "str", text: text.slice(i, j + 1), pos: i + 1, value: text.slice(i + 1, j).toLowerCase() });
      i = j + 1;
    } else if (isDigit(c) || (c === "." && isDigit(nxt))
      || (c === "-" && (isDigit(nxt) || (nxt === "." && isDigit(text.slice(i + 2, i + 3)))))) {
      let j = i + 1;
      while (j < n && isDigit(text[j])) j++;
      if (j < n && text[j] === ".") {
        j++;
        while (j < n && isDigit(text[j])) j++;
      }
      toks.push({ type: "num", text: text.slice(i, j), pos: i + 1, value: Number(text.slice(i, j)) });
      i = j;
    } else if (isNameStart(c)) {
      let j = i + 1;
      while (j < n && (isNameStart(text[j]) || isDigit(text[j]) || text[j] === "-")) j++;
      const word = text.slice(i, j);
      const low = word.toLowerCase();
      toks.push({ type: FILTER_KEYWORDS.has(low) ? "kw" : "name", text: word, pos: i + 1, value: low });
      i = j;
    } else {
      throw new FilterError(i + 1, `unexpected "${c}"`);
    }
  }
  toks.push({ type: "end", text: "", pos: n + 1, value: null });
  return toks;
}

function describe(t) {
  if (t.type === "end") return "the end";
  return t.type === "str" ? t.text : `"${t.text}"`;
}

// * matches any run, ? one character, anything else itself.
export function globMatch(pattern, text) {
  let pi = 0, ti = 0, star = -1, mark = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === "?" || pattern[pi] === text[ti])) { pi++; ti++; }
    else if (pi < pattern.length && pattern[pi] === "*") { star = pi; mark = ti; pi++; }
    else if (star >= 0) { pi = star + 1; mark++; ti = mark; }
    else return false;
  }
  while (pi < pattern.length && pattern[pi] === "*") pi++;
  return pi === pattern.length;
}

// Does text hold every character of letters, counting repeats, in any order?
export function containsAll(text, letters) {
  for (let i = 0; i < letters.length; i++) {
    // The nth of a letter in letters needs an nth one in text.
    let at = -1;
    for (let j = 0; j <= i; j++) {
      if (letters[j] !== letters[i]) continue;
      at = text.indexOf(letters[i], at + 1);
      if (at === -1) return false;
    }
  }
  return true;
}

// Sorted by UTF-16 code unit, like Python's sorted() for the ASCII text used here.
const sortedLetters = (s) => [...s].sort(cmp).join("");

const COMPARE = {
  "=": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b,
  "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b,
};

// Compiles an expression to test(w, ws, left) -> boolean. w is the word being
// tested (null inside COMBO), ws the combo's words, left its letters left over.
class FilterParser {
  constructor(text, game, names, multi) {
    this.toks = filterTokens(text);
    this.i = 0;
    this.game = game;
    this.names = names;
    this.multi = multi;
    this.inside = null;
    this.wordOnly = true; // no ALL or COMBO: the test looks at w alone
  }

  peek() { return this.toks[this.i]; }
  take() { return this.toks[this.i++]; }
  isKw(word) { const t = this.peek(); return t.type === "kw" && t.value === word; }

  expect(type) {
    const t = this.peek();
    if (t.type !== type) throw new FilterError(t.pos, `expected "${type}", found ${describe(t)}`);
    return this.take();
  }

  parse() {
    const e = this.parseOr();
    const t = this.peek();
    if (t.type !== "end") throw new FilterError(t.pos, `expected AND, OR or the end, found ${describe(t)}`);
    return e;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.isKw("or")) {
      this.take();
      const a = left, b = this.parseAnd();
      left = (w, ws, lo) => a(w, ws, lo) || b(w, ws, lo);
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.isKw("and")) {
      this.take();
      const a = left, b = this.parseNot();
      left = (w, ws, lo) => a(w, ws, lo) && b(w, ws, lo);
    }
    return left;
  }

  parseNot() {
    if (this.isKw("not")) {
      this.take();
      const e = this.parseNot();
      return (w, ws, lo) => !e(w, ws, lo);
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    const t = this.peek();
    if (t.type === "(") {
      this.take();
      const e = this.parseOr();
      this.expect(")");
      return e;
    }
    if (t.type === "kw" && (t.value === "all" || t.value === "combo")) {
      const word = t.value.toUpperCase();
      if (!this.multi) throw new FilterError(t.pos, `${word}(...) needs --multi`);
      if (this.inside) throw new FilterError(t.pos, `${word}(...) can't go inside ALL(...) or COMBO(...)`);
      this.take();
      this.expect("(");
      this.wordOnly = false;
      this.inside = t.value;
      const e = this.parseOr();
      this.inside = null;
      this.expect(")");
      if (t.value === "all") return (w, ws, lo) => ws.every((x) => e(x, ws, lo));
      return (w, ws, lo) => e(null, ws, lo);
    }
    if (t.type === "kw" && t.value === "has") return this.parseHas();
    if (t.type === "name" || t.type === "str") return this.parseCompare();
    throw new FilterError(t.pos, `expected a field name, found ${describe(t)}`);
  }

  parseHas() {
    const t = this.take();
    if (this.inside === "combo") throw new FilterError(t.pos, "HAS can't be used inside COMBO(...)");
    if (!this.game) throw new FilterError(t.pos, "HAS needs the game's data (--game)");
    const n = this.peek();
    if (n.type !== "name" && n.type !== "str") {
      throw new FilterError(n.pos, `expected an attribute name after HAS, found ${describe(n)}`);
    }
    this.take();
    const name = canonical(n.value, this.names);
    if (!this.names.has(name)) throw new FilterError(n.pos, `no word has an attribute called ${n.value}`);
    const game = this.game;
    return (w) => { const g = game.get(w); return g !== undefined && g.attrs.has(name); };
  }

  // [type, getter(w, ws, left)] for a field token. Types: num, text, set.
  field(t) {
    const name = t.value, pos = t.pos, game = this.game;
    const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
    if (this.inside === "combo") {
      if (name === "budget" && !game) throw new FilterError(pos, "budget needs the game's data (--game)");
      const sum = (ws, f) => ws.reduce((s, x) => s + f(x), 0);
      const fields = {
        words: ["num", (w, ws) => ws.length],
        left: ["set", (w, ws, lo) => sortedLetters(lo)],
        budget: ["num", (w, ws) => sum(ws, (x) => (game.has(x) ? Number(game.get(x).budget) : 0))],
        scrabble: ["num", (w, ws) => sum(ws, sc)],
        sc: ["num", (w, ws) => sum(ws, sc)],
        letters: ["set", (w, ws) => sortedLetters(ws.join(""))],
      };
      if (own(fields, name)) return fields[name];
      throw new FilterError(pos, `unknown COMBO field ${name}: use words, left, budget, scrabble or letters`);
    }
    const fields = {
      word: ["text", (w) => w],
      length: ["num", (w) => w.length],
      scrabble: ["num", (w) => sc(w)],
      sc: ["num", (w) => sc(w)],
      letters: ["set", (w) => sortedLetters(w)],
    };
    if (own(fields, name)) return fields[name];
    if (name === "type" || name === "cat" || name === "budget") {
      if (!game) throw new FilterError(pos, `${name} needs the game's data (--game)`);
      return [name === "budget" ? "num" : "text", (w) => wordValue(game, w, name)];
    }
    const attr = canonical(name, this.names);
    if (this.names.has(attr)) return ["num", (w) => wordValue(game, w, attr)];
    if (game) {
      throw new FilterError(pos, `unknown field ${name}: use word, length, scrabble, `
        + "letters, type, cat, budget or an attribute name");
    }
    throw new FilterError(pos, `unknown field ${name}: use word, length, scrabble or letters`);
  }

  // One value for a field of type typ; after names what came before it.
  // exact: the value is compared whole (=, !=, IN), so type and cat must name
  // a value they can take.
  value(typ, fname, after, exact = false) {
    const t = this.peek();
    if (t.type !== "num" && t.type !== "str" && t.type !== "name") {
      throw new FilterError(t.pos, `expected a value${after}, found ${describe(t)}`);
    }
    this.take();
    if (typ === "num") {
      if (t.type !== "num") throw new FilterError(t.pos, `${fname} needs a number, found ${describe(t)}`);
      return t.value;
    }
    if (t.type === "num") throw new FilterError(t.pos, `${fname} needs text, found ${describe(t)}`);
    let v = t.value;
    if (fname === "type" && Object.prototype.hasOwnProperty.call(TYPE_ALIASES, v)) v = TYPE_ALIASES[v];
    if (exact && typ === "text" && (fname === "type" || fname === "cat") && !TEXT_VALUES[fname].includes(v)) {
      throw new FilterError(t.pos, `unknown ${fname} ${v}: use ${orList(TEXT_VALUES[fname])}`);
    }
    return typ === "set" ? sortedLetters(v) : v;
  }

  parseCompare() {
    const ft = this.take();
    const fname = ft.value;
    let [typ, get] = this.field(ft);
    const op = this.peek();
    let want, test;
    if (op.type === "op") {
      this.take();
      if (typ !== "num" && op.value !== "=" && op.value !== "!=") {
        throw new FilterError(op.pos, `${fname} is text: use =, !=, LIKE, IN or CONTAINS`);
      }
      want = this.value(typ, fname, ` after ${op.text}`, true);
      test = COMPARE[op.value];
    } else if (op.type === "kw" && (op.value === "like" || op.value === "contains")) {
      this.take();
      const word = op.value.toUpperCase();
      if (typ === "num") throw new FilterError(op.pos, `${word} needs a text field, and ${fname} is a number`);
      want = this.value("text", fname, ` after ${word}`);
      test = op.value === "like" ? (a, b) => globMatch(b, a) : containsAll;
      // The order of the letters doesn't matter here, so they needn't be sorted.
      if (op.value === "contains" && fname === "letters") get = this.inside === "combo" ? (w, ws) => ws.join("") : (w) => w;
    } else if (op.type === "kw" && op.value === "in") {
      this.take();
      this.expect("(");
      const wants = [this.value(typ, fname, " in the IN list", true)];
      while (this.peek().type === ",") {
        this.take();
        wants.push(this.value(typ, fname, " in the IN list", true));
      }
      this.expect(")");
      want = wants;
      test = (a, b) => b.includes(a);
    } else {
      throw new FilterError(op.pos, `expected an operator after ${fname} (=, !=, <, <=, >, >=, `
        + `LIKE, IN or CONTAINS), found ${describe(op)}`);
    }
    return (w, ws, lo) => {
      const v = get(w, ws, lo);
      return v !== null && v !== undefined && test(v, want);
    };
  }
}

// --filter EXPR -> test(w, ws, left), or null for a blank expression.
// test.wordOnly is true when the expression has no ALL or COMBO.
// Throws FilterError (a UsageError with code "filter" and pos).
export function compileFilter(text, game, names, multi) {
  if (!text || !String(text).trim()) return null;
  const parser = new FilterParser(String(text), game, names || attrNames(game), Boolean(multi));
  const test = parser.parse();
  test.wordOnly = parser.wordOnly;
  return test;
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
  const filt = compileFilter(o.filter, game, names, o.multi);
  const needs = [group, ...order.map(([f]) => f)].filter((f) => GAME_FIELDS.has(f)).sort();
  if (needs.length && !game) {
    throw new UsageError("arrange-needs-game", `--group-by/--order-by ${needs[0]} needs the game's data (--game).`);
  }
  if (o.attrs && !game) throw new UsageError("attrs-needs-game", "--attrs needs the game's data (--game).");
  const typesGiven = Array.isArray(o.types) ? o.types.length > 0 : Boolean(o.types);
  if (typesGiven && !game) throw new UsageError("types-needs-game", "--type needs the game's data (--game).");
  const types = parseTypes(o.types);
  const typeOk = types ? (w) => { const g = game.get(w); return g !== undefined && types.has(g.type); } : null;
  if (o.multi && o.out && (arranged || o.attrs)) {
    throw new UsageError("out-arranged", "--out saves every combo in rank order; it can't be used with "
      + "--group-by, --order-by or --attrs.");
  }
  return { game, group, order, match, filt, types, typeOk, attrs: Boolean(o.attrs) };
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

// One fixed-width details line: word, type, budget, Scrabble score, effect.
export function row(word, info) {
  return `${pad(word, 15)} ${pad(info.type, 9)} ${lpad(info.budget, 7)} ${lpad(sc(word), 3)}  ${info.effect}`;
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
// { word: { type, cat, budget (text), effect, attrs: { name: number }, sc } }.
function infoFor(game, wordLists) {
  const info = Object.create(null); // so "constructor" is only ever a word
  if (!game) return info;
  for (const ws of wordLists) {
    for (const w of ws) {
      const g = game.get(w);
      if (!g || info[w]) continue;
      info[w] = { type: g.type, cat: g.cat, budget: g.budget, effect: g.effect,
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
  type: [null, (a, b) => {
    const ia = TYPE_ORDER.includes(a) ? TYPE_ORDER.indexOf(a) : TYPE_ORDER.length;
    const ib = TYPE_ORDER.includes(b) ? TYPE_ORDER.indexOf(b) : TYPE_ORDER.length;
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
    const k = key || ((w) => game.get(w).type);
    groups = grouped(hits, k, compareGroups).map(([g, ws]) => ({ key: g, heading: heading(g), words: ws }));
  }
  const ex = extras(game, fits);
  return {
    hits: groups.flatMap((g) => g.words), count: hits.length, groups,
    cursed: ex.cursed, blocked: ex.blocked,
    infoOf: (lists) => infoFor(game, lists),
    attrs: p.attrs, group: p.group, order: p.order, game, types: p.types,
  };
}

// Single-word mode. Returns {
//   letters, hits (every word, in display order), count,
//   groups: [{ key, heading (e.g. "6 letters"; null when --group-by none), words }],
//   cursed, blocked (game words that fit, longest first), infoOf(word lists) (their details, see infoFor),
//   attrs, group, order, game, types (Set, or null for all),
//   ignored (required letters the pool lacks, a-z, e.g. "qz"), warning (sentence or null) }.
export function singleWords(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: false };
  const p = prepare(o);
  const { match, typeOk, filt } = p;
  const { letters, pool, must, ignored, warning } = resolveInput(o);
  const maxLen = letters.length + o.blanks;
  const prefixes = prefixList(o.prefix);
  const c = new Int32Array(26); // one word's letters, reused for each word

  function fits(w) {
    if (w.length < o.min || w.length > maxLen) return false;
    if (!startsWithAny(w, prefixes)) return false;
    c.fill(0);
    for (let i = 0; i < w.length; i++) c[w.charCodeAt(i) - A]++;
    let short = 0;
    for (let i = 0; i < 26; i++) {
      if (c[i] < must[i]) return false;
      if (c[i] > pool[i]) {
        short += c[i] - pool[i];
        if (short > o.blanks) return false;
      }
    }
    return (!match || match(w)) && (!typeOk || typeOk(w)) && (!filt || filt(w, [w], ""));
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

// Look up words by pattern (opts.lookup), with the same filters, types and
// arranging as single mode; letters are not used. Returns singleWords' shape
// with pattern (cleaned) in place of letters, ignored and warning.
export function lookup(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: false, letters: "", lookup: opts.lookup ?? "" };
  const p = prepare(o);
  const { match, typeOk, filt } = p;
  const pattern = cleanPattern(o.lookup);
  const rx = patternRegex(pattern);
  const prefixes = prefixList(o.prefix);
  const fits = (w) => rx.test(w) && startsWithAny(w, prefixes) && (!match || match(w))
    && (!typeOk || typeOk(w)) && (!filt || filt(w, [w], ""));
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
  const { game, match, typeOk, filt } = p;
  const { letters, ignored, warning } = resolveInput(o);
  let poolSig = sig(letters);
  const contains = cleanLetters(o.contains);
  const mode = o.containsMode || "word";
  // A Contains letter the pool lacks can never be used: the search is skipped,
  // and containsWarning says which letter is missing.
  const have = counts(letters), need = counts(contains);
  const containsMissing = new Int32Array(26);
  let lacking = false;
  for (let i = 0; i < 26; i++) {
    containsMissing[i] = Math.max(need[i] - have[i], 0);
    if (containsMissing[i]) lacking = true;
  }
  if (lacking) {
    return {
      letters, prefix: [], maxWords: o.maxWords, near: o.near, top: o.top, blanks: o.blanks, done: null,
      combos: function* () {}, impossible: true,
      game, attrs: p.attrs, group: p.group, order: p.order, types: p.types, ignored, warning,
      cursed: [], blocked: [], containsMissing, containsWarning: containsWarning(containsMissing, have),
    };
  }

  // --contains and --filter for one combo (its words and letters left over).
  function comboOk(ws, left) {
    if (contains) {
      if (mode === "word" && !ws.some((w) => containsAll(w, contains))) return false;
      if (mode === "run" && !ws.some((w) => w.includes(contains))) return false;
      if (mode === "combo" && !containsAll(ws.join(""), contains)) return false;
    }
    // --filter: kept when any word matches (ALL and COMBO look at the whole combo).
    return !filt || ws.some((w) => filt(w, ws, left));
  }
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
  // --include, as the CLI's extra_fits does, each as a one-word combo.
  const ex = extras(game, (w) => o.min <= w.length && w.length <= letters.length
    && poolSig % sig(w) === 0n && (!match || match(w)) && (!typeOk || typeOk(w))
    && comboOk([w], ""));

  const groups = new Map();
  if (done === null) {
    for (const w of words) {
      // --type: every word of a combo must be a checked type.
      if (isAlpha(w) && o.min <= w.length && w.length <= total && (!typeOk || typeOk(w))) {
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

    if (impossible || total - d < minLen * k) return;
    if (k === 1) { yield* lastWord(poolSig, 0, []); return; }
    yield* rec(poolSig, total, sigs.map((_, i) => i), k, []);
  }

  const starts = cleanLetters(o.starts).split("").filter(Boolean);

  // Each test here needs at least one word of a combo to pass it. When no
  // word that fits the pool passes one, nothing can match, so skip the search.
  const tests = starts.map((c) => (w) => w[0] === c);
  if (match) tests.push(match);
  if (contains && mode === "word") tests.push((w) => containsAll(w, contains));
  if (contains && mode === "run") tests.push((w) => w.includes(contains));
  if (filt && filt.wordOnly) tests.push((w) => filt(w, [w], ""));
  const cands = [...prefix];
  for (const ws of groups.values()) cands.push(...ws);
  const impossible = tests.some((t) => !cands.some(t));

  function* expand(combo, out) {
    const lists = combo.map((i) => groups.get(sigs[i]));
    const pick = new Array(lists.length);
    // from: where to start in this depth's group. When a combo uses a group twice
    // (groups next to each other), its words are taken in list order, so
    // "act cat" isn't listed again as "cat act".
    function* prod(depth, from) {
      if (depth === lists.length) {
        const ws = [...prefix, ...pick];
        // --starts: each listed letter must begin at least one word.
        if (starts.length && !starts.every((c) => ws.some((w) => w[0] === c))) return;
        // --has / --where: at least one word must match.
        if (match && !ws.some(match)) return;
        if (!comboOk(ws, out)) return;
        yield { words: ws, left: out };
        return;
      }
      for (let q = from; q < lists[depth].length; q++) {
        pick[depth] = lists[depth][q];
        yield* prod(depth + 1, combo[depth + 1] === combo[depth] ? q : 0);
      }
    }
    yield* prod(0, 0);
  }

  function* combos(k, d) {
    for (const [combo, out] of combosOf(k, d)) yield* expand(combo, out);
  }

  return {
    letters, prefix, maxWords, near: o.near, top: o.top, blanks: o.blanks, done, combos, impossible,
    game, attrs: p.attrs, group: p.group, order: p.order, types: p.types, ignored, warning,
    cursed: ex.cursed, blocked: ex.blocked, containsMissing, containsWarning: null,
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
  if (search.containsWarning) {
    out.push(search.containsWarning);
    return out.join("\n") + "\n";
  }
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
  if (search.containsWarning) {
    // The CLI writes no file then.
    out.push(search.containsWarning);
    return out.join("\n") + "\n";
  }
  out.push(`Wrote ${count.toLocaleString("en-US")} combinations to ${name}`);
  extrasLines({ attrs: false, cursed: search.cursed, blocked: search.blocked }, out);
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------- keep or reroll
//
// A reroll replaces every rack tile except the kept ones, drawing the new
// tiles one at a time; the rack keeps its size. Draws use Scrabble tile
// counts (98 tiles, no blanks) unless opts.odds is given: an odds file read
// from local/ (never committed), parsed by parseOdds, which can hold the
// game's own weights and vowel rule. Mirrors anagrammar.py's reroll_mode.

export const GOALS = {
  longest: "longest word", every: "uses every letter",
  budget: "highest budget word", filter: "attribute target",
};
const CHANCE_GOALS = new Set(["every", "filter"]);
// Scrabble tile counts a-z, without the two blanks: 98 tiles.
export const TILE_COUNTS = [9, 2, 2, 4, 12, 2, 3, 2, 9, 1, 1, 4, 2, 6, 8, 2, 1, 6, 4, 6, 4, 2, 2, 1, 2, 1];
export const ESTIMATED = "Estimated odds (Scrabble tile counts)";
export const GAME_ODDS = "Game odds";
const RULE_KEYS = ["empty_share", "target", "base", "slope", "min", "max"];
export const DEFAULT_TRIALS = 200;
const SETS_SHOWN = 10;
export const MAX_REROLLS = 8;
// Rerolls 2 to N draw from a second stream, seeded with seed ^ LATER_SEED, so
// every trial's first reroll is the same whatever the number of rerolls.
const LATER_SEED = 0x9E3779B9;
const TWO32 = 4294967296;

// The mulberry32 PRNG: returns a function giving the next uint32. anagrammar.py
// has the same generator, so a seed gives the same draws.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1) >>> 0;
    t = (((t + (Math.imul(t ^ (t >>> 7), t | 61) >>> 0)) >>> 0) ^ t) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// An odds file's text or parsed JSON -> { weights: 26 ints, vowels: 26 bools,
// rule: { empty_share, target, base, slope, min, max } or null }.
// Throws UsageError("odds") when malformed.
export function parseOdds(input) {
  const bad = (msg) => new UsageError("odds", `Couldn't read the odds file: ${msg}`);
  let data = input;
  if (typeof input === "string") {
    try { data = JSON.parse(input); } catch (e) { throw bad(e.message); }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw bad("expected a JSON object");
  const given = data.weights || {};
  const weights = [];
  for (let i = 0; i < 26; i++) {
    const ch = String.fromCharCode(A + i);
    const w = Object.prototype.hasOwnProperty.call(given, ch) ? given[ch] : TILE_COUNTS[i];
    if (!Number.isInteger(w) || w < 0) throw bad(`weight for ${ch} must be a whole number`);
    weights.push(w);
  }
  let rule = data.vowel_rule ?? null;
  const vowelSet = new Set(cleanLetters((rule && rule.vowels) ?? "aeiou"));
  if (rule !== null) {
    const out = {};
    for (const k of RULE_KEYS) {
      if (typeof rule[k] !== "number") throw bad(`vowel_rule.${k} must be a number`);
      out[k] = rule[k];
    }
    rule = out;
    for (const pool of [true, false]) {
      if (!weights.some((w, i) => w && vowelSet.has(String.fromCharCode(A + i)) === pool)) {
        throw bad("the vowel rule needs vowels and consonants with weight");
      }
    }
  }
  if (!weights.some((w) => w)) throw bad("weights are all 0");
  // cost: { name: [ore for reroll 1, 2, ...] }, one list per schedule, or
  // { name: { label: "shown name", ore: [...] } } to show a label instead.
  let cost = data.cost ?? null;
  if (cost !== null) {
    if (typeof cost !== "object" || Array.isArray(cost) || !Object.keys(cost).length) {
      throw bad("cost must map names to lists of ore amounts");
    }
    cost = Object.entries(cost).map(([name, steps]) => {
      let label = name;
      if (steps !== null && typeof steps === "object" && !Array.isArray(steps)) {
        if (Object.prototype.hasOwnProperty.call(steps, "label")) label = steps.label;
        if (typeof label !== "string" || !label.trim()) throw bad(`cost.${name}.label must be text`);
        steps = steps.ore;
      }
      if (!Array.isArray(steps) || steps.length < MAX_REROLLS
        || steps.some((x) => !Number.isInteger(x) || x < 0)) {
        throw bad(`cost.${name} must list ${MAX_REROLLS} or more whole ore amounts`);
      }
      return { name, label, steps };
    });
  }
  const vowels = weights.map((_, i) => vowelSet.has(String.fromCharCode(A + i)));
  return { weights, vowels, rule, cost };
}

// draw(rng, heldVowels, heldTiles) -> letter index 0-25. Without odds: one
// pick weighted by tile count. With a vowel rule: the chance of a vowel comes
// from the vowel share of the tiles held (kept and already drawn), clamped;
// then a weighted pick within vowels or consonants.
function makeDrawer(odds) {
  const weights = odds ? odds.weights : TILE_COUNTS;
  const table = (idx) => {
    const cum = [], at = [];
    let tot = 0;
    for (const i of idx) { tot += weights[i]; cum.push(tot); at.push(i); }
    return { cum, at, tot };
  };
  const pick = (rng, t) => {
    const x = Math.floor(rng() * t.tot / TWO32);
    for (let j = 0; j < t.cum.length; j++) if (x < t.cum[j]) return t.at[j];
    return t.at[t.at.length - 1];
  };
  const all = [...Array(26).keys()];
  const every = table(all);
  const rule = odds && odds.rule;
  if (!rule) return (rng) => pick(rng, every);
  const vow = table(all.filter((i) => odds.vowels[i]));
  const con = table(all.filter((i) => !odds.vowels[i]));
  return (rng, hv, hn) => {
    const r = hn ? hv / hn : rule.empty_share;
    const p = Math.min(Math.max(rule.base + rule.slope * (rule.target - r), rule.min), rule.max);
    return pick(rng, rng() / TWO32 < p ? vow : con);
  };
}

// Every word by its letters, rarest letter first, as a tree in depth-first order:
// node k's first child is k + 1 (when kids[k]), its next sibling next[k]. Built once
// per word list; fillTree then marks which words count, so a new goal or filter
// doesn't rebuild it. Rare letters first means a pool without q skips every q word.
const trees = new WeakMap(); // word list -> tree
export function wordTree(words) {
  let t = trees.get(words);
  if (t) return t;
  const freq = new Array(26).fill(0);
  const alpha = words.map(isAlpha);
  words.forEach((w, i) => { if (alpha[i]) for (const ch of new Set(w)) freq[ch.charCodeAt(0) - A]++; });
  const order = [...freq.keys()].sort((a, b) => freq[a] - freq[b] || a - b);
  const rank = [];
  order.forEach((c, r) => { rank[c] = r; });
  const keys = words.map((w, i) => (alpha[i]
    ? String.fromCharCode(...Array.from(w, (ch) => A + rank[ch.charCodeAt(0) - A]).sort((a, b) => a - b)) : ""));
  const sorted = [...keys.keys()].filter((i) => keys[i]).sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0));
  const shared = (a, b) => { let c = 0; while (c < a.length && c < b.length && a[c] === b[c]) c++; return c; };
  let size = 1, last = "";
  for (const i of sorted) { size += keys[i].length - shared(last, keys[i]); last = keys[i]; }
  t = {
    order, size, letter: new Uint8Array(size), next: new Int32Array(size).fill(-1), parent: new Int32Array(size),
    depth: new Uint16Array(size), kids: new Uint8Array(size), at: new Int32Array(words.length).fill(-1), // word -> node
  };
  const path = [0]; // the last word's node at each depth
  let node = 1;
  last = "";
  for (const i of sorted) {
    const key = keys[i], c = shared(last, key);
    for (let d = c; d < key.length; d++) {
      t.letter[node] = key.charCodeAt(d) - A;
      t.parent[node] = path[d];
      t.depth[node] = d + 1;
      t.kids[path[d]] = 1;
      if (d === c && d < last.length) t.next[path[d + 1]] = node;
      path[d + 1] = node++;
    }
    t.at[i] = path[key.length];
    last = key;
  }
  trees.set(words, t);
  return t;
}

// Each node's own best value and the best in its subtree, so searches can prune.
// valueOf(word) is 0 for a word that doesn't count.
function fillTree(t, words, valueOf) {
  const own = new Float64Array(t.size);
  words.forEach((w, i) => {
    const k = t.at[i];
    if (k < 0) return;
    const v = valueOf(w);
    if (v > own[k]) own[k] = v;
  });
  const sub = Float64Array.from(own);
  for (let k = t.size - 1; k > 0; k--) if (sub[k] > sub[t.parent[k]]) sub[t.parent[k]] = sub[k];
  return { ...t, own, sub };
}

// score(cnt, n) -> the goal's value for a rack (cnt: 26 counts, n tiles).
function makeScorer(t, goal, minLen, maxWords) {
  const { order, letter, next, depth, kids, own, sub } = t;
  const cnt = new Int32Array(26); // by rarity, like the tree
  const from = new Int32Array(27); // tiles of each letter or a commoner one
  const byLength = goal === "longest";

  // The best value among the words the tiles below node k can finish.
  function best(k, b) {
    for (let q = k + 1; q !== -1; q = next[q]) {
      const c = letter[q];
      if (sub[q] <= b || !cnt[c] || (byLength && depth[k] + from[c] <= b)) continue;
      cnt[c]--;
      if (own[q] > b) b = own[q];
      if (kids[q]) b = best(q, b);
      cnt[c]++;
    }
    return b;
  }

  // Every letter: can n tiles be used up by at most `left` words? Some word must
  // use the rarest tile, and in the tree such a word starts with it.
  const root = new Int32Array(26).fill(-1);
  if (kids[0]) for (let q = 1; q !== -1; q = next[q]) root[letter[q]] = q;
  function split(n, left) {
    let c = 0;
    while (!cnt[c]) c++;
    if (left === 1) return whole(c);
    const k = root[c];
    if (k === -1) return false;
    cnt[c]--;
    const h = walk(k, n - 1, left);
    cnt[c]++;
    return h;
  }
  // Do all the tiles, the rarest being c, make one word?
  function whole(c) {
    let k = 0;
    for (; c < 26; c++) {
      for (let m = cnt[c]; m > 0; m--) {
        if (!kids[k]) return false;
        let q = k + 1;
        while (q !== -1 && letter[q] !== c) q = next[q];
        if (q === -1 || !sub[q]) return false;
        k = q;
      }
    }
    return own[k] > 0;
  }
  function walk(k, n, left) {
    if (own[k] > 0 && (n === 0 || (n >= minLen && split(n, left - 1)))) return true;
    if (n === 0 || !kids[k]) return false;
    for (let q = k + 1; q !== -1; q = next[q]) {
      const c = letter[q];
      if (!cnt[c] || !sub[q]) continue;
      cnt[c]--;
      const h = walk(q, n - 1, left);
      cnt[c]++;
      if (h) return true;
    }
    return false;
  }

  const load = (counts) => { for (let r = 0; r < 26; r++) cnt[r] = counts[order[r]]; };
  if (goal === "every") return (counts, n) => { load(counts); return maxWords > 0 && n >= minLen && split(n, maxWords) ? 1 : 0; };
  return (counts) => {
    if (!kids[0]) return 0;
    load(counts);
    for (let r = 25; r >= 0; r--) from[r] = from[r + 1] + cnt[r];
    return best(0, 0);
  };
}

// x rounded half up to `places` decimals, the same in anagrammar.py.
export function fmtFixed(x, places) {
  const scale = 10 ** places;
  const n = Math.floor(Math.abs(x) * scale + 0.5);
  const sign = x < 0 && n ? "-" : "";
  return `${sign}${Math.floor(n / scale)}.${String(n % scale).padStart(places, "0")}`;
}

// A total over trials as the goal's figure: chance goals in percent (1 place).
function rerollText(goal, total, trials, signed = false) {
  let s = CHANCE_GOALS.has(goal) ? fmtFixed(total * 100 / trials, 1) : fmtFixed(total / trials, 2);
  if (signed && !s.startsWith("-") && /[1-9]/.test(s)) s = "+" + s;
  return s;
}

const keyOf = (cnt) => {
  let s = "";
  for (let i = 0; i < 26; i++) if (cnt[i]) s += String.fromCharCode(A + i).repeat(cnt[i]);
  return s;
};
const lettersOf = (key) => counts(key);
const minus = (a, b) => { let s = ""; for (let i = 0; i < 26; i++) if (a[i] > b[i]) s += String.fromCharCode(A + i).repeat(a[i] - b[i]); return s; };

let trieCache = null;

// The search as a generator: yields progress numbers (0 to 1) as it goes and
// returns the result. See rerollJob for the result's shape.
function* rerollSteps(words, opts) {
  const o = { ...DEFAULTS, ...opts, multi: false, letters: opts.letters ?? "", reroll: opts.reroll ?? "" };
  const p = prepare(o);
  const { game, match, typeOk, filt } = p;
  const rack = cleanLetters(o.reroll);
  if (!rack) throw new UsageError("reroll-empty", "--reroll: give the letter pool, e.g. --reroll aeiqrtx");
  const trials = o.trials;
  if (!(trials >= 1)) throw new UsageError("trials", "--trials must be 1 or more.");
  const rerolls = o.rerolls;
  if (!(Number.isInteger(rerolls) && rerolls >= 1 && rerolls <= MAX_REROLLS)) {
    throw new UsageError("rerolls", `--rerolls: use 1 to ${MAX_REROLLS}.`);
  }
  const full = counts(rack);
  // opts.pinned: rack positions the user pinned; otherwise opts.keep letters.
  const pinnedAt = Array.isArray(o.pinned) ? new Set(o.pinned.filter((i) => i >= 0 && i < rack.length)) : null;
  const pins = pinnedAt ? [...pinnedAt].sort((a, b) => a - b).map((i) => rack[i]).join("") : cleanLetters(o.keep);
  const pinned = counts(pins);
  for (let i = 0; i < 26; i++) {
    if (pinned[i] > full[i]) throw new UsageError("keep", `--keep: ${pins} isn't part of the letter pool ${rack}.`);
  }
  // opts.tossed: rack positions the user marked to reroll; otherwise opts.toss letters.
  const tossedAt = Array.isArray(o.tossed) ? new Set(o.tossed.filter((i) => i >= 0 && i < rack.length)) : null;
  if (pinnedAt && tossedAt) {
    for (const i of tossedAt) {
      if (pinnedAt.has(i)) throw new UsageError("toss-pinned", `--keep and --toss: tile ${i + 1} (${rack[i]}) is in both.`);
    }
  }
  const tosses = tossedAt ? [...tossedAt].sort((a, b) => a - b).map((i) => rack[i]).join("") : cleanLetters(o.toss);
  const tossed = counts(tosses);
  for (let i = 0; i < 26; i++) {
    if (tossed[i] > full[i]) throw new UsageError("toss", `--toss: ${tosses} isn't part of the letter pool ${rack}.`);
  }
  for (let i = 0; i < 26; i++) {
    if (pinned[i] + tossed[i] > full[i]) {
      const ch = String.fromCharCode(A + i);
      throw new UsageError("keep-toss", `--keep and --toss: the letter pool ${rack} has ${full[i]} ${ch}, not ${pinned[i] + tossed[i]}.`);
    }
  }
  const avail = full.map((m, i) => m - tossed[i]); // the most of each letter a keep set may hold
  const goal = o.goal || "longest";
  if (!Object.prototype.hasOwnProperty.call(GOALS, goal)) {
    throw new UsageError("goal", "--goal: use longest, every, budget or filter.");
  }
  if ((goal === "budget" || goal === "filter") && !game) {
    throw new UsageError("goal-needs-game", `--goal ${goal} needs the game's data (--game).`);
  }
  const prefixes = prefixList(o.prefix);
  if (goal === "filter" && !match && !typeOk && !filt && !prefixes.length) {
    throw new UsageError("goal-filter", "--goal filter needs --has, --where, --type, --filter or --prefix.");
  }
  const odds = o.odds ? (o.odds.weights ? o.odds : parseOdds(o.odds)) : null;
  const seed = o.seed;
  const n = rack.length;

  // The trie depends on the word list, --min, --type, the goal and, but for
  // every, the filter and prefixes.
  const filtered = goal === "filter" || (goal !== "every" && Boolean(match || filt || prefixes.length));
  const tkey = JSON.stringify([o.min, filtered ? [o.has, o.where, o.filter, prefixes] : null, o.types, goal]);
  let trie;
  if (trieCache && trieCache.words === words && trieCache.game === game && trieCache.key === tkey) {
    trie = trieCache.trie;
  } else {
    // --type has already ruled words out, so with no --has, --where, --filter or
    // --prefix every word left matches.
    const ok = (w) => w.length >= o.min && (!typeOk || typeOk(w))
      && (!filtered || (startsWithAny(w, prefixes) && (!match || match(w)) && (!filt || filt(w, [w], ""))));
    const worth = goal === "longest" ? (w) => w.length
      : goal === "budget" ? (w) => (game.has(w) ? Number(game.get(w).budget) : 0) : () => 1;
    trie = fillTree(wordTree(words), words, (w) => (ok(w) ? worth(w) : 0));
    trieCache = { words, game, key: tkey, trie };
  }
  const score = makeScorer(trie, goal, o.min, o.maxWords);
  const draw = makeDrawer(odds);
  const vowels = odds && odds.rule ? odds.vowels : new Array(26).fill(false);

  const memo = new Map();
  const value = (cnt) => {
    const key = keyOf(cnt);
    let v = memo.get(key);
    if (v === undefined) { v = score(cnt, n); memo.set(key, v); }
    return v;
  };
  const sets = new Map(); // keep key -> [total, order evaluated, totals for 1..rerolls]
  let free = 0;
  for (let i = 0; i < 26; i++) free += avail[i] - pinned[i];
  const estimate = (1 + (free * (free + 1)) / 2 + n) * trials;
  let work = 0;

  function* evaluate(keep) {
    const key = keyOf(keep);
    if (sets.has(key)) return sets.get(key)[0];
    const firstRng = mulberry32(seed); // every trial's first reroll
    const laterRng = mulberry32(seed ^ LATER_SEED); // rerolls 2 to N
    let kv = 0, kn = 0;
    for (let i = 0; i < 26; i++) { kn += keep[i]; if (vowels[i]) kv += keep[i]; }
    const chance = CHANCE_GOALS.has(goal);
    const hits = new Array(rerolls).fill(0); // chance goals: trials with a hit within r + 1
    const samples = []; // longest and budget: every rack's value
    const firsts = []; // and the first reroll's racks alone
    const cnt = new Int32Array(26);
    for (let t = 0; t < trials; t++) {
      let first = -1;
      for (let r = 0; r < rerolls; r++) {
        const rng = r ? laterRng : firstRng;
        cnt.set(keep);
        let hv = kv, hn = kn;
        for (let d = kn; d < n; d++) {
          const c = draw(rng, hv, hn);
          cnt[c]++;
          hn++;
          if (vowels[c]) hv++;
        }
        if (!chance) {
          samples.push(value(cnt));
          if (r === 0) firsts.push(samples[samples.length - 1]);
        } else if (first < 0 && value(cnt)) first = r;
      }
      if (first >= 0) for (let r = first; r < rerolls; r++) hits[r]++;
      work++;
      if ((t & 15) === 15) yield Math.min(work / estimate, 0.99);
    }
    let totals;
    if (chance) {
      totals = hits;
    } else {
      // Expected value with r rerolls left: E[max(rack, value with r - 1 left)].
      // One reroll averages the first reroll's racks only, so it holds
      // whatever the number of rerolls; later ones average every rack drawn.
      totals = [];
      let prev = null;
      for (let r = 0; r < rerolls; r++) {
        let acc = 0;
        for (const v of prev === null ? firsts : samples) acc += prev === null ? v : Math.max(v, prev);
        const total = prev !== null ? acc / rerolls : acc;
        totals.push(total);
        prev = total / trials;
      }
    }
    const total = totals[rerolls - 1];
    sets.set(key, [total, sets.size, totals]);
    return total;
  }
  const better = (a, b) => {
    const ta = sets.get(a), tb = sets.get(b);
    if (ta[0] !== tb[0]) return ta[0] > tb[0];
    if (a.length !== b.length) return a.length > b.length;
    return ta[1] < tb[1];
  };
  const without = (cnt, i) => { const c = Int32Array.from(cnt); c[i]--; return c; };
  const withOne = (cnt, i) => { const c = Int32Array.from(cnt); c[i]++; return c; };
  const canDrop = (cnt) => cnt.some((m, i) => m > pinned[i]);

  yield* evaluate(Int32Array.from(full)); // keeping everything: the rack's value now
  let cur = Int32Array.from(avail);
  yield* evaluate(cur);
  let best = keyOf(cur);
  while (canDrop(cur)) {
    let step = null;
    for (let i = 0; i < 26; i++) {
      if (cur[i] > pinned[i]) {
        const k = without(cur, i);
        const t = yield* evaluate(k);
        if (step === null || t > step[0]) step = [t, k];
      }
    }
    cur = step[1];
    const key = keyOf(cur);
    if (better(key, best)) best = key;
  }
  // Single-letter swaps from the best set while one strictly helps.
  for (let it = 0; it < n; it++) {
    const c0 = lettersOf(best);
    let top = best;
    for (let i = 0; i < 26; i++) {
      if (!full[i]) continue;
      const moves = [];
      if (c0[i] > pinned[i]) moves.push(without(c0, i));
      if (c0[i] < avail[i]) moves.push(withOne(c0, i));
      for (const k of moves) {
        yield* evaluate(k);
        const key = keyOf(k);
        if (sets.get(key)[0] > sets.get(top)[0]) top = key;
      }
    }
    if (top === best) break;
    best = top;
  }

  // Per tile, in rack order. score: what keeping that tile adds to the goal,
  // given the rest of the best set. Pinned tiles are kept first; pins take a
  // letter's first tiles, tosses the next ones.
  const keep = lettersOf(best);
  const bestTotal = sets.get(best)[0];
  const keptAt = new Array(n).fill(false), pinAt = new Array(n).fill(false), tossAt = new Array(n).fill(false);
  const used = new Int32Array(26), pinUsed = new Int32Array(26), tossUsed = new Int32Array(26);
  if (pinnedAt) {
    for (const i of pinnedAt) { const c = rack.charCodeAt(i) - A; pinAt[i] = true; keptAt[i] = true; used[c]++; }
  } else {
    for (let i = 0; i < n; i++) {
      const c = rack.charCodeAt(i) - A;
      if (tossedAt && tossedAt.has(i)) continue;
      if (pinUsed[c] < pinned[c]) { pinUsed[c]++; pinAt[i] = true; keptAt[i] = true; used[c]++; }
    }
  }
  if (tossedAt) {
    for (const i of tossedAt) tossAt[i] = true;
  } else {
    for (let i = 0; i < n; i++) {
      const c = rack.charCodeAt(i) - A;
      if (!pinAt[i] && tossUsed[c] < tossed[c]) { tossUsed[c]++; tossAt[i] = true; }
    }
  }
  for (let i = 0; i < n; i++) {
    const c = rack.charCodeAt(i) - A;
    if (!keptAt[i] && !tossAt[i] && used[c] < keep[c]) { keptAt[i] = true; used[c]++; }
  }
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const c = rack.charCodeAt(i) - A;
    const diff = keptAt[i]
      ? bestTotal - (yield* evaluate(without(keep, c)))
      : (yield* evaluate(withOne(keep, c))) - bestTotal;
    tiles.push({ letter: rack[i], keep: keptAt[i], pinned: pinAt[i], tossed: tossAt[i], score: diff / trials,
      text: rerollText(goal, diff, trials, true) });
  }

  const nowTotal = sets.get(keyOf(full))[0];
  const asSet = (key) => {
    const [total, , totals] = sets.get(key);
    return { keep: key, reroll: minus(full, lettersOf(key)), total, value: total / trials,
      text: rerollText(goal, total, trials), best: key === best, now: key === keyOf(full),
      byReroll: totals.map((t) => ({ total: t, value: t / trials, text: rerollText(goal, t, trials) })) };
  };
  // Sets tried only to score a pinned or tossed tile (and keeping everything,
  // when a tile is tossed) are left out of the list.
  const holdsPins = (key) => {
    const c = lettersOf(key);
    return pinned.every((m, i) => c[i] >= m) && avail.every((m, i) => c[i] <= m);
  };
  const ranked = [...sets.keys()].filter(holdsPins).sort((a, b) => {
    const ta = sets.get(a), tb = sets.get(b);
    return (tb[0] - ta[0]) || (b.length - a.length) || (ta[1] - tb[1]);
  });
  return {
    rack, pins, tosses, goal, goalLabel: GOALS[goal], trials, seed, min: o.min, maxWords: o.maxWords,
    odds: odds ? "game" : "estimated", oddsLabel: odds ? GAME_ODDS : ESTIMATED,
    chance: CHANCE_GOALS.has(goal),
    unit: { longest: " letters", budget: "", every: "%", filter: "%" }[goal],
    rerolls,
    cost: odds && odds.cost
      ? odds.cost.map(({ name, label, steps }) => ({ name, label, total: steps.slice(0, rerolls).reduce((a, b) => a + b, 0) }))
      : null,
    tiles, best: asSet(best), now: asSet(keyOf(full)), nowTotal,
    sets: ranked.map(asSet),
  };
}

// The keep-or-reroll search, run in slices so a worker can stop it.
// Option errors throw UsageError here, before any work. Then call
// job.step(ms) until it returns { done: true }; each call works for about
// ms milliseconds and returns { done, progress (0 to 1) }. job.result holds
// the result once done (its shape is in reroll's comment).
export function rerollJob(words, opts) {
  const gen = rerollSteps(words, opts);
  const job = { result: null, done: false, progress: 0 };
  // Run up to the first yield now, so option errors surface at once.
  let r = gen.next();
  const settle = () => {
    if (r.done) { job.done = true; job.result = r.value; job.progress = 1; } else job.progress = r.value;
  };
  settle();
  job.step = (ms = 50) => {
    const stop = Date.now() + ms;
    while (!job.done) {
      r = gen.next();
      settle();
      if (Date.now() >= stop) break;
    }
    return { done: job.done, progress: job.progress };
  };
  return job;
}

// Run the whole search at once. Returns {
//   rack, pins (pinned letters), tosses (letters always rerolled), goal, goalLabel, trials, seed, min, maxWords,
//   odds ("estimated" or "game"), oddsLabel ("Estimated odds (Scrabble tile counts)" or "Game odds"),
//   chance (true for every and filter: values are fractions, texts percents), unit,
//   tiles: [{ letter, keep, pinned, tossed, score, text }] in rack order (score: what
//     keeping that tile adds to the expected value; text: signed, formatted),
//   best, now: { keep, reroll, total, value, text, best, now } (now = keep everything),
//   sets: every keep set tried that holds the pins and none of the tosses,
//     best first, same shape }.
export function reroll(words, opts) {
  const job = rerollJob(words, opts);
  while (!job.done) job.step(1e9);
  return job.result;
}

// Text identical to the CLI's stdout for --reroll.
export function formatReroll(r) {
  const out = [];
  let pinNote = r.pins ? `, always keeping ${[...r.pins].join(", ")}` : "";
  if (r.tosses) pinNote += `, always rerolling ${[...r.tosses].join(", ")}`;
  out.push(`Letter pool: ${r.rack} (${r.rack.length} tiles${pinNote}).`);
  const rule = r.goal === "every"
    ? `at most ${r.maxWords} words of at least ${r.min} letters`
    : `words of at least ${r.min} letters`;
  out.push(`Goal: ${r.goalLabel} (${rule}).`);
  const N = r.rerolls;
  out.push(`${r.oddsLabel}. ${r.trials} trials per keep set${N > 1 ? `, up to ${N} rerolls` : ""}, seed ${r.seed}.`);
  out.push("\n--- letters ---");
  for (const t of r.tiles) {
    out.push(`${t.letter}  ${pad(t.keep ? "keep" : "reroll", 6)}  ${lpad(t.text, 7)}${t.pinned ? "  pinned" : t.tossed ? "  tossed" : ""}`);
  }
  out.push("");
  out.push(`Keep ${[...r.best.keep].join(", ") || "nothing"}; reroll ${[...r.best.reroll].join(", ") || "nothing"}.`);
  const lead = {
    longest: "Expected longest word", budget: "Expected highest budget",
    every: "Chance of using every letter", filter: "Chance of a matching word",
  }[r.goal];
  const after = N === 1 ? "after this reroll" : `within ${N} rerolls`;
  out.push(`${lead}: ${r.best.text}${r.unit} ${after}, ${r.now.text}${r.unit} now.`);
  if (N > 1) {
    const each = r.unit === "%" ? "%" : "";
    out.push(`After 1 to ${N} rerolls: ${r.best.byReroll.map((b) => b.text + each).join(" / ")}${each ? "" : r.unit}.`);
    if (!r.chance) out.push("Rerolling stops once the letter pool beats what more rerolls are expected to give.");
    out.push("These figures are a floor: they keep the same tiles every time, and "
      + "choosing again after each reroll can only do better.");
    if (r.cost) out.push(`Ore cost of ${N} rerolls: ${r.cost.map((c) => `${c.total} (${c.label})`).join(", ")}.`);
  }
  const shown = r.sets.slice(0, SETS_SHOWN);
  out.push(`\n--- keep sets tried (${shown.length} best of ${r.sets.length}) ---`);
  const width = Math.max(r.rack.length, 6);
  if (N === 1) {
    out.push(`${pad("keep", width)}  ${pad("reroll", width)}  expected`);
    for (const s of shown) out.push(`${pad(s.keep || "-", width)}  ${pad(s.reroll || "-", width)}  ${lpad(s.text, 8)}`);
  } else {
    let heads = "";
    for (let k = 1; k <= N; k++) heads += `  ${lpad(`${k} reroll${k > 1 ? "s" : ""}`, 9)}`;
    out.push(`${pad("keep", width)}  ${pad("reroll", width)}${heads}`);
    for (const s of shown) {
      out.push(`${pad(s.keep || "-", width)}  ${pad(s.reroll || "-", width)}${s.byReroll.map((b) => `  ${lpad(b.text, 9)}`).join("")}`);
    }
  }
  return out.join("\n") + "\n";
}
