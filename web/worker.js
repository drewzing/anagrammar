// Runs searches off the main thread. Loads words.txt once per worker.

import {
  parseWords, singleWords, multiSearch, multiTop, multiAll, UsageError,
} from "./engine.js";

let words = null;

const ready = fetch(new URL("../words.txt", import.meta.url))
  .then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  })
  .then((text) => {
    words = parseWords(text).filter((w) => w);
    postMessage({ type: "ready", count: words.length });
  })
  .catch((e) => postMessage({ type: "load-failed", message: String(e.message || e) }));

function plain(c) {
  return { words: c.words, left: c.left };
}

onmessage = async ({ data }) => {
  await ready;
  if (!words) return;
  const { id, kind, opts } = data;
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
    } else if (kind === "all") {
      const s = multiSearch(words, opts);
      const lines = [];
      const n = multiAll(s, (line) => {
        lines.push(line);
        if (lines.length % 200000 === 0) postMessage({ type: "progress", id, lines: lines.length });
      });
      postMessage({ type: "all", id, count: n, text: lines.join("\n") + "\n" });
    }
  } catch (e) {
    if (e instanceof UsageError) postMessage({ type: "usage", id, code: e.code });
    else postMessage({ type: "failed", id, message: String(e.message || e) });
  }
};
