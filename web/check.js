// What an Advanced filter does, for the note under its box: how it reads, how many
// words each part matches, and parts that can never match or change nothing.
// Page only: the CLI has no such note, so this stays out of engine.js.

import { compileFilter, filterTokens, canonical } from "./engine.js";

// The filter as a tree of { op, kids, text, from, to }. op: and, or, not, all,
// or leaf (one condition, or a whole COMBO). The text must already compile.
export function filterTree(text) {
  const toks = filterTokens(text);
  let i = 0;
  const is = (word) => toks[i].type === "kw" && toks[i].value === word;
  const end = () => toks[i - 1].pos - 1 + toks[i - 1].text.length;
  const node = (op, from, kids = []) => ({ op, kids, from, to: end(), text: text.slice(from, end()) });
  const chain = (word, next) => {
    const from = toks[i].pos - 1;
    const kids = [next()];
    while (is(word)) { i++; kids.push(next()); }
    return kids.length > 1 ? node(word, from, kids) : kids[0];
  };
  const or = () => chain("or", and);
  const and = () => chain("and", not);
  function not() {
    if (!is("not")) return primary();
    const from = toks[i++].pos - 1;
    return node("not", from, [not()]);
  }
  function primary() {
    const from = toks[i].pos - 1;
    if (toks[i].type === "(") {
      i++;
      const e = or();
      i++;
      return { ...e, from, to: end(), text: text.slice(from, end()) };
    }
    if (is("all")) {
      i += 2;
      const e = or();
      i++;
      return node("all", from, [e]);
    }
    if (is("combo")) {
      i++;
      let depth = 0;
      do {
        if (toks[i].type === "(") depth++;
        if (toks[i].type === ")") depth--;
        i++;
      } while (depth);
      return { ...node("leaf", from), combo: true };
    }
    if (is("has")) {
      i += 2;
      return { ...node("leaf", from), has: toks[i - 1].value };
    }
    i++; // field
    if (is("in")) while (toks[i].type !== ")") i++;
    else i++;
    i++;
    return node("leaf", from);
  }
  return or();
}

// { total, count, outline: [{ depth, text, count }], notes: [text] }. count is null
// when ALL or COMBO makes the filter depend on whole combos, not single words.
export function checkFilter(text, words, game, names, multi) {
  const tree = filterTree(text);
  const n = words.length;
  const notes = [];
  let combos = false;

  // bits: which words a part matches; null when it depends on the combo.
  (function mark(e) {
    for (const k of e.kids) mark(k);
    if (e.op === "all") combos = true;
    if (e.combo) { combos = true; e.bits = null; return; }
    if (e.op === "all") { e.bits = null; return; }
    if (e.op === "leaf") {
      const test = compileFilter(e.text, game, names, multi);
      e.bits = new Uint8Array(n);
      for (let w = 0; w < n; w++) if (test(words[w], [words[w]], "")) e.bits[w] = 1;
      return;
    }
    e.bits = e.kids.every((k) => k.bits) ? combine(e, e.kids.map((k) => k.bits)) : null;
  })(tree);

  function combine(e, kids) {
    const out = Uint8Array.from(kids[0]);
    if (e.op === "not") for (let w = 0; w < n; w++) out[w] ^= 1;
    for (const b of kids.slice(1)) {
      if (e.op === "and") for (let w = 0; w < n; w++) out[w] &= b[w];
      else for (let w = 0; w < n; w++) out[w] |= b[w];
    }
    return out;
  }
  const count = (e) => {
    if (!e.bits) return null;
    let s = 0;
    for (let w = 0; w < n; w++) s += e.bits[w];
    return s;
  };

  const outline = [];
  (function read(e, depth) {
    const label = { and: "All of", or: "Any of", not: "Not", all: "Every word in the combo" }[e.op];
    outline.push({ depth, text: label || e.text, group: Boolean(label), count: count(e) });
    for (const k of e.kids) read(k, depth + 1);
  })(tree, 0);

  // HAS on something a whole type always has, such as a tower's armor.
  const told = new Set();
  (function has(e) {
    for (const k of e.kids) has(k);
    if (!e.has) return;
    const name = canonical(e.has, names);
    if (told.has(name)) return;
    told.add(name);
    const byType = new Map();
    for (const w of words) {
      const g = game.get(w);
      if (!byType.has(g.type)) byType.set(g.type, { all: true, size: 0, seen: new Map() });
      const t = byType.get(g.type);
      t.size++;
      if (!g.attrs.has(name)) t.all = false;
      else t.seen.set(g.attrs.get(name), (t.seen.get(g.attrs.get(name)) || 0) + 1);
    }
    const full = [...byType].filter(([, t]) => t.all);
    if (!full.length) return;
    // The value more than half of them share is the type's normal one.
    const usual = full.map(([, t]) => [...t.seen].find(([, c]) => c > t.size / 2)?.[0]);
    const field = /^[a-z]+$/.test(name) ? name : `'${name}'`;
    const one = full.length === 1 && usual[0] !== undefined;
    notes.push(`Every ${full.map(([k]) => k).join(" and ")} has ${name}${one ? ` (normally ${usual[0]})` : ""}, so ${e.text} matches them all.${
      one ? ` For the ones that differ, use ${field} != ${usual[0]}.` : ""}`);
  })(tree);

  // The smallest parts that nothing matches.
  (function never(e) {
    const inside = e.kids.map(never).some(Boolean);
    const none = e.bits && count(e) === 0;
    if (none && !inside) notes.push(`No word matches ${e.text}.`);
    return none || inside;
  })(tree);
  const everything = Boolean(tree.bits) && count(tree) === n;
  if (everything) notes.push("Every word matches this filter, so it changes nothing.");

  const same = (a, b) => a.every((x, w) => x === b[w]);
  // Parts whose removal leaves the same words. Nothing inside one is looked at.
  // rebuild: the whole tree's result when this node's is replaced.
  if (!everything) (function spare(e, rebuild, whole) {
    if (e.op === "all") { spare(e.kids[0], (b) => b, e.kids[0].bits); return; }
    for (const [i, k] of e.kids.entries()) {
      if (!e.bits) { spare(k, (b) => b, k.bits); continue; }
      const up = (b) => rebuild(combine(e, e.kids.map((x, j) => (j === i ? b : x.bits))));
      const c = count(k);
      if (c === 0) continue;
      if (e.op === "and" && c === n) notes.push(`Every word matches ${k.text}, so it changes nothing.`);
      else if (e.op !== "not" && whole.some((x) => x) && same(up(new Uint8Array(n).fill(e.op === "and" ? 1 : 0)), whole)) {
        notes.push(`${k.text} changes nothing: without it, the same words match.`);
      } else spare(k, up, whole);
    }
  })(tree, (b) => b, tree.bits);

  return { total: n, count: combos ? null : count(tree), outline, notes };
}
