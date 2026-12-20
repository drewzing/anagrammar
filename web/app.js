import { cleanLetters, resolveInput } from "./engine.js";

const $ = (id) => document.getElementById(id);
const form = $("form");
const statusEl = $("status");
const out = $("out");
const results = $("results");

const ERROR_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const CHEV = '<svg class="chev" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ARROW = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 13V3M4 7L8 3L12 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REMOVE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

let worker = null;
let wordCount = 0;
let source = "enable"; // "game" when the local server supplies the game's list
let attrNames = [];
let kinds = [];
let nextId = 1;
let pending = null; // { id, kind, opts } for a search, { id, arrange: true } to re-sort
let shown = null; // the result on screen, with the arrangement it was made with
let openGroups = new Map(); // fold key -> open, kept across re-renders of one search

// ---------------------------------------------------------------- arrange state

const GROUPS = {
  single: [["length", "Length"], ["kind", "Kind", true], ["first", "First letter"], ["none", "None"]],
  multi: [["words", "Words"], ["left", "Letters left"], ["none", "None"]],
};
const ORDERS = {
  single: [["word", "Word"], ["length", "Length"], ["budget", "Budget", true], ["sc", "Sc"]],
  multi: [["rank", "Rank"], ["word", "Word"], ["budget", "Budget", true], ["sc", "Sc"], ["longest", "Longest word"]],
};
// Arrange settings per search mode, kept for the session.
const arrangement = {
  single: { group: "length", o1: "word", d1: false, o2: "", d2: false },
  multi: { group: "words", o1: "rank", d1: false, o2: "", d2: false },
};

function orderText(a) {
  const part = (f, d) => f + (d ? ":desc" : "");
  return part(a.o1, a.d1) + (a.o2 ? "," + part(a.o2, a.d2) : "");
}

function dirLabels(field) {
  if (field === "word") return ["A to Z", "Z to A"];
  if (field === "rank") return ["Best first", "Best last"];
  return ["Low first", "High first"];
}

function fillSelect(select, items, value) {
  select.textContent = "";
  for (const [v, label, gameOnly] of items) {
    if (gameOnly && source !== "game") continue;
    select.append(new Option(label, v, false, v === value));
  }
}

function fillOrder(select, m, value, withNothing) {
  fillSelect(select, (withNothing ? [["", "Nothing"]] : []).concat(ORDERS[m]), value);
  if (source === "game" && attrNames.length) {
    const g = document.createElement("optgroup");
    g.label = "Attributes";
    for (const n of attrNames) g.append(new Option(n, n, false, n === value));
    select.append(g);
  }
}

function fillDir(select, field, desc) {
  select.textContent = "";
  if (!field) {
    select.append(new Option("—", ""));
    select.disabled = true;
    return;
  }
  select.disabled = false;
  const [up, down] = dirLabels(field);
  select.append(new Option(up, "asc", false, !desc), new Option(down, "desc", false, desc));
}

function syncArrange() {
  const a = arrangement[mode()];
  fillSelect($("group"), GROUPS[mode()], a.group);
  fillOrder($("order1"), mode(), a.o1, false);
  fillOrder($("order2"), mode(), a.o2, true);
  fillDir($("dir1"), a.o1, a.d1);
  fillDir($("dir2"), a.o2, a.d2);
  syncNote();
}

function readArrange() {
  const a = arrangement[mode()];
  a.group = $("group").value;
  a.o1 = $("order1").value;
  a.o2 = $("order2").value;
  a.d1 = $("dir1").value === "desc";
  a.d2 = $("dir2").value === "desc";
  fillDir($("dir1"), a.o1, a.d1);
  fillDir($("dir2"), a.o2, a.d2);
}

// "Sorting applies to the combos shown" when a capped multi search is re-sorted.
function syncNote() {
  const a = arrangement[mode()];
  $("view-note").hidden = !(shown && shown.data.kind === "multi" && shown.data.capped && a.o1 !== "rank");
}

function arrangeKey(m) {
  const a = arrangement[m];
  return `${a.group}|${orderText(a)}`;
}

// Re-sort the results on screen. A search still running picks this up when it ends.
function rearrange() {
  clearFieldErrors();
  readArrange();
  syncNote();
  if (pending || !shown || shown.data.kind !== mode()) return;
  if (shown.key === arrangeKey(mode())) return;
  sendArrange();
}

