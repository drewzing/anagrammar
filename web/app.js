import { cleanLetters, resolveInput } from "./engine.js";

const $ = (id) => document.getElementById(id);
const form = $("form");
const statusEl = $("status");
const out = $("out");
const results = $("results");

const ERROR_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

let worker = null;
let wordCount = 0;
let nextId = 1;
let pending = null; // { id, kind, opts }

function startWorker() {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = onMessage;
  worker.onerror = () => showError("The search stopped with an error. Reload the page and try again.");
}

function mode() {
  return form.querySelector('input[name="mode"]:checked').value;
}

function num(id, fallback) {
  const v = parseInt($(id).value, 10);
  return Number.isFinite(v) ? v : fallback;
}

function readOpts() {
  return {
    letters: $("letters").value,
    min: Math.max(1, num("min", 3)),
    blanks: Math.max(0, num("blanks", 0)),
    req: $("req").value,
    maxWords: Math.max(1, num("maxWords", 3)),
    include: $("include").value,
    starts: $("starts").value,
    near: num("near", 0),
    top: num("top", 25),
  };
}

function setStatus(text) {
  statusEl.className = "status";
  statusEl.textContent = text;
}

function showError(text) {
  statusEl.className = "status error";
  statusEl.innerHTML = `${ERROR_ICON}<span></span>`;
  statusEl.lastChild.textContent = text;
  setBusy(false);
}

// An error that belongs to one field shows under that field and is read with it.
function fieldError(id, text) {
  const input = $(id);
  const fold = input.closest("details");
  if (fold) fold.open = true;
  const msg = el("p", "field-error");
  msg.id = `${id}-error`;
  msg.innerHTML = `${ERROR_ICON}<span></span>`;
  msg.lastChild.textContent = text;
  input.closest(".field").insertBefore(msg, input.closest(".field").querySelector(".tiles"));
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), msg.id].filter(Boolean).join(" "));
  input.focus();
}

function clearFieldErrors() {
  for (const msg of form.querySelectorAll(".field-error")) {
    const input = $(msg.id.replace(/-error$/, ""));
    input.removeAttribute("aria-invalid");
    const rest = (input.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== msg.id);
    if (rest.length) input.setAttribute("aria-describedby", rest.join(" "));
    else input.removeAttribute("aria-describedby");
    msg.remove();
  }
}

// On a narrow screen the form fills the view; bring the answer up once it is in.
function revealResults() {
  const top = statusEl.getBoundingClientRect().top;
  if (top > window.innerHeight * 0.6) {
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    statusEl.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }
}

