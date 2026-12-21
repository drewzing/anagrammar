// Runs searches off the main thread. Loads the word list once per worker.

import {
  parseWords, parseGame, singleWords, multiSearch, multiTop, lookup, checkArrange,
  attrNames, canonical, UsageError, MULTI_ORDERS, KIND_ORDER,
} from "./engine.js";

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
    const kinds = new Set();
    let held = 0; // cursed and blocked words, kept out of the results
    for (const info of game.values()) {
      kinds.add(info.kind);
      if (info.cat !== "normal") held++;
    }
    postMessage({
      type: "ready", count: words.length, held, source: "game",
      attrs: [...names].sort(), kinds: KIND_ORDER.filter((k) => kinds.has(k)),
    });
    return;
  }
  words = parseWords(await fetchText("../words.txt")).filter((w) => w);
  postMessage({ type: "ready", count: words.length, source: "enable", attrs: [], kinds: [] });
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

// ---------------------------------------------------------------- Keep or reroll (stub)

// NOT WIRED YET: the reroll engine (plan stage 3) isn't built. This stub returns
// the result shape the page draws, with placeholder numbers, so the tab can be
// built and tested. The page labels every result from it as a placeholder.
// Scrabble tile counts (the stub's stand-in for letter odds).
const TILES = { a: 9, b: 2, c: 2, d: 4, e: 12, f: 2, g: 3, h: 2, i: 9, j: 1, k: 1, l: 4, m: 2, n: 6, o: 8, p: 2, q: 1, r: 6, s: 4, t: 6, u: 4, v: 2, w: 2, x: 1, y: 2, z: 1 };
async function rerollStub({ id, rack, keep, goal, trials }) {
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await new Promise((r) => setTimeout(r, 120));
    postMessage({ type: "progress", id, done: i, of: steps });
  }
  const pins = [...keep];
  const count = (c) => TILES[c] || 0;
  const letters = [...rack].map((ch) => {
    const i = pins.indexOf(ch);
    const pinned = i >= 0;
    if (pinned) pins.splice(i, 1);
    const score = Math.round((count(ch) - 4) * 10) / 10;
    return { ch, keep: pinned || score >= 0, pinned, score };
  });
  const kept = letters.filter((s) => s.keep).map((s) => s.ch).join("");
  return {
    type: "result", kind: "reroll", stub: true, rack, goal, trials,
    letters, keepSet: kept,
    options: [
      { keep: kept, reroll: rack.length - kept.length, value: null, chance: null, best: true },
      { keep: rack, reroll: 0, value: null, chance: null },
    ],
    odds: "estimated",
  };
}

onmessage = async ({ data }) => {
  await ready;
  if (!words) return;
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
    } else if (data.type === "reroll") {
      r = await rerollStub(data);
    } else {
      r = search(data.kind, { ...data.opts, game }, data.limit || 500);
    }
    postMessage({ ...r, id });
  } catch (e) {
    if (e instanceof UsageError) postMessage({ type: "usage", id, code: e.code, message: e.message });
    else postMessage({ type: "failed", id, message: String(e.message || e) });
  }
};
