// Runs searches off the main thread. Loads the word list once per worker.

import {
  parseWords, parseGame, singleWords, multiSearch, multiTop, checkArrange,
  attrNames, UsageError, MULTI_ORDERS,
} from "./engine.js";

let words = null;
let game = null; // Map word -> details, only from the local server
let last = null; // the last search, kept so Arrange can re-sort it without searching again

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
    const kinds = new Set();
    let held = 0; // cursed and blocked words, kept out of the results
    for (const info of game.values()) {
      kinds.add(info.kind);
      if (info.cat !== "normal") held++;
    }
    postMessage({
      type: "ready", count: words.length, held, source: "game",
      attrs: [...attrNames(game)].sort(), kinds: [...kinds],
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

function single(opts) {
  const r = singleWords(last.words, opts);
  last.words = r.hits;
  return {
    type: "result", kind: "single", letters: r.letters, count: r.count, groups: r.groups,
    cursed: r.cursed, blocked: r.blocked, info: r.info,
  };
}

function multi(search) {
  const view = multiTop(search);
  return {
    type: "result", kind: "multi", letters: search.letters, near: search.near, done: search.done,
    sections: view.sections, capped: view.capped,
    cursed: view.cursed, blocked: view.blocked, info: view.info,
  };
}

function search(kind, opts) {
  if (kind === "single") {
    last = { kind, opts, words };
    return single(opts);
  }
  last = { kind, opts, search: remember(multiSearch(words, opts)) };
  return multi(last.search);
}

// Re-sort the last search with a new group and order. Single mode re-runs the
// search over its own hits only; multi mode re-reads the remembered combos.
function rearrange({ group, order }) {
  const opts = { ...last.opts, group, order };
  if (last.kind === "single") {
    const r = single(opts);
    last.opts = opts;
    return r;
  }
  const chk = checkArrange({ ...opts, multi: true });
  const names = attrNames(game);
  for (const [field] of chk.order) {
    if (!MULTI_ORDERS.includes(field) && !names.has(field)) {
      throw new UsageError("order", `--order-by must use: ${MULTI_ORDERS.join(", ")}`);
    }
    if (field === "budget" && !game) {
      throw new UsageError("arrange-needs-game", "--group-by/--order-by budget needs the game's data (--game).");
    }
  }
  last.opts = opts;
  return multi({ ...last.search, group: chk.group, order: chk.order });
}

onmessage = async ({ data }) => {
  await ready;
  if (!words) return;
  const { id } = data;
  try {
    let r;
    if (data.type === "arrange") {
      if (!last) {
        postMessage({ type: "no-result", id });
        return;
      }
      r = rearrange(data);
    } else {
      r = search(data.kind, { ...data.opts, game });
    }
    postMessage({ ...r, id });
  } catch (e) {
    if (e instanceof UsageError) postMessage({ type: "usage", id, code: e.code, message: e.message });
    else postMessage({ type: "failed", id, message: String(e.message || e) });
  }
};
