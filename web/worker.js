// Runs searches off the main thread. Loads the word list once per worker.

import {
  parseWords, parseGame, singleWords, multiSearch, multiTop, UsageError,
} from "./engine.js";

let words = null;
let game = null; // Map word -> details, only from the local server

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
    postMessage({ type: "ready", count: words.length, source: "game" });
    return;
  }
  words = parseWords(await fetchText("../words.txt")).filter((w) => w);
  postMessage({ type: "ready", count: words.length, source: "enable" });
})().catch((e) => postMessage({ type: "load-failed", message: String(e.message || e) }));

function plain(c) {
  return { words: c.words, left: c.left };
}

onmessage = async ({ data }) => {
  await ready;
  if (!words) return;
  const { id, kind } = data;
  const opts = { ...data.opts, game };
  try {
    if (kind === "single") {
      const r = singleWords(words, opts);
      postMessage({ type: "single", id, letters: r.letters, hits: r.hits });
    } else if (kind === "multi") {
      const s = multiSearch(words, opts);
      if (s.done !== null) {
        postMessage({ type: "multi", id, letters: s.letters, done: s.done });
        return;
      }
      const view = multiTop(s);
      for (const sec of view.sections) for (const g of sec.groups) g.combos = g.combos.map(plain);
      postMessage({ type: "multi", id, letters: s.letters, near: s.near, view });
    }
  } catch (e) {
    if (e instanceof UsageError) postMessage({ type: "usage", id, code: e.code });
    else postMessage({ type: "failed", id, message: String(e.message || e) });
  }
};