function sendArrange() {
  const a = arrangement[mode()];
  pending = { id: nextId++, arrange: true, key: arrangeKey(mode()) };
  worker.postMessage({ type: "arrange", id: pending.id, group: a.group, order: orderText(a) });
}

// A details-table header: sort by that column, or flip it if it already leads.
function sortBy(field) {
  const a = arrangement[mode()];
  if (a.o1 === field) {
    a.d1 = !a.d1;
  } else {
    a.o2 = a.o1;
    a.d2 = a.d1;
    a.o1 = field;
    a.d1 = field !== "word";
  }
  if (a.o2 === a.o1) { a.o2 = ""; a.d2 = false; }
  syncArrange();
  rearrange();
}

// ---------------------------------------------------------------- filters

const CONDITIONS = [["has", "has it"], ["=", "="], ["!=", "≠"], [">", ">"], [">=", "≥"], ["<", "<"], ["<=", "≤"]];
const TEXT_FIELDS = ["kind"];
const BUILT_IN = ["kind", "budget", "length", "sc"];
let filterSeq = 0;

function addFilter() {
  const n = ++filterSeq;
  const row = el("div", "filter-row");
  row.dataset.n = n;

  const field = filterField(`f${n}-field`, "Field");
  const fieldSel = field.querySelector("select");
  fillSelect(fieldSel, BUILT_IN.map((f) => [f, f]), "budget");
  const g = document.createElement("optgroup");
  g.label = "Attributes";
  for (const a of attrNames) g.append(new Option(a, a));
  fieldSel.append(g);

  const cond = filterField(`f${n}-cond`, "Condition");
  const value = el("div", "field");
  const remove = el("button", "icon-btn secondary");
  remove.type = "button";
  remove.innerHTML = REMOVE;
  remove.setAttribute("aria-label", `Remove filter ${n}`);
  remove.addEventListener("click", () => {
    const rows = [...$("filter-rows").children];
    const next = rows[rows.indexOf(row) + 1] || rows[rows.indexOf(row) - 1];
    row.remove();
    countChanged();
    (next ? next.querySelector("select") : $("add-filter")).focus();
  });
  row.append(field, cond, value, remove);

  fieldSel.addEventListener("change", () => syncFilter(row));
  cond.querySelector("select").addEventListener("change", () => syncFilter(row, true));
  $("filter-rows").append(row);
  syncFilter(row);
  countChanged();
  fieldSel.focus();
}

function filterField(id, label) {
  const f = el("div", "field");
  const l = el("label", "sr-only", label);
  l.htmlFor = id;
  const s = document.createElement("select");
  s.id = id;
  f.append(l, s);
  return f;
}

// Conditions and value control follow the field: built-in fields can't use
// "has it"; kind only takes = or ≠ and one of the game's kinds.
function syncFilter(row, keepCond) {
  const n = row.dataset.n;
  const field = $(`f${n}-field`).value;
  const condSel = $(`f${n}-cond`);
  const was = condSel.value;
  if (!keepCond) {
    const allowed = CONDITIONS.filter(([c]) => (BUILT_IN.includes(field) ? c !== "has" : true)
      && (TEXT_FIELDS.includes(field) ? c === "=" || c === "!=" : true));
    fillSelect(condSel, allowed, allowed.some(([c]) => c === was) ? was : allowed[0][0]);
  }
  const cond = condSel.value;
  const box = row.children[2];
  const old = box.querySelector("input, select");
  const oldValue = old ? old.value : "";
  box.textContent = "";
  const id = `f${n}-value`;
  const l = el("label", "sr-only", "Value");
  l.htmlFor = id;
  let control;
  if (TEXT_FIELDS.includes(field)) {
    control = document.createElement("select");
    fillSelect(control, kinds.map((k) => [k, k]), oldValue);
  } else {
    control = document.createElement("input");
    control.type = "text";
    control.inputMode = "decimal";
    control.autocomplete = "off";
    control.spellcheck = false;
    if (cond === "has") {
      control.disabled = true;
      control.placeholder = "any value";
    } else {
      control.placeholder = "e.g. 40";
      if (!Number.isNaN(Number(oldValue))) control.value = oldValue;
    }
  }
  control.id = id;
  box.append(l, control);
}

// The numbers the CLI's --where accepts (Python's float()): 40, -1.5, 1e3,
// 1_000, inf, nan; not 0x10. Mirrors pyFloat in engine.js.
const DIGITS = "\\d(?:_?\\d)*";
const NUMBER = new RegExp(`^[+-]?(?:(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:e[+-]?${DIGITS})?|inf|infinity|nan)$`, "i");
function isNumber(text) {
  return NUMBER.test(text.trim());
}