function setBusy(on) {
  results.setAttribute("aria-busy", String(on));
  $("stop").hidden = !on;
  $("go").disabled = on || !wordCount;
  $("all").disabled = on || !wordCount;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Pool tiles under the letters field. Letters added by "Must contain" show lighter.
function renderTiles() {
  const tiles = $("tiles");
  tiles.textContent = "";
  const base = cleanLetters($("letters").value);
  const opts = mode() === "single" ? { letters: base, req: $("req").value } : { letters: base };
  const { letters } = resolveInput(opts);
  const counts = {};
  for (const ch of letters) counts[ch] = (counts[ch] || 0) + 1;
  const baseCounts = {};
  for (const ch of base) baseCounts[ch] = (baseCounts[ch] || 0) + 1;
  for (const ch of Object.keys(counts).sort()) {
    const t = el("span", "tile" + (baseCounts[ch] ? "" : " added"), ch);
    if (counts[ch] > 1) t.append(el("sub", "", String(counts[ch])));
    tiles.append(t);
  }
  if (letters.length) tiles.append(el("span", "tile-count", `${letters.length} letters`));
}

function run(kind) {
  const opts = readOpts();
  clearFieldErrors();
  if (!cleanLetters(opts.letters)) {
    fieldError("letters", "Type some letters first.");
    setStatus("");
    return;
  }
  if (pending) restart();
  pending = { id: nextId++, kind, opts };
  setBusy(true);
  setStatus(kind === "all" ? "Collecting every combo…" : "Searching…");
  if (kind !== "all") out.textContent = "";
  worker.postMessage(pending);
}

function restart() {
  worker.terminate();
  pending = null;
  startWorker();
}

function onMessage({ data }) {
  if (data.type === "ready") {
    wordCount = data.count;
    setStatus(`${wordCount.toLocaleString()} words loaded. Type your letters to start.`);
    setBusy(false);
    return;
  }
  if (data.type === "load-failed") {
    showError(`Couldn't load the word list (${data.message}). Reload the page to try again.`);
    $("go").disabled = true;
    $("all").disabled = true;
    return;
  }
  if (!pending || data.id !== pending.id) return;
  if (data.type === "progress") {
    setStatus(`Collecting every combo… ${data.lines.toLocaleString()} so far`);
    return;
  }
  const job = pending;
  pending = null;
  setBusy(false);

  if (data.type === "usage") {
    const word = cleanLetters(job.opts.include);
    setStatus("");
    fieldError("include", data.code === "include-unbuildable"
      ? `“${word}” can't be made from these letters. Change the word or add letters.`
      : `“${word}” uses every word slot. Raise Most words per combo, or clear this field.`);
    return;
  }
  if (data.type === "failed") {
    showError(`The search failed: ${data.message}`);
    return;
  }
  if (data.type === "single") renderSingle(data);
  else if (data.type === "multi") renderMulti(data, job.opts);
  else if (data.type === "all") download(data, job.opts);
  if (data.type !== "all") revealResults();
}

function renderSingle({ letters, hits }) {
  out.textContent = "";
  if (!hits.length) {
    setStatus(`No words found in ${letters.length} letters. Try a lower Shortest word or a blank tile.`);
    return;
  }
  setStatus(`${hits.length.toLocaleString()} words from ${letters.length} letters.`);
  const byLen = new Map();
  for (const w of hits) {
    if (!byLen.has(w.length)) byLen.set(w.length, []);
    byLen.get(w.length).push(w);
  }
  let opened = 0;
  for (const [len, ws] of byLen) {
    const d = el("details", "len");
    const s = el("summary");
    s.append(`${len} letters `, el("small", "", `${ws.length.toLocaleString()} words`));
    d.append(s);
    const fill = () => {
      if (d.dataset.filled) return;
      d.dataset.filled = "1";
      const box = el("div", "words");
      box.innerHTML = ws.map((w) => `<span>${w}</span>`).join("");
      d.append(box);
    };
    if (opened < 3) { d.open = true; fill(); opened++; }
    d.addEventListener("toggle", fill);
    out.append(d);
  }
}

function renderMulti(data, opts) {
  out.textContent = "";
  if (data.done) {
    setStatus("1 combination found.");
    const ul = el("ul", "combos");
    ul.append(el("li", "", data.done));
    out.append(ul);
    return;
  }
  const n = data.letters.length;
  const sections = data.view.sections;
  const showSections = data.near > 0;
  let total = 0;
  for (const sec of sections) {
    total += sec.count;
    if (showSections) {
      const h = el("h2", "section-h", sec.left === 0 ? `All ${n} letters used` : `${n - sec.left} of ${n} letters used`);
      if (sec.left) h.append(el("small", "", `${sec.left} left over`));
      out.append(h);
      if (!sec.count) out.append(el("p", "none", "None."));
    }
    for (const g of sec.groups) {
      out.append(el(showSections ? "h3" : "h2", "group-h", `${g.words} word${g.words === 1 ? "" : "s"}`));
      const ul = el("ul", "combos");
      for (const c of g.combos) {
        const li = el("li", "", c.words.join(" "));
        if (c.left) {
          const l = el("span", "left", "left ");
          for (const ch of c.left) l.append(el("span", "tile mini", ch));
          li.append(l);
        }
        ul.append(li);
      }
      out.append(ul);
    }
  }
  if (!total) {
    setStatus("No combinations found. Raise Most words per combo, lower Shortest word, or allow letters left over.");
    return;
  }
  const per = showSections ? " per section" : "";
  setStatus(data.view.capped
    ? `Showing the top ${opts.top}${per}. Choose more combos per section, or download them all.`
    : `${total.toLocaleString()} combination${total === 1 ? "" : "s"} found.`);
}

function download({ count, text }, opts) {
  const blob = new Blob([text], { type: "text/plain" });
  const a = el("a");
  a.href = URL.createObjectURL(blob);
  a.download = `anagrammar-${cleanLetters(opts.letters).slice(0, 24)}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  setStatus(`Downloaded ${count.toLocaleString()} combinations.`);
}

// Options fold away on narrow screens and are always open on wide ones.
// The summary counts the options that differ from their defaults, so a
// folded setting is never a hidden surprise.
const wide = window.matchMedia("(min-width: 600px)");
function syncFold() {
  if (wide.matches) $("more").open = true;
}

function countChanged() {
  let n = 0;
  for (const f of $("more").querySelectorAll(".field")) {
    if (getComputedStyle(f).display === "none") continue;
    const c = f.querySelector("input, select");
    const def = c.tagName === "SELECT"
      ? ([...c.options].find((o) => o.defaultSelected) || c.options[0]).value
      : c.defaultValue;
    if (c.value !== def) n++;
  }
  $("changed").textContent = n ? `${n} changed` : "";
}

function syncMode() {
  form.dataset.mode = mode();
  $("go").textContent = mode() === "single" ? "Find words" : "Find combos";
  renderTiles();
  countChanged();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  run(mode());
});
$("all").addEventListener("click", () => run("all"));
$("stop").addEventListener("click", () => {
  restart();
  setStatus("Stopped.");
  setBusy(false);
});
form.addEventListener("change", (e) => { if (e.target.name === "mode") syncMode(); });
$("letters").addEventListener("input", renderTiles);
$("req").addEventListener("input", renderTiles);
$("more").addEventListener("input", countChanged);
$("more").addEventListener("change", countChanged);
wide.addEventListener("change", syncFold);
syncFold();

setBusy(false);
syncMode();
startWorker();
