// Runs searches off the main thread. Loads the word list once per worker.

import {
  parseWords, parseGame, singleWords, multiSearch, multiTop, lookup, checkArrange, rerollJob, wordTree, parseOdds,
  attrNames, canonical, UsageError, MULTI_ORDERS, TYPE_ORDER,
} from "./engine.js";
import { checkFilter } from "./check.js";

let words = null;
let game = null; // Map word -> details, only from the local server
let names = new Set(); // attribute names in the game data
// The last search of each kind (single, multi, lookup), kept so Arrange can re-sort
// it without searching again. `last` is the one being worked on.
const byKind = {};
let last = null;

const LOCAL = ["localhost", "127.0.0.1"].includes(self.location.hostname);

async function fetchText(path) {
  const r = await fetch(new URL(path, import.meta.url));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// On a local server with a game folder, /local/game.txt has the game's words.
// Anything else (404, error, any other host) falls back to words.txt.
async function loadLocal() {
  if (!LOCAL) return null;
  try {
    const r = await fetch(new URL("../local/game.txt", import.meta.url));
    return r.status === 200 ? await r.text() : null;
  } catch {
    return null;
  }
}

const ready = (async () => {
  const text = await loadLocal();
  if (text !== null) {
    const parsed = parseGame(text);
    words = parsed.words;
    game = parsed.game;
    names = attrNames(game);
    const types = new Set();
    let held = 0; // cursed and blocked words, kept out of the results
    for (const info of game.values()) {
      types.add(info.type);
      if (info.cat !== "normal") held++;
    }
    postMessage({
      type: "ready", count: words.length, held, source: "game",
      attrs: [...names].sort(), types: TYPE_ORDER.filter((k) => types.has(k)),
    });
    return;
  }
  words = parseWords(await fetchText("../words.txt")).filter((w) => w);
  postMessage({ type: "ready", count: words.length, source: "enable", attrs: [], types: [] });
})().catch((e) => postMessage({ type: "load-failed", message: String(e.message || e) }));

// The search's combos(k, d), remembering what it has yielded, so a second
// multiTop over the same search re-reads the combos instead of finding them again.
function remember(search) {
  const cache = new Map();
  const combos = function* (k, d) {
    const key = `${k},${d}`;
    let c = cache.get(key);
    if (!c) {
      c = { items: [], gen: search.combos(k, d), done: false };
      cache.set(key, c);
    }
    let i = 0;
    for (;;) {
      if (i === c.items.length) {
        if (c.done) return;
        const n = c.gen.next();
        if (n.done) { c.done = true; return; }
        c.items.push(n.value);
      }
      yield c.items[i++];
    }
  };
  return { ...search, combos };
}

// A word list (single words or lookup) cut to its first `limit` words in display
// order, with details for those words only, so a blank lookup doesn't send every word.
function wordList(kind, r, limit) {
  let room = limit;
  const groups = [];
  for (const g of r.groups) {
    if (room <= 0) break;
    const ws = g.words.slice(0, room);
    room -= ws.length;
    groups.push({ key: g.key, heading: g.heading, words: ws, total: g.words.length });
  }
  const info = {};
  for (const list of [groups.flatMap((g) => g.words), r.cursed, r.blocked]) {
    for (const w of list) if (r.info[w]) info[w] = r.info[w];
  }
  return {
    type: "result", kind, count: r.count, shown: Math.min(r.count, limit),
    letters: r.letters, pattern: r.pattern, groups, cursed: r.cursed, blocked: r.blocked, info,
    warning: r.warning || null, ignored: r.ignored || "",
  };
}

function single(opts, limit) {
  const r = singleWords(last.words, opts);
  last.words = r.hits;
  return wordList("single", r, limit);
}

function look(opts, limit) {
  const r = lookup(last.words, opts);
  last.words = r.hits;
  return wordList("lookup", r, limit);
}

function multi(search) {
  const view = multiTop(search);
  return {
    type: "result", kind: "multi", letters: search.letters, near: search.near, done: search.done,
    sections: view.sections, capped: view.capped, suggestion: view.suggestion,
    cursed: view.cursed, blocked: view.blocked, info: view.info,
    warning: search.warning || null, ignored: search.ignored || "",
    // A Contains letter the pool lacks: the search was skipped, and this sentence says why.
    containsWarning: search.containsWarning || null, impossible: !!search.impossible,
  };
}

function search(kind, opts, limit) {
  if (kind === "single" || kind === "lookup") {
    last = byKind[kind] = { kind, opts, words, limit };
    return kind === "single" ? single(opts, limit) : look(opts, limit);
  }
  last = byKind[kind] = { kind, opts, search: remember(multiSearch(words, opts)) };
  return multi(last.search);
}

// Re-sort the last search with a new group and order. Single mode and lookup
// re-run over their own hits only; multi mode re-reads the remembered combos.
function rearrange({ group, order }) {
  const opts = { ...last.opts, group, order };
  if (last.kind !== "multi") {
    const r = last.kind === "single" ? single(opts, last.limit) : look(opts, last.limit);
    last.opts = opts;
    return r;
  }
  const chk = checkArrange({ ...opts, multi: true });
  // Old attribute names ("dmg buff aura") are aliases of the game's labels.
  const fields = chk.order.map(([f, desc]) => [canonical(f, names), desc]);
  for (const [field] of fields) {
    if (!MULTI_ORDERS.includes(field) && !names.has(field)) {
      throw new UsageError("order", `--order-by must use: ${MULTI_ORDERS.join(", ")}`);
    }
    if (field === "budget" && !game) {
      throw new UsageError("arrange-needs-game", "--group-by/--order-by budget needs the game's data (--game).");
    }
  }
  last.opts = opts;
  return multi({ ...last.search, group: chk.group, order: fields });
}

// More of the last word list, without searching again.
function more(limit) {
  last.limit = limit;
  return last.kind === "single" ? single(last.opts, limit) : look(last.opts, limit);
}

// ---------------------------------------------------------------- Keep or reroll

// The game's letter odds, read once from the local server (local/odds.json).
// Only on localhost: the public page never asks for local/. null = estimated odds.
let odds;
async function loadOdds() {
  if (odds !== undefined) return odds;
  odds = null;
  if (!LOCAL || !game) return odds;
  try {
    const r = await fetch(new URL("../local/odds.json", import.meta.url));
    if (r.status === 200) odds = parseOdds(await r.text());
  } catch {
    odds = null; // a missing or bad file falls back to estimated odds
  }
  return odds;
}

const cancelled = new Set(); // reroll ids the page stopped
const pause = () => new Promise((r) => setTimeout(r, 0));

// Runs the reroll search in short slices, posting progress after each, so the
// page can show it and Stop takes effect between slices.
async function rerollRun({ id, opts }) {
  const started = Date.now();
  const job = rerollJob(words, { ...opts, game, odds: await loadOdds() });
  while (!job.done) {
    const r = job.step(40);
    postMessage({ type: "progress", id, done: r.progress, of: 1, ms: Date.now() - started });
    await pause();
    if (cancelled.has(id)) {
      cancelled.delete(id);
      return { type: "stopped" };
    }
  }
  const have = job.result.best.reroll || !job.result.nowTotal ? null : already(opts);
  return { type: "result", kind: "reroll", ...job.result, have, ms: Date.now() - started };
}

// The best word the tiles left after another word can make: highest budget with
// game data, else longest. null when they make none.
function bestLeft({ letters, blanks, types }) {
  const r = singleWords(words, {
    letters, blanks, types, game, min: 2, group: "none",
    order: game ? "budget:desc,length:desc" : "length:desc,sc:desc",
  });
  const word = r.hits[0];
  return word ? { word, info: r.info[word] || null } : null;
}

// The words the Types checklist shows.
const wordsOf = (types) => (game && types && types.length ? words.filter((w) => types.includes(game.get(w).type)) : words);

// When keeping every letter is best, what the rack already makes that no reroll
// is expected to beat: { word, info, count }, or null. For Every letter, word is a combo.
function already(o) {
  if (o.goal === "every") {
    const view = multiTop(multiSearch(words, { letters: o.reroll, types: o.types, game, top: 1 }));
    const combo = view.sections.flatMap((s) => s.groups).flatMap((g) => g.combos)[0];
    return combo ? { word: combo.words.join(" "), info: null } : null;
  }
  const byLength = o.goal === "longest" || !game;
  const r = singleWords(words, {
    letters: o.reroll, blanks: 0, types: o.types, game, group: "none",
    has: o.has, where: o.where, filter: o.filter,
    order: !game ? "length:desc,sc:desc" : byLength ? "length:desc,budget:desc" : "budget:desc,length:desc",
  });
  const word = r.hits[0];
  return word ? { word, info: r.info[word] || null, count: r.count } : null;
}

onmessage = async ({ data }) => {
  await ready;
  if (!words) return;
  if (data.type === "check") {
    let r = null;
    try {
      r = checkFilter(data.text, wordsOf(data.types), game, names, data.multi);
    } catch (e) {
      if (!(e instanceof UsageError)) throw e; // the page shows filter errors itself
    }
    postMessage({ type: "check", key: data.key, result: r });
    return;
  }
  if (data.type === "prepare") { // Reroll was opened: build its word tree before the first search
    wordTree(words);
    return;
  }
  if (data.type === "remains") {
    postMessage({ type: "remains", key: data.key, best: bestLeft(data) });
    return;
  }
  const { id } = data;
  try {
    let r;
    if (data.type === "arrange" || data.type === "more") {
      last = byKind[data.kind] || null;
      if (!last || (data.type === "more" && last.kind === "multi")) {
        postMessage({ type: "no-result", id });
        return;
      }
      r = data.type === "arrange" ? rearrange(data) : more(data.limit);
    } else if (data.type === "cancel") {
      cancelled.add(data.target);
      return;
    } else if (data.type === "reroll") {
      r = await rerollRun(data);
    } else {
      r = search(data.kind, { ...data.opts, game }, data.limit || 500);
    }
    postMessage({ ...r, id });
  } catch (e) {
    if (e instanceof UsageError) postMessage({ type: "usage", id, code: e.code, message: e.message, pos: e.pos, reason: e.reason });
    else postMessage({ type: "failed", id, message: String(e.message || e) });
  }
};