// Returns { has, where } for the search, or null after showing a field error.
function readFilters() {
  const has = [], where = [];
  if (source !== "game") return { has, where };
  for (const row of $("filter-rows").children) {
    const n = row.dataset.n;
    const field = $(`f${n}-field`).value;
    const cond = $(`f${n}-cond`).value;
    const value = $(`f${n}-value`).value.trim();
    if (cond === "has") { has.push(field); continue; }
    if (!TEXT_FIELDS.includes(field)) {
      if (!value) {
        fieldError(`f${n}-value`, "Type a number, or remove this filter.");
        return null;
      }
      if (!isNumber(value)) {
        fieldError(`f${n}-value`, `Type a number for ${field}, not “${value}”.`);
        return null;
      }
    }
    where.push(`${field}${cond}${value}`);
  }
  return { has, where };
}

// ---------------------------------------------------------------- worker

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

function clamp(v, low, high) {
  return Math.min(high, Math.max(low, v));
}

function readOpts() {
  const a = arrangement[mode()];
  return {
    letters: $("letters").value,
    min: clamp(num("min", 3), 1, 15),
    blanks: clamp(num("blanks", 0), 0, 5),
    // Must contain letters is a single-words option; it is hidden in multi mode.
    req: mode() === "single" ? $("req").value : "",
    maxWords: clamp(num("maxWords", 3), 1, 8),
    include: $("include").value,
    starts: $("starts").value,
    near: num("near", 0),
    top: num("top", 25),
    group: a.group,
    order: orderText(a),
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
  const row = input.closest(".filter-row");
  if (row) row.append(msg);
  else input.closest(".field").insertBefore(msg, input.closest(".field").querySelector(".tiles"));
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), msg.id].filter(Boolean).join(" "));
  input.focus();
}

