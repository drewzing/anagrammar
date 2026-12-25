// Usage counts for the public page, sent to GoatCounter. Only the names below
// can be sent, so letters, words and filter text never leave the page. A copy on
// any other address, such as serve.py's, sends nothing. No cookies.

const SITE = "drewzing"; // the GoatCounter site name; empty sends nothing
const HOST = "drewzing.github.io";
const ENDPOINT = `https://${SITE}.goatcounter.com/count`;

const KINDS = ["multi word", "single word", "dictionary", "reroll"];
export const NAMES = new Set([
  ...["search", "no results", "stopped"].flatMap((x) => KINDS.map((k) => `${x}: ${k}`)),
  "advanced filter", "filter error", "sort or group", "import", "reset",
  "reroll goal: longest", "reroll goal: every", "reroll: must contain", "reroll: starts with",
]);

// The address that counts one use, or a visit with no name. null: not on the list.
// The site also counts other projects, so each name starts with this one's.
export function countUrl(name) {
  if (name !== undefined && !NAMES.has(name)) return null;
  const q = new URLSearchParams(name === undefined ? { p: "/anagrammar/", t: "anagrammar" } : { p: `anagrammar: ${name}`, e: "true" });
  q.set("rnd", Math.random().toString(36).slice(2, 7));
  return `${ENDPOINT}?${q}`;
}

// Off elsewhere, for automated browsers, and for people whose browser asks not to be tracked.
export const counting = Boolean(SITE) && globalThis.location?.hostname === HOST && !navigator.webdriver
  && !navigator.globalPrivacyControl && navigator.doNotTrack !== "1";

// GoatCounter takes 4 a second, and one search can count more, so they go out spaced.
const GAP = 300; // ms
const queue = [];
let timer = 0;

export function count(name) {
  const url = counting && countUrl(name);
  if (!url) return;
  queue.push(url);
  if (!timer) next();
}

function next() {
  timer = queue.length ? setTimeout(next, GAP) : 0;
  if (queue.length) send(queue.shift());
}

// Leaving the page: send what is waiting.
if (counting) addEventListener("pagehide", () => { while (queue.length) send(queue.shift()); });

function send(url) {
  // A blocked or failed count changes nothing on the page.
  fetch(url, { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", keepalive: true }).catch(() => {});
}