function clearFieldErrors() {
  for (const msg of document.querySelectorAll(".field-error")) {
    const input = $(msg.id.replace(/-error$/, ""));
    if (input) {
      input.removeAttribute("aria-invalid");
      const rest = (input.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== msg.id);
      if (rest.length) input.setAttribute("aria-describedby", rest.join(" "));
      else input.removeAttribute("aria-describedby");
    }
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
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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

function clearResults() {
  shown = null;
  openGroups = new Map();
  out.textContent = "";
  syncNote();
}

function run(kind) {
  const opts = readOpts();
  clearFieldErrors();
  if (!cleanLetters(opts.letters)) {
    fieldError("letters", "Type some letters first.");
    setStatus("");
    clearResults();
    return;
  }
  const filters = readFilters();
  if (!filters) {
    setStatus("");
    clearResults();
    return;
  }
  Object.assign(opts, filters);
  if (pending) restart();
  pending = { id: nextId++, kind, opts, key: arrangeKey(kind) };
  setBusy(true);
  setStatus("Searching…");
  clearResults();
  worker.postMessage({ type: "search", id: pending.id, kind, opts });
}

function restart() {
  worker.terminate();
  pending = null;
  startWorker();
}

function onMessage({ data }) {
  if (data.type === "ready") {
    // A worker restarted by Stop also sends "ready": keep the status and busy state then.
    const first = !wordCount;
    wordCount = data.count;
    if (first) {
      source = data.source;
      attrNames = data.attrs;
      kinds = data.kinds;
      document.body.dataset.source = source;
      setStatus(source === "game"
        ? `${wordCount.toLocaleString()} words loaded from Towers of Babble, plus ${data.held.toLocaleString()} cursed or blocked. Type your letters to start.`
        : `${wordCount.toLocaleString()} words loaded (ENABLE list). Type your letters to start.`);
      syncArrange();
      countChanged();
    }
    setBusy(Boolean(pending));
    return;
  }
  if (data.type === "load-failed") {
    showError(`Couldn't load the word list (${data.message}). Reload the page to try again.`);
    $("go").disabled = true;
    return;
  }
  if (!pending || data.id !== pending.id) return;
  const job = pending;
  pending = null;
  setBusy(false);

  if (data.type === "no-result") return;
  if (data.type === "usage") {
    usageError(data, job);
    return;
  }
  if (data.type === "failed") {
    showError(`The search failed: ${data.message}`);
    return;
  }
  if (!job.arrange) openGroups = new Map();
  shown = { data, key: job.key, opts: job.opts || (shown && shown.opts) };
  render();
  syncNote();
  if (!job.arrange) revealResults();
  // Arrange changed while this was running: apply it now.
  if (data.kind === mode() && shown.key !== arrangeKey(mode())) sendArrange();
}

// Usage errors from the engine, shown under the control that caused them.
function usageError({ code, message }, job) {
  const where = {
    "include-unbuildable": "include", "include-max-words": "include",
    group: "group", order: "order1", "order-direction": "order1", "arrange-needs-game": "order1",
  };
  if (!job.arrange) setStatus("");
  if (code === "top") {
    fieldError("top", "Choose 1 or more combos per section.");
    return;
  }
  if (code === "include-unbuildable" || code === "include-max-words") {
    const word = cleanLetters(job.opts.include);
    fieldError("include", code === "include-unbuildable"
      ? `“${word}” can't be made from these letters. Change the word or add letters.`
      : `“${word}” uses every word slot. Raise Most words per combo, or clear this field.`);
    return;
  }
  if (where[code]) {
    fieldError(where[code], message);
    return;
  }
  // Filter errors the page's own checks should catch first. The engine's
  // message names the field (and value), which finds the row it came from.
  const filterMsg = filterError(code, message);
  if (filterMsg) {
    fieldError(filterMsg.id, filterMsg.text);
    return;
  }
  showError(message);
}

// { id, text } for an engine filter error, worded for the page, or null.
function filterError(code, message) {
  const rows = [...$("filter-rows").children].map((row) => {
    const n = row.dataset.n;
    return { n, field: $(`f${n}-field`).value, value: $(`f${n}-value`).value.trim() };
  });
  const named = /(?:called|--where:) (.+?)(?:\.$| needs| can only)/.exec(message);
  const name = named ? named[1] : null;
  const row = rows.find((r) => r.field === name && (code !== "where-number" || message.endsWith(`not ${r.value}`)))
    || rows.find((r) => r.field === name) || rows[0];
  if (!row) return null;
  const n = row.n;
  if (code === "where-number") return { id: `f${n}-value`, text: `Type a number for ${row.field}, not “${row.value}”.` };
  if (code === "where-syntax") return { id: `f${n}-value`, text: "Type a number, or remove this filter." };
  if (code === "where-text-op") return { id: `f${n}-cond`, text: `${row.field} can only use = or ≠.` };
  if (code === "has-unknown" || code === "where-unknown") return { id: `f${n}-field`, text: `No word has an attribute called ${row.field}.` };
  return null;
}

// ---------------------------------------------------------------- rendering

const details = () => source === "game" && $("show-details").checked;

function render() {
  if (!shown) return;
  out.textContent = "";
  if (shown.data.kind === "single") renderSingle(shown.data);
  else renderMulti(shown.data, shown.opts);
  renderExtras(shown.data);
}

function sortHeader(label, field, cls) {
  const a = arrangement.single;
  const sort = a.o1 === field ? ` aria-sort="${a.d1 ? "descending" : "ascending"}"` : "";
  return `<th role="columnheader" scope="col" class="${cls}"${sort}><button type="button" class="sort" data-sort="${field}">${label} ${ARROW}</button></th>`;
}

// A details table. sortable: headers set Order by (single-mode results only).
// Every cell carries its column's class (w, kind, budget, sc, fx), which the
// narrow layout uses to place header, word and total cells the same way.
function wordTable(words, info, { sortable = false, total = false } = {}) {
  const th = (label, col, field) => (sortable && field
    ? sortHeader(label, field, col)
    : `<th role="columnheader" scope="col" class="${col}">${label}</th>`);
  const td = (col, text) => `<td role="cell" class="${col}">${text}</td>`;
  const head = `<thead role="rowgroup"><tr role="row">${th("Word", "w", "word")}${th("Kind", "kind")}${th("Budget", "budget", "budget")}${th("Sc", "sc", "sc")}${th("Effect", "fx")}</tr></thead>`;
  let rows = "";
  let budget = 0, sc = 0;
  for (const w of words) {
    const i = info[w];
    if (!i) {
      rows += `<tr role="row">${td("w", w)}${td("kind", "")}${td("budget", "")}${td("sc", "")}${td("fx", "Not in the game's list.")}</tr>`;
      continue;
    }
    budget += Number(i.budget);
    sc += i.sc;
    rows += `<tr role="row">${td("w", w)}${td("kind", esc(i.kind))}${td("budget", esc(i.budget))}${td("sc", i.sc)}${td("fx", esc(i.effect))}</tr>`;
  }
  const foot = total
    ? `<tfoot role="rowgroup"><tr role="row">${td("w", "Total")}${td("kind", "")}${td("budget", Math.round(budget * 10) / 10)}${td("sc", sc)}${td("fx", "")}</tr></tfoot>`
    : "";
  const cols = '<colgroup><col class="c-w"><col class="c-kind"><col class="c-budget"><col class="c-sc"><col class="c-fx"></colgroup>';
  const t = el("table", "wt");
  t.setAttribute("role", "table");
  t.innerHTML = cols + head + `<tbody role="rowgroup">${rows}</tbody>` + foot;
  return t;
}

function wordFlow(ws) {
  const box = el("div", "words");
  box.innerHTML = ws.map((w) => `<span>${w}</span>`).join("");
  return box;
}

function wordBlock(ws, info, sortable) {
  return details() ? wordTable(ws, info, { sortable }) : wordFlow(ws);
}

function renderSingle({ letters, count, groups, info }) {
  if (!count) {
    setStatus(`No words found in ${letters.length} letters. Try a lower Shortest word, a blank tile, or fewer filters.`);
    return;
  }
  setStatus(`${count.toLocaleString()} words from ${letters.length} letters.`);
  if (groups.length === 1 && groups[0].heading === null) {
    out.append(wordBlock(groups[0].words, info, true));
    return;
  }
  groups.forEach((g, i) => {
    const d = el("details", "len");
    const s = el("summary");
    s.append(`${g.heading} `, el("small", "", `${g.words.length.toLocaleString()} word${g.words.length === 1 ? "" : "s"}`));
    d.append(s);
    const key = String(g.key);
    const fill = () => {
      if (d.dataset.filled) return;
      d.dataset.filled = "1";
      d.append(wordBlock(g.words, info, true));
    };
    const open = openGroups.has(key) ? openGroups.get(key) : i < 3;
    if (open) { d.open = true; fill(); }
    d.addEventListener("toggle", () => {
      openGroups.set(key, d.open);
      if (d.open) fill();
    });
    out.append(d);
  });
}

function comboItem(words, left, info) {
  const li = el("li");
  const leftTiles = () => {
    const l = el("span", "left", "left ");
    for (const ch of left) l.append(el("span", "tile mini", ch));
    return l;
  };
  if (!details()) {
    li.textContent = words.join(" ");
    if (left) li.append(leftTiles());
    return li;
  }
  const d = el("details", "combo");
  const s = el("summary");
  s.innerHTML = CHEV;
  s.append(el("span", "", words.join(" ")));
  if (left) s.append(leftTiles());
  d.append(s);
  const key = `c:${words.join(" ")}|${left}`;
  const fill = () => {
    if (d.dataset.filled) return;
    d.dataset.filled = "1";
    d.append(wordTable(words, info, { total: words.length > 1 }));
  };
  if (openGroups.get(key)) { d.open = true; fill(); }
  d.addEventListener("toggle", () => {
    openGroups.set(key, d.open);
    if (d.open) fill();
  });
  li.append(d);
  return li;
}

function comboList(items, info) {
  const ul = el("ul", details() ? "combos disclose" : "combos");
  for (const c of items) ul.append(comboItem(c.words, c.left, info));
  return ul;
}

function renderMulti(data, opts) {
  const { info } = data;
  if (data.done) {
    setStatus("1 combination found.");
    out.append(comboList([{ words: [data.done], left: "" }], info));
    return;
  }
  const n = data.letters.length;
  const showSections = data.near > 0;
  let total = 0;
  for (const sec of data.sections) {
    total += sec.count;
    if (showSections) {
      const h = el("h2", "section-h", sec.left === 0 ? `All ${n} letters used` : `${n - sec.left} of ${n} letters used`);
      if (sec.left) h.append(el("small", "", `${sec.left} left over`));
      out.append(h);
      if (!sec.count) out.append(el("p", "none", "None."));
    }
    for (const g of sec.groups) {
      if (g.heading !== null) out.append(el(showSections ? "h3" : "h2", "group-h", g.heading));
      out.append(comboList(g.combos, info));
    }
  }
  if (!total) {
    const missing = [...new Set(cleanLetters(opts.starts))].filter((c) => !data.letters.includes(c));
    setStatus(missing.length
      ? `No combinations found: ${missing.join(", ")} isn't in your letters, so no word can start with it. Change Some word starts with.`
      : "No combinations found. Raise Most words per combo, lower Shortest word, allow letters left over, or use fewer filters.");
    return;
  }
  const per = showSections ? " per section" : "";
  setStatus(data.capped
    ? `Showing the top ${opts.top}${per}. Choose more combos per section to see more.`
    : `${total.toLocaleString()} combination${total === 1 ? "" : "s"} found.`);
}

// Cursed, then blocked: the game's words that fit but are left out of the results.
function renderExtras(data) {
  if (source !== "game") return;
  for (const [cat, name] of [["cursed", "Cursed"], ["blocked", "Blocked"]]) {
    const ws = data[cat];
    if (!ws || !ws.length) continue;
    const count = `${ws.length} word${ws.length === 1 ? "" : "s"}`;
    if (!$(`show-${cat}`).checked) {
      out.append(el("p", "hidden-note", `${count.replace("word", `${cat} word`)} not shown. Turn on Show ${cat} words to list them.`));
      continue;
    }
    const sec = el("section", "extra");
    const h = el("h2", "", `${name} words `);
    h.id = `${cat}-h`;
    h.append(el("small", "", count));
    sec.setAttribute("aria-labelledby", h.id);
    sec.append(h, el("p", "help", `${name} in the game. Left out of the results above.`));
    sec.append(data.kind === "single" && details() ? wordTable(ws, data.info) : wordFlow(ws));
    out.append(sec);
  }
}

// ---------------------------------------------------------------- options fold

// Options fold away on narrow screens and are always open on wide ones.
// The summary counts the options that differ from their defaults, so a
// folded setting is never a hidden surprise.
const wide = window.matchMedia("(min-width: 600px)");
function syncFold() {
  if (wide.matches) {
    $("more").open = true;
    $("view").open = true;
  }
}

function countChanged() {
  let n = 0;
  for (const f of $("more").querySelectorAll(".options > .field")) {
    if (getComputedStyle(f).display === "none") continue;
    const c = f.querySelector("input, select");
    const def = c.tagName === "SELECT"
      ? ([...c.options].find((o) => o.defaultSelected) || c.options[0]).value
      : c.defaultValue;
    if (c.value !== def) n++;
  }
  if (source === "game") n += $("filter-rows").children.length;
  $("changed").textContent = n ? `${n} changed` : "";
}

function syncMode() {
  form.dataset.mode = mode();
  $("go").textContent = mode() === "single" ? "Find words" : "Find combos";
  renderTiles();
  countChanged();
  syncArrange();
}

// Results from the other mode go: Arrange then always matches what is shown.
function switchMode() {
  const searching = pending && !pending.arrange;
  if (pending) {
    restart();
    setBusy(false);
  }
  syncMode();
  if (shown || searching) {
    clearResults();
    setStatus(mode() === "single"
      ? "Switched to Single words. Press Find words to search."
      : "Switched to Use every letter. Press Find combos to search.");
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  run(mode());
});
$("stop").addEventListener("click", () => {
  restart();
  setStatus("Stopped.");
  setBusy(false);
});
form.addEventListener("change", (e) => { if (e.target.name === "mode") switchMode(); });
$("letters").addEventListener("input", renderTiles);
$("req").addEventListener("input", renderTiles);
$("more").addEventListener("input", countChanged);
$("more").addEventListener("change", countChanged);
$("add-filter").addEventListener("click", addFilter);
for (const id of ["group", "order1", "dir1", "order2", "dir2"]) $(id).addEventListener("change", rearrange);
for (const id of ["show-details", "show-cursed", "show-blocked"]) $(id).addEventListener("change", render);
out.addEventListener("click", (e) => {
  const b = e.target.closest("button.sort");
  if (!b) return;
  // Keep focus on the same header after the table is rebuilt.
  const field = b.dataset.sort;
  const fold = b.closest("details.len");
  const index = fold ? [...out.querySelectorAll("details.len")].indexOf(fold) : -1;
  sortBy(field);
  refocus = { field, index };
});
wide.addEventListener("change", syncFold);
syncFold();

// After a header click, the re-sorted table gets focus back on that header.
let refocus = null;
new MutationObserver(() => {
  if (!refocus || pending) return;
  const folds = [...out.querySelectorAll("details.len")];
  const scope = refocus.index >= 0 ? folds[refocus.index] : out;
  const b = scope && scope.querySelector(`button.sort[data-sort="${refocus.field}"]`);
  if (b) {
    b.focus();
    refocus = null;
  }
}).observe(out, { childList: true });

setBusy(false);
syncMode();
startWorker();
