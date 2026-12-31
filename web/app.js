import { cleanLetters, prefixList, compileFilter, FilterError, parseOdds } from "./engine.js";
import { AS_OF, setTopics, topic } from "./mechanics.js";
import { count, counting } from "./stats.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
const out = $("out");
const results = $("results");
const rhead = $("rhead");
const pop = $("pop");

const ERROR_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const WARN_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.5L15 14H1L8 1.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><line x1="8" y1="6" x2="8" y2="9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="12" r="0.75" fill="currentColor"/></svg>';
const INFO_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><line x1="8" y1="7" x2="8" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="4.7" r="0.9" fill="currentColor"/></svg>';
const CHEV = '<svg class="chev" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DOWN = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 6L8 10.5L12.5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ARROW = '<svg class="arrow" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 13V3M4 7L8 3L12 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REMOVE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const PIN = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8.5L6.5 12L13 4" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let worker = null;
let wordCount = 0;
let source = "enable"; // "game" when the local server supplies the game's list
// A local copy may have game data: hold back the download notice until that's known.
if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) document.body.dataset.source = "loading";
let attrNames = [];
let types = []; // the game's types, in TYPE_ORDER
let typesOn = new Set(); // types the Type checklist shows
let loadedText = "Loading the word list…";
let nextId = 1;
let pending = null; // { id, kind, opts, key } for a search; arrange: true to re-sort; more: true
let tab = "solve"; // the last search tab open; Game Mechanics can cover it
let mechanics = false;
let openKeys = new Map(); // combo disclosure key -> open, kept across re-renders of one search

// The result on screen for each kind of search, so tabs and modes keep theirs.
// { data, key, opts, filters, limit } or { status, error } for a message only.
const views = { single: null, multi: null, lookup: null, reroll: null };

// ---------------------------------------------------------------- usage counts

const KIND_NAMES = { multi: "multi word", single: "single word", lookup: "dictionary", reroll: "reroll" };

function countSearch(k, d, o) {
  count(`search: ${KIND_NAMES[k]}`);
  if (o.filter) count("advanced filter");
  if (k === "reroll") {
    count(`reroll goal: ${o.goal}`);
    if (o.req) count("reroll: must contain");
    if (o.prefix) count("reroll: starts with");
  }
  const none = k === "reroll" ? noAdvice(d)
    : k === "multi" ? !d.done && !d.sections.some((s) => s.count)
      : !d.count;
  if (none) count(`no results: ${KIND_NAMES[k]}`);
}

// ---------------------------------------------------------------- arrange state

const LOW_FIRST = new Set(["word", "rank"]);
const GROUPS = {
  single: [["length", "length"], ["type", "type", true], ["first", "first letter"], ["none", "nothing"]],
  multi: [["left", "letters left"], ["words", "number of words"], ["none", "nothing"]],
};
GROUPS.lookup = GROUPS.single;
const ORDERS = {
  single: [["word", "word"], ["length", "length"], ["budget", "budget", true], ["sc", "Scrabble"]],
  multi: [["rank", "fewest, longest words"], ["word", "word"], ["budget", "budget", true], ["sc", "Scrabble"], ["longest", "longest word"]],
};
ORDERS.lookup = ORDERS.single;
// Arrange settings per kind of search, kept for the session (the engine's defaults).
const ARRANGE_DEFAULTS = {
  single: { group: "length", o1: "word", d1: false, o2: "", d2: false },
  multi: { group: "left", o1: "rank", d1: false, o2: "", d2: false },
  lookup: { group: "length", o1: "word", d1: false, o2: "", d2: false },
};
const arrangement = structuredClone(ARRANGE_DEFAULTS);

function orderText(a) {
  const part = (f, d) => f + (d ? ":desc" : ":asc");
  return part(a.o1, a.d1) + (a.o2 ? "," + part(a.o2, a.d2) : "");
}

function arrangeKey(k) {
  const a = arrangement[k];
  return `${a.group}|${orderText(a)}`;
}

// [ascending label, descending label]
function dirLabels(field) {
  if (field === "word") return ["A to Z", "Z to A"];
  if (field === "rank") return ["fewest first", "most first"];
  return ["low first", "high first"];
}

const usable = (item) => !item[2] || source === "game";
const groupLabel = (k, g) => (GROUPS[k].find(([v]) => v === g) || [g, g])[1];
function fieldLabel(k, f) {
  const hit = ORDERS[k].find(([v]) => v === f);
  return hit ? hit[1] : f;
}
const sortText = (k, f, d) => f === "rank" ? (d ? "most, shortest words" : fieldLabel(k, f)) : `${fieldLabel(k, f)}, ${dirLabels(f)[d ? 1 : 0]}`;

// A column header: sort by it, or flip it if it already leads.
function sortBy(k, field) {
  const a = arrangement[k];
  if (a.o1 === field) {
    a.d1 = !a.d1;
  } else {
    a.o2 = a.o1;
    a.d2 = a.d1;
    a.o1 = field;
    a.d1 = !LOW_FIRST.has(field);
  }
  if (a.o2 === a.o1) { a.o2 = ""; a.d2 = false; }
  rearrange(k);
}

// Re-sort the results on screen. A search still running picks this up when it ends.
function rearrange(k) {
  count("sort or group");
  const v = views[k];
  render();
  if (pending || !v || !v.data || v.key === arrangeKey(k)) return;
  sendArrange(k);
}

function sendArrange(k) {
  const a = arrangement[k];
  pending = { id: nextId++, kind: k, arrange: true, key: arrangeKey(k) };
  worker.postMessage({ type: "arrange", kind: k, id: pending.id, group: a.group, order: orderText(a) });
}

// ---------------------------------------------------------------- filters

const CONDITIONS = [["has", "has it"], ["=", "="], ["!=", "≠"], [">", ">"], [">=", "≥"], ["<", "<"], ["<=", "≤"]];
const TEXT_FIELDS = ["type"];
const BUILT_IN = ["type", "budget", "length", "sc"];
let filterSeq = 0;

function fillSelect(select, items, value) {
  select.textContent = "";
  for (const [v, label] of items) select.append(new Option(label, v, false, v === value));
}

function addFilter() {
  const n = ++filterSeq;
  const row = el("div", "filter-row");
  row.dataset.n = n;

  const field = filterField(`f${n}-field`, "Field");
  const fieldSel = field.querySelector("select");
  fieldSel.dataset.tip = ""; // the field chosen
  fillSelect(fieldSel, BUILT_IN.map((f) => [f, f === "sc" ? "Scrabble" : f]), "budget");
  const scOpt = fieldSel.querySelector('option[value="sc"]');
  if (scOpt) { scOpt.title = "Scrabble score"; scOpt.setAttribute("aria-label", "Scrabble score"); }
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
    filtersChanged();
    (next ? next.querySelector("select") : $("add-filter")).focus();
  });
  row.append(field, cond, value, remove);

  fieldSel.addEventListener("change", () => syncFilter(row));
  cond.querySelector("select").addEventListener("change", () => syncFilter(row, true));
  $("filter-rows").append(row);
  syncFilter(row);
  filtersChanged();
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
// "has it"; type only takes = or ≠ and one of the game's types.
function syncFilter(row, keepCond) {
  const n = row.dataset.n;
  const field = $(`f${n}-field`).value;
  const condSel = $(`f${n}-cond`);
  const was = condSel.value;
  if (!keepCond) {
    const allowed = CONDITIONS.filter(([c]) => (BUILT_IN.includes(field) ? c !== "has" : true)
      && (TEXT_FIELDS.includes(field) ? c === "=" || c === "!=" : true));
    fillSelect(condSel, allowed, was && was !== "=" && allowed.some(([c]) => c === was) ? was : allowed.some(([c]) => c === ">=") && BUILT_IN.includes(field) ? ">=" : allowed[0][0]);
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
    fillSelect(control, types.map((k) => [k, k]), oldValue);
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
  const filter = $("expr").value.trim();
  const bad = checkExpr();
  if (bad) {
    count("filter error");
    showExprError(bad, true);
    return null;
  }
  if (source !== "game") return { has, where, filter };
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
        fieldError(`f${n}-value`, `Type a number for ${field}, not "${value}".`);
        return null;
      }
    }
    where.push(`${field}${cond}${value}`);
  }
  return { has, where, filter };
}

// Filter rows, plus one for an expression.
const filterCount = () => (source === "game" ? $("filter-rows").children.length : 0) + ($("expr").value.trim() ? 1 : 0);

// ---------------------------------------------------------------- advanced filter

// The engine's parser needs only to know that game data is there and which
// attribute names exist, so the page checks the expression as it is typed.
const stubGame = new Map();
function checkExpr() {
  const text = $("expr").value;
  try {
    compileFilter(text, source === "game" ? stubGame : null, new Set(attrNames), activeKind() === "multi");
    return null;
  } catch (e) {
    if (e instanceof FilterError) return { pos: e.pos, reason: e.reason };
    throw e;
  }
}

// CLI wording to page wording.
const pageReason = (r) => r.replace(/ \(--game\)/g, "").replace(/--multi/g, "Multi word");

// The error under the expression box: what is wrong, and a caret under the place.
function showExprError(bad, focus) {
  const box = $("expr-error"), input = $("expr");
  fitExpr();
  checkMeaning(bad);
  if (!bad) {
    box.hidden = true;
    box.textContent = "";
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    return;
  }
  const text = input.value;
  const at = Math.max(0, Math.min(bad.pos - 1, text.length));
  const from = Math.max(0, at - 24);
  const shown = text.slice(from, from + 40).replace(/\s/g, " "); // one line, so the caret lines up
  box.innerHTML = `<p class="msg">${ERROR_ICON}<span></span></p><pre class="caret" aria-hidden="true"></pre>`;
  box.querySelector("span").textContent = `Position ${bad.pos}: ${pageReason(bad.reason).replace("type, cat, budget", "type, budget")}.`;
  box.querySelector("pre").textContent = `${shown}\n${" ".repeat(at - from)}^`;
  box.hidden = false;
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "expr-error");
  if (focus) {
    const fold = input.closest("details");
    if (fold) fold.open = true;
    input.focus();
    input.setSelectionRange(at, at);
  }
}

// The Advanced filter box is as tall as its text.
function fitExpr() {
  const box = $("expr");
  if (!box.offsetWidth) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
}

// A filter that reads correctly can still do nothing useful, so the worker counts
// what each part matches. Asked once typing pauses; the answer shows under the box.
let meaning = ""; // the check on screen or asked for
let meaningTimer = null;
let readsOpen = false;
function checkMeaning(bad) {
  const text = $("expr").value.trim();
  const multi = activeKind() === "multi";
  const key = bad || !text || !wordCount ? "" : JSON.stringify([text, multi, typesOpt()]);
  if (key === meaning) return;
  meaning = key;
  clearTimeout(meaningTimer);
  $("expr-check").hidden = true;
  $("expr-check").textContent = "";
  if (key) meaningTimer = setTimeout(() => worker.postMessage({ type: "check", key, text, multi, types: typesOpt() }), 400);
}

function showMeaning(r) {
  const box = $("expr-check");
  const all = r.total.toLocaleString();
  box.append(el("p", "", r.count === null
    ? "Tests whole combos, so there is no word count."
    : `Matches ${r.count.toLocaleString()} of ${all} words.`));
  for (const text of r.notes) {
    const p = el("p", "msg");
    p.innerHTML = `${WARN_ICON}<span></span>`;
    p.lastChild.textContent = text;
    box.append(p);
  }
  if (r.outline.length > 1) {
    const d = el("details", "reads");
    d.open = readsOpen;
    d.addEventListener("toggle", () => { readsOpen = d.open; });
    const s = el("summary", "");
    s.innerHTML = `${CHEV}How it reads`;
    const ul = el("ul", "");
    for (const x of r.outline) {
      const li = el("li", "");
      li.style.setProperty("--depth", x.depth);
      li.append(el("span", x.group ? "" : "cond", x.text), el("span", "n", x.count === null ? "" : x.count.toLocaleString()));
      ul.append(li);
    }
    d.append(s, ul, el("p", "help", "The number is how many words each part matches on its own."));
    box.append(d);
  }
  box.hidden = false;
}

// The "?" buttons show or hide the help they name in aria-controls.
document.addEventListener("click", (ev) => {
  const q = ev.target.closest(".q");
  if (!q) return;
  const help = $(q.getAttribute("aria-controls"));
  help.hidden = !help.hidden;
  q.setAttribute("aria-expanded", String(!help.hidden));
});

function syncExprHelp() {
  const game = source === "game";
  const items = [
    ["Fields", `word, length, scrabble, letters${game ? ", type, budget, or any attribute" : ""}`],
    ["Compare", "= != < <= > >="],
    ["Match", `LIKE '*ing', IN (a, b), CONTAINS 'qu'${game ? ", HAS 'heal aura'" : ""}`],
    ["Combine", "AND, OR, NOT, ( )"],
    ["Example", game ? "type = tower AND budget > 40" : "length >= 6 AND word LIKE '*ing'"],
  ];
  if (activeKind() === "multi") items.push(["Combos", "One matching word is enough. ALL(...) needs every word to match; COMBO(...) tests the whole combo."]);
  const dl = el("dl", "");
  for (const [term, text] of items) dl.append(el("dt", "", term), el("dd", "", text));
  $("expr-help").replaceChildren(dl);
  $("expr").placeholder = game ? "e.g. type = tower AND budget > 40" : "e.g. length >= 6";
  showExprError(checkExpr());
}

// "Advanced edit": the rows become one expression. One-way: Back to rows works
// until the text is edited, and the first edit asks first.
let savedRows = null; // { rows: [elements], text } while Back to rows is offered

const KEYWORDS = new Set(["and", "or", "not", "like", "in", "contains", "has", "all", "combo"]);
// Filter text is always written with single quotes, unless it holds one itself.
const quoted = (s) => (s.includes("'") ? `"${s.replace(/"/g, "")}"` : `'${s}'`);
const nameTok = (n) => (/^[a-z_][a-z0-9_]*$/i.test(n) && !KEYWORDS.has(n.toLowerCase()) ? n : quoted(n));

function rowsAsText() {
  const parts = [];
  for (const row of $("filter-rows").children) {
    const n = row.dataset.n;
    const field = $(`f${n}-field`).value;
    const cond = $(`f${n}-cond`).value;
    const value = $(`f${n}-value`).value.trim();
    if (cond === "has") { parts.push(`HAS ${quoted(field)}`); continue; }
    const name = field === "sc" ? "scrabble" : nameTok(field);
    if (TEXT_FIELDS.includes(field)) { parts.push(`${name} ${cond} ${quoted(value)}`); continue; }
    const x = Number(value.replace(/_/g, ""));
    if (!value || !isNumber(value) || !Number.isFinite(x)) {
      fieldError(`f${n}-value`, "Type a number to use Advanced edit.");
      return null;
    }
    parts.push(`${name} ${cond} ${x}`);
  }
  return parts.join(" AND ");
}

function editAsText() {
  clearFieldErrors();
  const rows = rowsAsText();
  if (rows === null) return;
  const text = $("expr").value.trim();
  savedRows = { rows: [...$("filter-rows").children], text: $("expr").value };
  $("filter-rows").textContent = "";
  $("expr").value = text ? `(${text}) AND ${rows}` : rows;
  syncFilterButtons();
  countChanged();
  syncHeadTools();
  showExprError(checkExpr());
  $("expr").focus();
}

function backToRows() {
  if (!savedRows) return;
  $("filter-rows").append(...savedRows.rows);
  $("expr").value = savedRows.text;
  savedRows = null;
  exprOpen = false; // syncFilterButtons opens it again if it holds text
  syncFilterButtons();
  countChanged();
  syncHeadTools();
  showExprError(checkExpr());
  $("add-filter").focus();
}

// With game data the Advanced filter box stays shut until asked for or filled.
let exprOpen = false;
function syncFilterButtons() {
  $("edit-text").hidden = Boolean(savedRows) || !$("filter-rows").children.length;
  $("back-rows").hidden = !savedRows;
  if ($("expr").value.trim()) exprOpen = true;
  const box = document.querySelector(".expr-field");
  box.hidden = source === "game" && !exprOpen;
  $("open-expr").hidden = !box.hidden || Boolean($("filter-rows").children.length);
}

function clearRows() {
  savedRows = null;
  $("filter-rows").textContent = "";
}

function clearExpr() {
  savedRows = null;
  $("expr").value = "";
  exprOpen = false;
  showExprError(null);
}

// After any filter edit: buttons, counts and the "Stale results" notice.
function filtersChanged() {
  $("every-note").hidden = goal() !== "every" || !filterCount();
  syncFilterButtons();
  countChanged();
  syncHeadTools();
}

// The one Filter fieldset lives in the active tab's card, or in the results' Filter menu.
function homeFilters() {
  const home = document.querySelector(`.filter-home[data-home="${tab}"]`);
  if (home && $("filters").parentElement !== home) home.append($("filters"));
  $("filter-help").textContent = {
    multi: "Keep combos where at least one word matches every filter.",
    reroll: "",
  }[activeKind()] ?? "Keep words that match every filter.";
  $("filter-help").hidden = !$("filter-help").textContent;
  syncExprHelp();
}

// ---------------------------------------------------------------- worker

function startWorker() {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = onMessage;
  worker.onerror = () => showError("The search stopped with an error. Reload the page and try again.");
}

function restart() {
  worker.terminate();
  pending = null;
  hideRemains();
  if ($("expr-check").hidden) meaning = ""; // asked but never answered: ask again
  for (const [key, best] of bests) if (best === undefined) bests.delete(key); // never answered
  startWorker();
}

const mode = () => document.querySelector('input[name="mode"]:checked').value;
const activeKind = () => (tab === "solve" ? mode() : tab);
const formOf = (t) => $(`form-${t}`);

function num(id, fallback) {
  const v = parseInt($(id).value, 10);
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, low, high) {
  return Math.min(high, Math.max(low, v));
}

function typesOpt() {
  return source === "game" && typesOn.size < types.length ? [...typesOn] : "";
}

function readOpts(k) {
  const a = arrangement[k];
  const base = { group: a.group, order: orderText(a), types: typesOpt() };
  if (k === "lookup") return { ...base, lookup: $("pattern").value };
  return {
    ...base,
    letters: $("letters").value,
    min: clamp(num("min", 3), 1, 15),
    blanks: clamp(num("blanks", 0), 0, 5),
    // Must contain letters is a single-word option; it is hidden in multi mode.
    req: k === "single" ? $("req").value : "",
    prefix: k === "single" ? $("prefix").value : "",
    contains: k === "multi" ? $("contains").value : "",
    containsMode: $("contains-mode").value,
    maxWords: clamp(num("maxWords", 3), 1, 8),
    include: $("include").value,
    starts: $("starts").value,
    near: num("near", 0),
    top: num("top", 25),
  };
}

// What the form asks for now; a view made from a different one says so.
function formKey(k) {
  const rows = [...$("filter-rows").children].map((r) => [...r.querySelectorAll("select, input")].map((c) => c.value))
    .filter((r) => r[1] === "has" || r[2].trim());
  const filter = [rows, $("expr").value.trim()];
  if (k === "reroll") return JSON.stringify([rackLetters(), goal(), num("rerolls", 1), num("trials", 200), typesOpt(), rerollReq(), rerollPrefix(), goal() === "every" ? "" : filter]);
  const { group, order, types: t, ...o } = readOpts(k);
  if ("letters" in o) o.letters = [...cleanLetters(o.letters)].sort().join("");
  return JSON.stringify([o, filter]);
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

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

// A message in place of results, for the kind of search it belongs to.
function setView(k, status, error = false) {
  views[k] = { status, error };
  if (k === activeKind()) render();
}

function showError(text) {
  setBusy(false);
  setView(activeKind(), text, true);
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
  else if (id === "add-filter") input.closest(".filter-btns").after(msg);
  else input.closest(".field").insertBefore(msg, input.closest(".field").querySelector(".tiles, .rack"));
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
  const top = results.getBoundingClientRect().top;
  if (top > window.innerHeight * 0.6) {
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    results.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }
}

function setBusy(on) {
  results.setAttribute("aria-busy", String(on));
  for (const t of ["solve", "lookup", "reroll"]) {
    formOf(t).querySelector(".stop").hidden = !on || t !== tab;
    $(`go-${t}`).disabled = on || !wordCount;
  }
}

// Pool tiles under the letters field.
function renderTiles() {
  drawTiles($("tiles"), cleanLetters($("letters").value));
}

function drawTiles(tiles, letters) {
  tiles.textContent = "";
  const counts = {};
  for (const ch of letters) counts[ch] = (counts[ch] || 0) + 1;
  for (const ch of Object.keys(counts).sort()) {
    const t = el("span", "tile", ch);
    if (counts[ch] > 1) t.append(el("sub", "", String(counts[ch])));
    tiles.append(t);
  }
  if (letters.length) tiles.append(el("span", "tile-count", `${letters.length} letters`));
}

// ---------------------------------------------------------------- searching

function run(k = activeKind(), keep = false) {
  clearFieldErrors();
  if (!keep) dropPlace();
  if (k === "reroll") return runReroll();
  const opts = readOpts(k);
  if (k !== "lookup" && !cleanLetters(opts.letters)) {
    fieldError("letters", "Type some letters first.");
    views[k] = null;
    render();
    return;
  }
  const filters = readFilters();
  if (!filters) return;
  Object.assign(opts, filters);
  if (pending) restart();
  pending = { id: nextId++, kind: k, opts, key: arrangeKey(k), filters: formKey(k) };
  openKeys = new Map();
  setBusy(true);
  setView(k, "Searching…");
  worker.postMessage({ type: "search", id: pending.id, kind: k, opts, limit: 500 });
}

// Show more on combos searches again: stay where the reader was.
let keepY = null;
function dropPlace() {
  keepY = null;
  out.style.minHeight = "";
}
let moreFrom = -1; // after Show more: focus goes to the first new row
function showMore() {
  const k = activeKind();
  const v = views[k];
  if (pending || !v || !v.data) return;
  pending = { id: nextId++, kind: k, more: true, key: v.key, limit: v.limit + 500 };
  moreFrom = v.data.shown;
  focusStatus();
  setBusy(true);
  worker.postMessage({ type: "more", kind: k, id: pending.id, limit: pending.limit });
}

function onMessage({ data }) {
  if (data.type === "ready") {
    // A worker restarted by Stop also sends "ready": keep the status and busy state then.
    const first = !wordCount;
    wordCount = data.count;
    if (first) {
      source = data.source;
      attrNames = data.attrs;
      types = data.types;
      typesOn = new Set(types);
      document.body.dataset.source = source;
      syncExprHelp();
      loadedText = source === "game"
        ? `${wordCount.toLocaleString()} words loaded from Towers of Babble, plus ${data.held.toLocaleString()} cursed or blocked. Type your letters to start.`
        : `${wordCount.toLocaleString()} words loaded (ENABLE list). Type your letters to start.`;
      defaultGoal();
      countChanged();
      syncFilterButtons();
      render();
      if (source === "game") loadMechanics();
    }
    setBusy(Boolean(pending));
    checkMeaning(checkExpr());
    return;
  }
  if (data.type === "load-failed") {
    loadedText = `Couldn't load the word list (${data.message}). Reload the page to try again.`;
    render();
    statusEl.classList.add("error");
    for (const t of ["solve", "lookup", "reroll"]) $(`go-${t}`).disabled = true;
    return;
  }
  if (data.type === "check") {
    if (data.key === meaning && data.result && $("expr-check").hidden) showMeaning(data.result);
    return;
  }
  if (data.type === "remains") {
    bests.set(data.key, data.best);
    if (hovered && hovered.key === data.key) drawRemains();
    return;
  }
  if (!pending || data.id !== pending.id) return;
  if (data.type === "progress") {
    const before = Math.round((pending.progress || 0) * 100);
    pending.progress = data.done / data.of;
    if (activeKind() === "reroll" && Math.round(pending.progress * 100) !== before) render();
    return;
  }
  const job = pending;
  pending = null;
  setBusy(false);
  const k = job.kind;

  if (data.type === "no-result") {
    // The worker was restarted (Stop) and no longer has this search: run it again.
    if (views[k] && views[k].opts) {
      views[k] = null;
      if (k === activeKind()) {
        run(k);
        if (pending) pending.again = true;
      }
    }
    return;
  }
  if (data.type === "usage") {
    usageError(data, job);
    return;
  }
  if (data.type === "failed") {
    setView(k, `The search failed: ${data.message}`, true);
    return;
  }
  // Without a prototype, so info["constructor"] is only ever a word's details.
  if (data.info) data.info = Object.assign(Object.create(null), data.info);
  const prev = views[k];
  views[k] = job.arrange || job.more
    ? { ...prev, data, key: job.key, limit: job.limit || prev.limit }
    : { data, key: job.key, opts: job.opts, filters: job.filters, limit: 500 };
  if (k === activeKind()) {
    render();
    if (keepY !== null) { window.scrollTo({ top: keepY, behavior: "instant" }); focusStatus(); }
    else if (!job.arrange && !job.more) revealResults();
    dropPlace();
  }
  if (!job.arrange && !job.more && !job.again) countSearch(k, data, job.opts);
  // Arrange changed while this was running: apply it now.
  if (k !== "reroll" && views[k].key !== arrangeKey(k)) sendArrange(k);
}

// Usage errors from the engine, shown under the control that caused them.
function usageError({ code, message, pos, reason }, job) {
  const k = job.kind;
  if (!job.arrange && !job.more) views[k] = null;
  render();
  if (code === "top") {
    fieldError("top", "Choose 1 or more combos per section.");
    return;
  }
  if (code === "filter") {
    if (!$("filters").isConnected || $("filters").closest("[hidden]")) homeFilters();
    showExprError({ pos: pos || 1, reason: reason || message }, true);
    return;
  }
  if (k === "reroll") {
    if (code === "reroll-empty") { fieldError("rack", "Type some letters first."); return; }
    if (code === "rerolls") { fieldError("rerolls", "Choose 1 to 8 rerolls."); return; }
    if (code === "trials") { fieldError("trials", "Choose 1 or more trials."); return; }
    if (code === "goal-filter") { fieldError("add-filter", "Add a filter for this goal, or pick another goal."); return; }
  }
  if (code === "include-unbuildable" || code === "include-max-words") {
    const word = cleanLetters(job.opts.include);
    fieldError("include", code === "include-unbuildable"
      ? `"${word}" can't be made from these letters. Change the word or add letters.`
      : `"${word}" uses every word slot. Raise Max words, or clear this field.`);
    return;
  }
  // Filter errors the page's own checks should catch first. The engine's
  // message names the field (and value), which finds the row it came from.
  const filterMsg = filterError(code, message);
  if (filterMsg) {
    fieldError(filterMsg.id, filterMsg.text);
    return;
  }
  setView(k, message, true);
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
  if (code === "where-number") return { id: `f${n}-value`, text: `Type a number for ${row.field}, not "${row.value}".` };
  if (code === "where-syntax") return { id: `f${n}-value`, text: "Type a number, or remove this filter." };
  if (code === "where-text-op") return { id: `f${n}-cond`, text: `${row.field} can only use = or ≠.` };
  if (code === "has-unknown" || code === "where-unknown") return { id: `f${n}-field`, text: `No word has an attribute called ${row.field}.` };
  return null;
}

// ---------------------------------------------------------------- rendering

const details = () => source === "game" && $("show-details").checked;
// A list result with at least one word or combo on screen.
const listed = (d) => (d.kind === "multi"
  ? d.done !== null || d.sections.some((s) => s.count)
  : d.count > 0);

// Draws the active tab's view: status line, header block and results.
function render() {
  const keep = focusKey();
  draw();
  if (moreFrom >= 0 && !pending) {
    const items = out.querySelectorAll('.words > span, [role="table"] > .row');
    const first = items[moreFrom];
    moreFrom = -1;
    if (first) {
      first.tabIndex = -1;
      first.focus();
    }
  }
  if (keep) {
    const b = rhead.querySelector(keep) || $("colhead").querySelector(keep);
    if (b && document.activeElement !== b) b.focus();
  }
}

// The header control that has focus, as a selector that finds its rebuilt twin.
function focusKey() {
  const f = document.activeElement;
  if (!f || !(rhead.contains(f) || $("colhead").contains(f)) || f.tagName !== "BUTTON") return null;
  if (f.dataset.sort) return `button[data-sort="${CSS.escape(f.dataset.sort)}"]`;
  if (f.dataset.menu) return `button.${f.classList[0]}[data-menu="${f.dataset.menu}"]`;
  return null;
}

function draw() {
  hideRemains();
  const k = activeKind();
  const v = views[k];
  rhead.append($("colhead")); // back from the results (narrow screens), before they are cleared
  out.textContent = "";
  $("actions").textContent = "";
  $("actions").hidden = true;
  for (const w of rhead.querySelectorAll(".warn")) w.remove();
  statusEl.className = "status";
  const list = v && v.data && k !== "reroll" && listed(v.data);
  rhead.classList.toggle("live", Boolean(list));
  rhead.classList.toggle("result", Boolean(v && v.data && k === "reroll"));
  $("rtools").hidden = !list;
  $("sentence").hidden = !list;
  $("colhead").hidden = true;

  if (!v || !v.data) {
    if (v && v.error) {
      statusEl.className = "status error";
      statusEl.innerHTML = `${ERROR_ICON}<span></span>`;
      statusEl.lastChild.textContent = v.status;
    } else {
      statusEl.textContent = v ? v.status : loadedText;
    }
    if (k === "reroll" && pending && pending.kind === "reroll") {
      statusEl.textContent = rerollStatus();
      out.append(progressBar(pending.progress || 0));
    }
    syncHeadTools();
    stickyTop();
    reanchorPop();
    return;
  }
  const d = v.data;
  if (k === "reroll") {
    renderReroll(d);
  } else {
    if (d.kind === "multi") renderMulti(d, v.opts);
    else renderWords(d, k);
    if (d.warning) addWarning(d.warning.replace(/^Must contain letters:/, "Must contain:"));
    if (list) {
      renderSentence(k, d);
      renderColhead(k);
      renderExtras(d);
    }
  }
  syncHeadTools();
  stickyTop();
  reanchorPop();
}

function setStatus(text) {
  statusEl.textContent = text;
}

// A warning under the status: an icon and its text.
function addWarning(text) {
  const w = el("p", "warn");
  w.innerHTML = `${WARN_ICON}<span></span>`;
  w.lastChild.textContent = text;
  statusEl.after(w);
}

// Focus the status line: used when the button that had focus is drawn away.
function focusStatus() {
  statusEl.tabIndex = -1;
  statusEl.focus({ preventScroll: true });
}

function action(label, primary, onClick) {
  const b = el("button", primary ? "primary" : "secondary", label);
  b.type = "button";
  // onClick returns "stay" when it has moved focus itself.
  b.addEventListener("click", () => { if (onClick() !== "stay") focusStatus(); });
  $("actions").append(b);
  $("actions").hidden = false;
}

function switchTo(m) {
  document.querySelector(`input[name="mode"][value="${m}"]`).checked = true;
  switchMode();
}

// Results the form no longer matches say so; Filter shows how many are set.
function syncHeadTools() {
  const v = views[activeKind()];
  const stale = Boolean(v && v.data && v.filters !== formKey(activeKind()));
  $("stale").hidden = !stale;
  const n = filterCount() - [...$("filter-rows").children].filter((r) => { const [, c, x] = r.querySelectorAll("select, input"); return c.value !== "has" && !x.value.trim(); }).length;
  $("filter-n").hidden = !n;
  $("filter-n").textContent = n;
  $("filter-btn").setAttribute("aria-label", n ? `Filter, ${n} set` : "Filter");
  // Narrow game lists: the Type column header scrolls away, so its checklist is here too.
  const list = v && v.data && activeKind() !== "reroll" && listed(v.data);
  $("types-btn").hidden = !(list && source === "game" && narrow.matches && types.length > 1);
}

// The sentence under the title: each bold part opens a menu that changes it.
function renderSentence(k, d) {
  const a = arrangement[k];
  const p = $("sentence");
  p.textContent = "";
  const clause = (text, menu, label) => {
    const b = el("button", "clause", text);
    b.type = "button";
    b.dataset.menu = menu;
    b.setAttribute("aria-haspopup", "dialog");
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-label", `${label}: ${text}`);
    return b;
  };
  p.append("Group by ", clause(groupLabel(k, a.group), "group", "Group by"), ", sort by ",
    clause(sortText(k, a.o1, a.d1), "sort1", "Sort by"), ", then by ",
    clause(a.o2 ? sortText(k, a.o2, a.d2) : "nothing", "sort2", "Then by"), ".");
  if (typesOpt()) {
    p.append(" Showing ", clause(typesText(), "types", "Types shown"), ".");
  }
  if (d.kind === "multi" && d.capped) {
    if (a.o1 !== "rank") out.prepend(el("p", "help cap-note", "Sorting applies to the combos shown."));
    const next = [...$("top").options].map((o) => Number(o.value)).find((x) => x > Number(views[k].opts.top));
    if (next) {
      const p = el("div", "more-row");
      const b = el("button", "secondary", "Show more");
      b.type = "button";
      b.addEventListener("click", () => {
        $("top").value = String(next);
        countChanged();
        keepY = window.scrollY;
        out.style.minHeight = `${out.offsetHeight}px`;
        run("multi", true);
      });
      p.append(b);
      out.append(p);
    }
  }
}

// Combos grouped by letters left use the same letters, so they all score the same.
const comboScores = () => arrangement.multi.group !== "left";

// Columns for each kind of list; the same classes lay out the header row and every row.
function columns(k) {
  const game = source === "game";
  if (k === "multi") {
    return game
      ? { cls: "g-combos", cols: [["w", "Combo", "word"], ["type", "Type", "types"], ["budget", "Budget", "budget"], ["fx", "Effect"]] }
      : { cls: "e-combos", cols: [["w", "Combo", "word"], ["len", "Longest", "longest"], ...(comboScores() ? [["sc", "Scrabble", "sc"]] : [])] };
  }
  return game
    ? { cls: "g-words", cols: [["w", "Word", "word"], ["type", "Type", "types"], ["budget", "Budget", "budget"], ["sc", "Scrabble", "sc"], ["fx", "Effect"]] }
    : { cls: "e-words", cols: [["w", "Word", "word"], ["len", "Length", "length"], ["sc", "Scrabble", "sc"]] };
}

function renderColhead(k) {
  const h = $("colhead");
  if (source === "game" && !details()) return; // a plain word list has no columns
  const a = arrangement[k];
  const { cls, cols } = columns(k);
  h.className = `colhead ${cls}`;
  h.textContent = "";
  for (const [c, label, field] of cols) {
    const cell = el("div", `c-${c}`);
    if (field === "types") {
      const b = el("button", "typebtn");
      b.type = "button";
      b.dataset.menu = "types";
      b.setAttribute("aria-haspopup", "dialog");
      b.setAttribute("aria-expanded", "false");
      b.innerHTML = `${label} ${DOWN}`;
      b.setAttribute("aria-label", typesOn.size < types.length ? `Type: showing ${[...typesOn].join(", ")}` : "Type: showing all");
      cell.append(b);
    } else if (field) {
      const lead = a.o1 === field, then = a.o2 === field;
      const b = el("button", "sort" + (lead ? " sorted" : then ? " then" : ""));
      b.type = "button";
      b.dataset.sort = field;
      const dir = lead ? a.d1 : then ? a.d2 : !LOW_FIRST.has(field);
      const text = field === "sc" ? '<span class="lab-long">Scrabble</span><span class="lab-short">Sc</span>' : esc(label);
      b.innerHTML = `${text} <span class="${dir ? "down" : "up"}">${ARROW}</span>${then ? '<span class="rank2" aria-hidden="true">2</span>' : ""}`;
      const name = field === "sc" ? "Scrabble score" : label;
      if (field === "sc") b.title = "Scrabble score";
      else b.dataset.tip = field;
      b.setAttribute("aria-label", lead
        ? `${name}, sorted ${dirLabels(field)[a.d1 ? 1 : 0]}. Select to reverse.`
        : then ? `${name}, then by ${dirLabels(field)[a.d2 ? 1 : 0]}. Select to sort by ${name} first.`
          : `Sort by ${name}`);
      cell.append(b);
    } else {
      cell.textContent = label;
    }
    if (["budget", "sc", "len"].includes(c)) cell.classList.add("num");
    h.append(cell);
  }
  h.hidden = false;
}

// A screen-reader header row for one group's table (the visible one is the sticky header).
function srHeader(k) {
  const { cols } = columns(k);
  const r = el("div", "sr-only");
  r.setAttribute("role", "row");
  for (const [, label, field] of cols) {
    const c = el("span", "", field === "sc" ? "Scrabble score" : label);
    c.setAttribute("role", "columnheader");
    r.append(c);
  }
  return r;
}

const cell = (c, html, num) => `<span role="cell" class="c-${c}${num ? " num" : ""}">${html}</span>`;

// An effect line as HTML, each stat name in it set up for a hover note.
let statNames = null;
function effectHtml(text) {
  statNames ||= new RegExp(`(?<![a-z-])(?:${[...attrNames].sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z-])`, "g");
  return attrNames.length ? esc(text).replace(statNames, (n) => `<span data-tip="${n}">${n}</span>`) : esc(text);
}

function wordRow(w, info, cls) {
  const i = info[w];
  if (cls === "e-words") {
    return `<div role="row" class="row ${cls}">${cell("w", w)}${cell("len", w.length, true)}${cell("sc", scOf(w), true)}</div>`;
  }
  if (!i) return `<div role="row" class="row ${cls}">${cell("w", w)}${cell("type", "")}${cell("budget", "", true)}${cell("sc", "", true)}${cell("fx", "Not in the game's list.")}</div>`;
  return `<div role="row" class="row ${cls}">${cell("w", w)}${cell("type", esc(i.type))}${cell("budget", esc(i.budget), true)}${cls === "g-combos" ? "" : cell("sc", i.sc, true)}${cell("fx", effectHtml(i.effect))}</div>`;
}

const SC = { a: 1, b: 3, c: 3, d: 2, e: 1, f: 4, g: 2, h: 4, i: 1, j: 8, k: 5, l: 1, m: 3, n: 1, o: 1, p: 3, q: 10, r: 1, s: 1, t: 1, u: 1, v: 4, w: 4, x: 8, y: 4, z: 10 };
const scOf = (w) => [...w].reduce((s, c) => s + (SC[c] || 0), 0);

// One group of word rows as a table, under a sticky heading.
function wordGroup(k, heading, words, total, info) {
  const sec = el("section", "grp");
  if (heading !== null) {
    const h = el("h3", "sec-h", `${heading} `);
    h.append(el("small", "", plural(total, "word")));
    h.title = h.textContent;
    sec.append(h);
  }
  if (source === "game" && !details()) {
    const box = el("div", "words");
    box.innerHTML = words.map((w) => `<span>${w}</span>`).join("");
    sec.append(box);
    return sec;
  }
  const { cls } = columns(k);
  const t = el("div", "rows");
  t.setAttribute("role", "table");
  t.setAttribute("aria-label", heading === null ? "Results" : heading);
  t.append(srHeader(k));
  t.insertAdjacentHTML("beforeend", words.map((w) => wordRow(w, info, cls)).join(""));
  sec.append(t);
  return sec;
}

// "towers and mods": the types the checklist shows.
const typesText = (on = [...typesOn]) => types.filter((x) => on.includes(x)).map((x) => `${x}s`).join(" and ");

// The settings that can rule every result out, as this search used them:
// [{ name, text, clear }]. Cleared ones go back to their defaults.
function narrowing(k, o) {
  const list = [];
  const field = (id, name, text) => list.push({ name, text, clear: () => { $(id).value = $(id).defaultValue; } });
  if (k !== "lookup") {
    if (o.min > Number($("min").defaultValue)) field("min", "Min length", `Min length ${o.min}`);
    if (k === "multi" && o.maxWords < Number($("maxWords").defaultValue)) field("maxWords", "Max words", `Max words ${o.maxWords}`);
    for (const [id, name] of [["req", "Must contain"], ["prefix", "Starts with"], ["include", "Must include"], ["starts", "First letters"], ["contains", "Must contain"]]) {
      const text = document.querySelector(`#${id}`).closest(k === "multi" ? ".multi-only" : ".single-only")
        && (id === "prefix" ? prefixList(o[id]).join(", ") : cleanLetters(o[id]));
      if (text) field(id, name, `${name} "${text}"`);
    }
  }
  const rows = o.has.length + o.where.length;
  if (rows) {
    list.push({ name: rows === 1 ? "filter" : "filters", text: plural(rows, "filter"), clear: clearRows });
  }
  if (o.filter) {
    list.push({ name: "Advanced filter", text: "Advanced filter", clear: clearExpr });
  }
  return list;
}

function clearAction(k, list, primary) {
  action(`Clear ${list.length === 1 ? list[0].name : "all"}`, primary, () => {
    for (const x of list) x.clear();
    syncContains();
    filtersChanged();
    run(k);
    return pending ? "" : "stay"; // not running: an error has the focus
  });
}

// Nothing found: name the settings that narrowed the search, with buttons to undo them.
// Returns true when there were any; hint is for when there were none.
function explainEmpty(k, base, hint, primary = true) {
  const list = narrowing(k, views[k].opts);
  const off = Boolean(typesOpt());
  const parts = [base];
  if (list.length) parts.push(`Set: ${list.map((x) => x.text).join(", ")}.`);
  if (off) parts.push(`Showing ${typesText()} only.`);
  if (parts.length === 1 && hint) parts.push(hint);
  setStatus(parts.join(" "));
  if (off) {
    action("Show all types", true, () => {
      typesOn = new Set(types);
      typesChanged();
    });
  }
  if (list.length) clearAction(k, list, primary && !off);
  return off || list.length > 0;
}

// Dictionary found only cursed or blocked words: say so, list the ones Show has on,
// and offer the rest.
function lookupEmpty(d) {
  const held = ["cursed", "blocked"].filter((cat) => d[cat] && d[cat].length);
  const total = held.reduce((n, cat) => n + d[cat].length, 0);
  const what = held.map((cat) => `${d[cat].length.toLocaleString()} ${cat}`).join(" and ");
  const base = `No words match ${d.pattern || "*"}${total ? `, but ${what} ${total === 1 ? "word does" : "words do"}` : ""}.`;
  const offered = explainEmpty("lookup", base, total ? "" : "Check the pattern.");
  const hidden = held.filter((cat) => !$(`show-${cat}`).checked);
  if (hidden.length) {
    action(`Show ${hidden.join(" and ")} words`, !offered, () => {
      for (const cat of hidden) $(`show-${cat}`).checked = true;
      render();
    });
  }
  renderExtras(d, false);
}

function renderWords(d, k) {
  const n = d.count;
  if (!n) {
    if (k === "lookup") {
      lookupEmpty(d);
    } else {
      explainEmpty(k, `No words found in ${d.letters.length} letters.`, "Try a lower Min length or a blank tile.");
      action("Try Multi word", false, () => switchTo("multi"));
    }
    return;
  }
  setStatus(k === "lookup"
    ? `${plural(n, "word")}${d.pattern ? ` ${n === 1 ? "matches" : "match"} ${d.pattern}` : ""}.`
    : `${plural(n, "word")} from ${d.letters.length} letters.`);
  for (const g of d.groups) out.append(wordGroup(k, g.heading, g.words, g.total, d.info));
  if (d.shown < n) {
    const p = el("div", "more-row");
    p.append(el("p", "help", `Showing ${d.shown.toLocaleString()} of ${n.toLocaleString()}.`));
    const b = el("button", "secondary", `Show ${Math.min(500, n - d.shown).toLocaleString()} more`);
    b.type = "button";
    b.addEventListener("click", showMore);
    p.append(b);
    out.append(p);
  }
}

// The combo's longest word (ties: higher budget) supplies its effect.
function longestOf(ws, info) {
  const b = (w) => (info[w] ? Number(info[w].budget) : -Infinity);
  return ws.slice().sort((x, y) => y.length - x.length || b(y) - b(x))[0];
}

function leftTiles(left) {
  if (!left) return "";
  return `<span class="left">left ${[...left].map((ch) => `<span class="tile mini">${ch}</span>`).join("")}</span>`;
}

// One column of a combo row. The rows are list items, not a table, so each value carries its name.
const part = (c, html, name, num) => `<span class="c-${c}${num ? " num" : ""}">${name && html !== "" ? `<span class="sr-only">${name} </span>` : ""}${html}</span>`;

function comboItem(c, info) {
  const li = el("li");
  const words = c.words.join(" ");
  if (source !== "game") {
    const longest = Math.max(...c.words.map((w) => w.length));
    li.innerHTML = `<div class="row e-combos">${part("w", `<span class="cw">${words}</span>${leftTiles(c.left)}`)}${part("len", longest, "Longest", true)}${comboScores() ? part("sc", c.words.reduce((s, w) => s + scOf(w), 0), "Scrabble score", true) : ""}</div>`;
    return li;
  }
  if (!details()) {
    li.className = "plain";
    li.innerHTML = `<span class="cw">${words}</span>${leftTiles(c.left)}`;
    return li;
  }
  const L = longestOf(c.words, info);
  const i = info[L];
  const kinds = c.words.map((w) => (info[w] ? info[w].type : "")).filter(Boolean); // one per word, in order
  const budget = Math.round(c.words.reduce((s, w) => s + (info[w] ? Number(info[w].budget) : 0), 0) * 10) / 10;
  const d = el("details", "crow");
  const s = el("summary", "row g-combos");
  s.innerHTML = part("w", `${CHEV}<span class="cw">${words}</span>${leftTiles(c.left)}`)
    + part("type", esc(kinds.join(", ")), kinds.length > 1 ? "Types" : "Type")
    + part("budget", budget, "Budget", true)
    + part("fx", i ? `${esc(L)}: ${effectHtml(i.effect)}` : "", "Effect");
  d.append(s);
  const key = `${words}|${c.left}`;
  const fill = () => {
    if (d.dataset.filled) return;
    d.dataset.filled = "1";
    const t = el("div", "sub rows");
    t.setAttribute("role", "table");
    t.setAttribute("aria-label", `Words in ${words}`);
    t.append(srHeader("multi"));
    t.insertAdjacentHTML("beforeend", c.words.map((w) => wordRow(w, info, "g-combos")).join(""));
    d.append(t);
  };
  if (openKeys.get(key)) { d.open = true; fill(); }
  d.addEventListener("toggle", () => {
    openKeys.set(key, d.open);
    if (d.open) fill();
  });
  li.append(d);
  return li;
}

// short: the heading's distinguishing part first, shown instead on narrow screens.
function comboGroup(heading, combos, info, empty, short) {
  const sec = el("section", "grp");
  if (heading) {
    const h = el("h3", "sec-h");
    const count = empty ? "" : plural(combos.length, "combo");
    if (short) {
      h.append(el("span", "h-long", `${heading} `), el("span", "h-short", `${short} `));
      h.setAttribute("aria-label", count ? `${heading}, ${count}` : heading);
    } else {
      h.append(`${heading} `);
    }
    if (count) h.append(el("small", "", count));
    h.title = count ? `${heading} · ${count}` : heading;
    sec.append(h);
  }
  if (empty) {
    sec.append(el("p", "none", "None."));
    return sec;
  }
  const ul = el("ul", "rows combos");
  for (const c of combos) ul.append(comboItem(c, info));
  sec.append(ul);
  return sec;
}

function renderMulti(d, opts) {
  const { info } = d;
  if (d.done !== null && d.done !== undefined) {
    setStatus("1 combo found.");
    out.append(comboGroup(null, [{ words: [d.done], left: "" }], info));
    return;
  }
  const n = d.letters.length;
  const sections = d.near > 0;
  let total = 0;
  for (const sec of d.sections) {
    total += sec.count;
    const label = sections ? (sec.left === 0 ? `All ${n} letters used` : `${n - sec.left} of ${n} letters used`) : null;
    if (sections && !sec.count) {
      out.append(comboGroup(label, [], info, true));
      continue;
    }
    for (const g of sec.groups) {
      const heading = [label, g.heading].filter(Boolean).join(" · ") || null;
      const short = !sections ? null
        : g.heading ? `${n - sec.left}/${n} · ${g.heading}`
          : sec.left === 0 ? `All ${n} used` : `${n - sec.left}/${n} used`;
      out.append(comboGroup(heading, g.combos, info, false, short));
    }
  }
  if (total) {
    const per = sections ? " per section" : "";
    setStatus(d.capped ? `Top ${opts.top} combos${per}.` : `${plural(total, "combo")} found.`);
    return;
  }
  out.textContent = "";
  if (d.containsWarning) {
    setStatus(d.containsWarning.replace(/^Contains letters:/, "Must contain:"));
    action("Edit letters", true, () => {
      $("more").open = true;
      $("contains").focus();
      $("contains").select();
      return "stay";
    });
    return;
  }
  const missing = [...new Set(cleanLetters(opts.starts))].filter((c) => !d.letters.includes(c));
  if (missing.length) {
    setStatus(`No combos found: ${missing.join(", ")} isn't in your letters, so no word can start with it.`);
    clearAction("multi", narrowing("multi", opts).filter((x) => x.name === "First letters"), true);
    return;
  }
  const typesOff = Boolean(typesOpt());
  const offered = explainEmpty("multi", d.near
    ? `No combos use all ${n} letters, or leave up to ${d.near} over.`
    : `No combos use all ${n} letters.`, "", !d.suggestion);
  if (d.suggestion) {
    const s = d.suggestion;
    action(`Allow up to ${s.near} left over (${s.capped ? "at least " : ""}${plural(s.count, "combo")})`, !typesOff, () => {
      $("near").value = String(s.near);
      countChanged();
      run("multi");
    });
  } else {
    const hint = el("p", "help", "Raise Max words or lower Min length.");
    out.append(hint);
  }
  action("Try Single word", !d.suggestion && !offered, () => switchTo("single"));
}

// Cursed, then blocked: the game's words that fit but are left out of the results.
// Only drawn when the view lists at least one result.
function renderExtras(d, notes = true) {
  if (source !== "game") return;
  for (const [cat, name] of [["cursed", "Cursed"], ["blocked", "Blocked"]]) {
    const ws = d[cat];
    if (!ws || !ws.length) continue;
    const count = plural(ws.length, "word");
    if (!$(`show-${cat}`).checked) {
      if (notes) out.append(el("p", "hidden-note", `${count.replace("word", `${cat} word`)} hidden. Turn on ${name} under Show to list them.`));
      continue;
    }
    const sec = el("section", "extra");
    const h = el("h2", "", `${name} words `);
    h.id = `${cat}-h`;
    h.append(el("small", "", count));
    sec.setAttribute("aria-labelledby", h.id);
    sec.append(h, el("p", "help", `${name} in the game. Left out of the results above.`));
    if (d.kind !== "multi" && details()) {
      const t = el("div", "rows");
      t.setAttribute("role", "table");
      t.setAttribute("aria-labelledby", h.id);
      t.append(srHeader("single"));
      t.insertAdjacentHTML("beforeend", ws.map((w) => wordRow(w, d.info, "g-words")).join(""));
      sec.append(t);
    } else {
      const box = el("div", "words");
      box.innerHTML = ws.map((w) => `<span>${w}</span>`).join("");
      sec.append(box);
    }
    out.append(sec);
  }
}

// ---------------------------------------------------------------- sticky header

// The header block sticks while a list scrolls. On a narrow screen only the
// controls and column headers stay; the status line above them scrolls away.
// Group headings stick just below it (--rhead-h).
const narrow = window.matchMedia("(max-width: 600px)");
const short = window.matchMedia("(max-height: 500px)");
function stickyTop() {
  // Narrow or short: the column headers sit at the top of the results and scroll with them;
  // the tools and the sentence stay pinned (and the group heading, unless the screen is short).
  const flow = narrow.matches || short.matches;
  const colhead = $("colhead");
  if (flow && colhead.parentNode === rhead && !colhead.hidden) {
    out.insertBefore(colhead, out.querySelector(".grp"));
  } else if ((!flow || colhead.hidden) && colhead.parentNode !== rhead) {
    rhead.append(colhead);
  }
  let cut = 0;
  if (narrow.matches && rhead.classList.contains("live")) {
    cut = Math.max(0, $("rtools").getBoundingClientRect().top - rhead.getBoundingClientRect().top - 4);
  }
  rhead.style.top = cut ? `-${cut}px` : "";
  document.documentElement.style.setProperty("--rhead-h", `${rhead.offsetHeight - cut}px`);
}
new ResizeObserver(stickyTop).observe(rhead);
short.addEventListener("change", stickyTop);
narrow.addEventListener("change", () => { syncHeadTools(); stickyTop(); });
addEventListener("scroll", () => {
  rhead.classList.toggle("stuck", rhead.classList.contains("live") && rhead.getBoundingClientRect().top <= 0.5);
  if (pop.hidden || !popAnchor) return;
  const r = popAnchor.getBoundingClientRect();
  // A button outside the pinned header (the column headers on narrow screens) is
  // hidden once it passes under it.
  const under = rhead.contains(popAnchor) || popAnchor.closest("form") ? 0 : rhead.getBoundingClientRect().bottom;
  if (r.top < under || r.bottom < 0 || r.top > window.innerHeight) {
    const had = pop.contains(document.activeElement);
    closePop();
    if (had) focusStatus();
  } else {
    placePop();
  }
}, { passive: true });

// ---------------------------------------------------------------- menus

let popAnchor = null;

// Re-rendering replaces the sentence and column buttons: keep the open menu on the new one.
function reanchorPop() {
  if (!popAnchor || document.contains(popAnchor)) return;
  const cls = popAnchor.classList[0];
  const sel = `.${cls}[data-menu="${popAnchor.dataset.menu}"]`;
  const next = rhead.querySelector(sel) || $("colhead").querySelector(sel);
  if (next) {
    popAnchor = next;
    next.setAttribute("aria-expanded", "true");
  }
}

function openPop(anchor, build, label) {
  if (popAnchor === anchor) { closePop(); return; }
  closePop();
  popAnchor = anchor;
  pop.textContent = "";
  pop.className = "pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", label);
  build(pop);
  pop.hidden = false;
  anchor.setAttribute("aria-expanded", "true");
  placePop();
  const first = pop.querySelector("input:checked") || pop.querySelector("input, select, textarea, button:not(:disabled)");
  if (first) first.focus();
}

function placePop() {
  if (!popAnchor) return;
  const r = popAnchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - w - 8));
  pop.style.left = `${left}px`;
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.maxHeight = `${Math.max(160, window.innerHeight - r.bottom - 14)}px`;
}

function closePop(returnFocus) {
  if (!popAnchor) return;
  const anchor = popAnchor;
  popAnchor = null;
  if (pop.contains($("filters"))) homeFilters();
  pop.hidden = true;
  pop.textContent = "";
  anchor.setAttribute("aria-expanded", "false");
  if (returnFocus && document.contains(anchor)) anchor.focus();
}

function radios(box, name, items, value, onPick) {
  const fs = el("fieldset", "pop-list");
  fs.append(el("legend", "", name));
  for (const [v, label] of items) {
    const l = el("label", "choice");
    const i = document.createElement("input");
    i.type = "radio";
    i.name = `pop-${name}`;
    i.value = v;
    i.checked = v === value;
    i.addEventListener("change", () => onPick(v));
    l.dataset.tip = v;
    if (v === "sc") { l.title = "Scrabble score"; i.setAttribute("aria-label", "Scrabble score"); }
    l.append(i, ` ${label}`);
    fs.append(l);
  }
  box.append(fs);
  return fs;
}

function checks(box, name, items, onToggle) {
  const fs = el("fieldset", "pop-list");
  fs.append(el("legend", "", name));
  for (const [v, label, on, disabled] of items) {
    const l = el("label", "choice");
    const i = document.createElement("input");
    i.type = "checkbox";
    i.value = v;
    i.checked = on;
    i.disabled = Boolean(disabled);
    i.addEventListener("change", () => onToggle(v, i.checked, fs));
    l.append(i, ` ${label}`);
    fs.append(l);
  }
  box.append(fs);
  return fs;
}

function fieldItems(k) {
  const hideSc = source === "game" && narrow.matches;
  const items = ORDERS[k].filter(usable).filter(([v]) => !(hideSc && v === "sc")).map(([v, l]) => [v, cap(l)]);
  if (source === "game") for (const n of attrNames) items.push([n, n]);
  return items;
}

// The menu for "sort by" (which = 1) or "then by" (which = 2): field, then direction.
function sortMenu(k, which) {
  return (box) => {
    const a = arrangement[k];
    const f = which === 1 ? "o1" : "o2", dk = which === 1 ? "d1" : "d2";
    const draw = () => {
      box.textContent = "";
      const items = (which === 2 ? [["", "Nothing"]] : []).concat(fieldItems(k).filter(([v]) => which === 1 || v !== a.o1));
      const list = radios(box, which === 1 ? "Sort by" : "Then by", items, a[f], (v) => {
        if (which === 1 && v !== a.o1) { a.o2 = a.o1; a.d2 = a.d1; }
        a[f] = v;
        a[dk] = v ? !LOW_FIRST.has(v) : false;
        if (which === 1 && a.o2 === v) { a.o2 = ""; a.d2 = false; }
        rearrange(k);
        draw();
        box.querySelector(`input[value="${CSS.escape(v)}"]`).focus();
      });
      list.classList.add("scroll");
      if (a[f]) {
        const [up, down] = dirLabels(a[f]);
        radios(box, "Direction", [["asc", cap(up)], ["desc", cap(down)]], a[dk] ? "desc" : "asc", (v) => {
          a[dk] = v === "desc";
          rearrange(k);
        });
      }
    };
    draw();
  };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

function groupMenu(k) {
  return (box) => radios(box, "Group by", GROUPS[k].filter(usable).map(([v, l]) => [v, cap(l)]), arrangement[k].group, (v) => {
    arrangement[k].group = v;
    rearrange(k);
  });
}

function typesMenu(box) {
  const draw = () => {
    box.textContent = "";
    checks(box, "Types", types.map((x) => [x, cap(x), typesOn.has(x), typesOn.size === 1 && typesOn.has(x)]), (v, on) => {
      if (on) typesOn.add(v); else typesOn.delete(v);
      draw();
      box.querySelector(`input[value="${v}"]`).focus();
      typesChanged();
    });
    box.append(el("p", "help", "Applies to all tabs."));
  };
  draw();
}

// The Type checklist changed: lists on screen are searched again with it.
function typesChanged() {
  checkMeaning(checkExpr());
  for (const k of ["single", "multi", "lookup"]) {
    if (views[k] && views[k].data && k !== activeKind()) views[k] = { status: "Stale results; click Search again." };
  }
  const k = activeKind();
  if (k !== "reroll" && views[k] && views[k].data) run(k);
  else render();
}

function showMenu(box) {
  checks(box, "Show", [
    ["details", "Details", $("show-details").checked],
    ["cursed", "Cursed", $("show-cursed").checked],
    ["blocked", "Blocked", $("show-blocked").checked],
  ], (v, on) => {
    $(`show-${v}`).checked = on;
    render();
  });
}

function filterMenu(box) {
  box.classList.add("wide");
  box.append($("filters"));
  const b = el("button", "primary", "Search");
  b.type = "button";
  b.addEventListener("click", () => {
    closePop();
    run();
    focusStatus();
  });
  box.append(b);
}

function menuFor(button) {
  const k = activeKind();
  const m = button.dataset.menu;
  if (m === "group") return [groupMenu(k), "Group by"];
  if (m === "sort1") return [sortMenu(k, 1), "Sort by"];
  if (m === "sort2") return [sortMenu(k, 2), "Then by"];
  if (m === "types") return [typesMenu, "Types"];
  if (m === "show") return [showMenu, "Show"];
  if (m === "filter") return [filterMenu, "Filter"];
  return null;
}

$("show-btn").dataset.menu = "show";
$("filter-btn").dataset.menu = "filter";
$("sort-btn").dataset.menu = "sort1";
$("types-btn").dataset.menu = "types";

// The header's buttons, and the column headers wherever they sit (in the results on narrow screens).
const headClick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.sort) {
    sortBy(activeKind(), b.dataset.sort);
    return;
  }
  const m = menuFor(b);
  if (m) openPop(b, m[0], m[1]);
};
rhead.addEventListener("click", headClick);
out.addEventListener("click", (e) => { if (e.target.closest("#colhead")) headClick(e); });
document.addEventListener("pointerdown", (e) => {
  if (!popAnchor || pop.contains(e.target) || popAnchor.contains(e.target)) return;
  closePop();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && popAnchor) {
    e.preventDefault();
    closePop(true);
  }
});
pop.addEventListener("focusout", (e) => {
  if (popAnchor && e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== popAnchor) closePop();
});
addEventListener("resize", placePop);

// ---------------------------------------------------------------- Remains

// Resting on a word in Single word results shows the tiles it leaves, and the best
// word they can make. The worker finds it; answers are kept by tiles left and types.
const note = $("remains");
const bests = new Map(); // key -> { word, info }, null for no word, undefined while asked
let hovered = null; // { row, x, letters, blanks, types, key }
let hoverTimer = null;

function hideRemains() {
  clearTimeout(hoverTimer);
  hovered = null;
  note.hidden = true;
}

// The tiles left once word is taken from the letters that made these results.
function tilesLeft(word) {
  const { data, opts } = views.single;
  const left = [...data.letters].sort();
  let blanks = opts.blanks;
  for (const ch of word) {
    const i = left.indexOf(ch);
    if (i >= 0) left.splice(i, 1);
    else blanks--;
  }
  return { letters: left.join(""), blanks };
}

const wordRowOf = (target) => (activeKind() === "single" && views.single && views.single.data
  ? target.closest("#out .row, #out .words > span") : null);

function showRemains(row, x) {
  const { letters, blanks } = tilesLeft((row.querySelector(".c-w") || row).textContent);
  const kinds = typesOpt();
  const key = `${letters}|${blanks}|${kinds}`;
  hovered = { row, x, letters, blanks, key };
  if (letters.length + blanks >= 2 && !bests.has(key)) {
    bests.set(key, undefined);
    worker.postMessage({ type: "remains", key, letters, blanks, types: kinds });
  }
  drawRemains();
}

function drawRemains() {
  const { row, x, letters, blanks, key } = hovered;
  const tiles = [letters && spaced(letters), blanks && plural(blanks, "blank")].filter(Boolean).join(" + ");
  const best = letters.length + blanks < 2 ? null : bests.get(key);
  const first = el("p", "", "Remains: ");
  first.append(el("b", "", tiles || "nothing"));
  note.replaceChildren(first);
  if (best) {
    const i = best.info;
    const line = el("p", "");
    line.append(el("b", "", best.word), i
      ? ` - ${[i.type, `budget ${i.budget}`, i.effect].filter(Boolean).join(" - ")}`
      : ` - ${best.word.length} letters`);
    note.append(line);
  } else if (tiles) {
    if (best === null) first.append(" - no word");
    else note.append(el("p", "", "…"));
  }
  placeNote(note, row, x);
}

// Under the element, or above it when there is no room.
function placeNote(box, target, x) {
  box.hidden = false;
  box.style.left = "0"; // full width while it is measured
  const r = target.getBoundingClientRect();
  const left = Math.min(x, document.documentElement.clientWidth - box.offsetWidth - 8);
  const below = r.bottom + 4;
  box.style.left = `${Math.max(8, left)}px`;
  box.style.top = `${below + box.offsetHeight > window.innerHeight ? r.top - box.offsetHeight - 4 : below}px`;
}

out.addEventListener("pointerover", (e) => {
  if (e.pointerType === "touch") return;
  if (tipFor(e.target)) { hideRemains(); return; } // the stat's own note shows instead
  const row = wordRowOf(e.target);
  if (row && hovered && hovered.row === row) return;
  hideRemains();
  if (row) hoverTimer = setTimeout(() => showRemains(row, e.clientX + 12), 150);
});
out.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") hideRemains(); });
// Touch has no hover: a tap shows the note, and the next touch or scroll hides it.
out.addEventListener("click", (e) => {
  const row = e.pointerType === "touch" && !tipFor(e.target) && wordRowOf(e.target);
  if (row) showRemains(row, e.clientX);
});
document.addEventListener("pointerdown", hideRemains);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideRemains(); });
addEventListener("scroll", hideRemains, { passive: true });

// ---------------------------------------------------------------- Game Mechanics

// The tab lists every topic; anything with data-tip="<name>" shows that topic's
// text on hover, keyboard focus or tap. Names without a topic show nothing.
async function loadMechanics() {
  const get = async (name) => {
    const r = await fetch(`local/${name}.json`);
    return r.ok ? r.json() : null;
  };
  const [stats, odds] = await Promise.all([
    get("mechanics").catch(() => null),
    get("odds").then((o) => o && parseOdds(o)).catch(() => null),
  ]);
  drawMechanics(Array.isArray(stats) ? stats : [], odds);
}

function drawMechanics(stats, odds) {
  const list = setTopics(stats, odds);
  const top = $("mech-top");
  top.textContent = "";
  for (const name of ["budget", "reroll odds"]) {
    const t = topic(name);
    top.append(el("h2", "", t.name), el("p", "", t.text));
  }
  $("mech-date").textContent = stats.length
    ? `Read from your copy of the game. The rest of this tab is as of ${AS_OF}.`
    : `As of ${AS_OF}. X is the stat's value.`;
  $("mech-stats").replaceChildren(...list.map((t) => {
    const d = el("div");
    d.append(el("dt", "", t.name), ...[t.text, t.note].filter(Boolean).map((x) => el("dd", "", x)));
    return d;
  }));
}
drawMechanics([], null);

const tip = $("tip");
let tipTimer = null;
let tipTarget = null;

// { target, topic } when el sits in something with a hover note, else null.
function tipFor(node) {
  const target = node.closest && node.closest("[data-tip]");
  const t = target && topic(target.tagName === "SELECT" ? target.value : target.dataset.tip);
  return t ? { target, topic: t } : null;
}

function hideTip() {
  clearTimeout(tipTimer);
  if (tipTarget) tipTarget.removeAttribute("aria-describedby");
  tipTarget = null;
  tip.hidden = true;
}

function showTip({ target, topic: t }, x) {
  hideTip();
  tipTarget = target;
  target.setAttribute("aria-describedby", "tip");
  tip.replaceChildren(el("b", "", t.name), ...[t.text, t.note].filter(Boolean).map((s) => el("p", "", s)));
  placeNote(tip, target, x);
}

document.addEventListener("pointerover", (e) => {
  if (e.pointerType === "touch") return;
  const found = tipFor(e.target);
  if (found && found.target === tipTarget) return;
  hideTip();
  if (found) tipTimer = setTimeout(() => showTip(found, e.clientX + 12), 250);
});
document.documentElement.addEventListener("pointerleave", hideTip);
document.addEventListener("focusin", (e) => {
  const found = e.target.matches(":focus-visible") && e.target.tagName === "BUTTON" && tipFor(e.target);
  if (found) showTip(found, found.target.getBoundingClientRect().left);
});
document.addEventListener("focusout", hideTip);
document.addEventListener("pointerdown", hideTip);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
addEventListener("scroll", hideTip, { passive: true });
// A tap on a stat name shows its note, and doesn't open or close the combo it is in.
document.addEventListener("click", (e) => {
  const found = e.pointerType === "touch" && e.target.closest("span[data-tip]") && tipFor(e.target);
  if (!found) return;
  e.preventDefault();
  showTip(found, e.clientX);
}, true);

// ---------------------------------------------------------------- Reroll


function rackLetters() {
  return cleanLetters($("rack").value);
}

function renderRack() {
  drawTiles($("rack-tiles"), rackLetters());
}

function goal() {
  const g = document.querySelector('input[name="goal"]:checked');
  return g ? g.value : "longest";
}

function defaultGoal() {
  document.querySelector(`input[name="goal"][value="${source === "game" ? "budget" : "longest"}"]`).checked = true;
  syncGoal();
}

// Every goal but Uses every letter counts only words that pass the filter.
function syncGoal() {
  const home = document.querySelector('.filter-home[data-home="reroll"]');
  const g = goal();
  home.hidden = g === "every";
  $("rr-req-field").hidden = g === "every";
  $("rr-prefix-field").hidden = g === "every";
  $("every-note").hidden = g !== "every" || !filterCount();
  if (g === "filter") $("rr-more").open = true; // it needs a filter
  countChanged();
  syncMargins(g);
}

// Each Trials choice shows its 95% margin of error, before any search. A chance's
// is exact at its widest (a 50% chance); the other goals' are typical figures,
// measured over sample pools. All shrink with the square root of the trials.
function syncMargins(g) {
  const chance = g === "every" || g === "filter";
  for (const o of $("trials").options) {
    const k = Math.sqrt(100 / Number(o.value));
    const m = chance ? `${Math.round(9.8 * k)} points` : g === "budget" ? `${Math.round(4 * k)}%` : `${Number((0.15 * k).toFixed(2))} letters`;
    o.textContent = `${o.value} (±${m})`;
  }
  $("margin-help").textContent = chance
    ? "± is the margin of error at its widest: 19 times in 20, the true chance is within that many percentage points."
    : `± is a typical margin of error: 19 times in 20, the true average is about that close${g === "budget" ? ", as a share of the budget" : ""}. Your letters can make it larger.`;
}

// Reroll's Must contain letters and Starts with. Every letter uses the whole rack, so it has neither.
const rerollReq = () => (goal() === "every" ? "" : cleanLetters($("rr-req").value));
const rerollPrefix = () => (goal() === "every" ? "" : prefixList($("rr-prefix").value).join(", "));

// The two boxes a search used: [{ name, text, clear }].
const LIMITS = [
  ["req", "rr-req", "Must contain", (v) => `with ${spaced(v)}`],
  ["prefix", "rr-prefix", "Starts with", (v) => `starting with ${v.split(", ").join(" or ")}`],
];
const limitsOf = (o) => LIMITS.filter(([key]) => o[key]).map(([key, id, name, text]) => ({
  name,
  text: text(o[key]),
  clear: () => {
    $(id).value = "";
    runReroll();
    return pending ? "" : "stay"; // not running: an error has the focus
  },
}));

// They limit every figure, so the results say so.
function limitNotes() {
  for (const { name, text, clear } of limitsOf(views.reroll.opts)) {
    const note = el("div", "rr-types");
    const b = el("button", "secondary", `Clear ${name}`);
    b.type = "button";
    b.addEventListener("click", () => { if (clear() !== "stay") focusStatus(); });
    note.append(el("p", "", `Counting only words ${text}.`), b);
    out.append(note);
  }
}

// After choosing a row, Rack holds only the kept tiles: { rack, drawn }.
let keptOnly = null;

function runReroll() {
  const rack = rackLetters();
  if (!rack) {
    fieldError("rack", "Type some letters first.");
    return;
  }
  // Ask once for the new tiles; a second Search uses the rack as it is.
  const kept = keptOnly;
  keptOnly = null;
  if (kept && kept.rack === rack) {
    fieldError("rack", `Add your ${plural(kept.drawn, "new tile")}, or search again to use only the kept ones.`);
    return;
  }
  const g = goal();
  let filters = { has: [], where: [], filter: "" };
  const req = rerollReq();
  const prefix = rerollPrefix();
  if (g === "filter" && !filterCount() && !typesOpt() && !req && !prefix) {
    fieldError("add-filter", "Add a filter for this goal, or pick another goal.");
    return;
  }
  if (g !== "every") {
    filters = readFilters();
    if (!filters) return;
  }
  stopPending();
  const opts = {
    reroll: rack, goal: g, rerolls: num("rerolls", 1),
    trials: num("trials", 200), seed: 1, types: typesOpt(), req, prefix, ...filters,
  };
  // The engine takes the required letters as one more part of the filter.
  const filter = [filters.filter && `(${filters.filter})`, req && `letters CONTAINS '${req}'`].filter(Boolean).join(" AND ");
  pending = { id: nextId++, kind: "reroll", opts, progress: 0, started: Date.now(), filters: formKey("reroll") };
  setBusy(true);
  setView("reroll", "Working…");
  worker.postMessage({ type: "reroll", id: pending.id, opts: { ...opts, req: "", filter } });
  tickReroll();
}

// While a reroll search runs, the status shows progress and time taken, once a second.
let rerollTimer = null;
function tickReroll() {
  clearInterval(rerollTimer);
  rerollTimer = setInterval(() => {
    if (!pending || pending.kind !== "reroll") {
      clearInterval(rerollTimer);
      return;
    }
    if (activeKind() === "reroll") render();
  }, 1000);
}

function rerollStatus() {
  const secs = Math.floor((Date.now() - pending.started) / 1000);
  const pct = Math.round((pending.progress || 0) * 100);
  return `Working… ${pct}% · ${secs} s`;
}

// Stop what is running: a reroll search is cancelled between slices (the
// worker keeps its word list); anything else restarts the worker.
function stopPending() {
  if (!pending) return;
  if (pending.kind === "reroll") {
    worker.postMessage({ type: "cancel", target: pending.id });
    pending = null;
  } else {
    restart();
  }
}

function progressBar(fraction) {
  const p = el("div", "progress");
  p.setAttribute("role", "progressbar");
  p.setAttribute("aria-label", "Reroll progress");
  p.setAttribute("aria-valuemin", "0");
  p.setAttribute("aria-valuemax", "100");
  p.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  const bar = el("span");
  bar.style.width = `${Math.round(fraction * 100)}%`;
  p.append(bar);
  return p;
}

const GOAL_VALUE = {
  budget: "Expected highest budget", longest: "Expected longest word",
  every: "Chance of using every letter", filter: "Chance of a matching word",
};

const spaced = (letters) => [...letters].join(" ");
// A keep set as HTML: each letter group stays on one line, so a narrow cell breaks only at the comma.
function setLabel(x, rackLength) {
  if (!x.reroll) return `Keep all ${rackLength} (no reroll)`;
  const set = (s) => `<span class="set">${esc(spaced(s))}</span>`;
  return `Keep ${x.keep ? set(x.keep) : "nothing"}, reroll ${set(x.reroll)}`;
}

// The types this result was searched with, which may differ from the checklist now.
function typesNote() {
  const counted = views.reroll.opts.types;
  if (!counted) return;
  const note = el("div", "rr-types");
  const b = el("button", "secondary", "Count all types");
  b.type = "button";
  b.addEventListener("click", () => {
    typesOn = new Set(types);
    runReroll();
    if (pending) focusStatus(); // not running: an error has the focus
  });
  note.append(el("p", "", `Counting ${typesText(counted)} only.`), b);
  out.append(note);
}

// The odds, trials and time behind a reroll result.
function estNote(d) {
  const e = el("p", "est");
  e.innerHTML = `${INFO_ICON}<span></span>`;
  const odds = el("button", "linklike", d.oddsLabel);
  odds.type = "button";
  odds.dataset.tip = "reroll odds";
  odds.addEventListener("click", () => { hideTip(); selectTab("mechanics", true); scrollTo({ top: 0 }); });
  e.lastChild.append(odds, `, ${d.trials.toLocaleString()} trials`
    + (d.ms !== undefined ? `, ${(d.ms / 1000).toFixed(1)} s.` : "."));
  out.append(e);
}

// Every option scored zero: there is nothing to rank, so no keep advice.
function renderRerollNone(d) {
  const o = views.reroll.opts;
  const filtered = o.has.length + o.where.length > 0 || Boolean(o.filter);
  const limits = limitsOf(o);
  setStatus(d.goal === "every"
    ? "No advice: no trial used every letter."
    : `No advice: no ${filtered ? "word matching the filter" : "word"}${limits.map((x) => ` ${x.text}`).join("")} turned up in this letter pool or any trial reroll.`);
  const tips = [];
  for (const x of limits) tips.push(`change ${x.name}`);
  if (filtered) tips.push("change the filter");
  // More draws can't help when both are at their most.
  const raise = ["rerolls", "trials"].filter((id) => o[id] < Number($(id).lastElementChild.value));
  if (raise.length) tips.push(`raise ${raise.map((id) => (id === "rerolls" ? "Rerolls" : "Trials")).join(" or ")}`);
  if (!tips.length) tips.push("try a different letter pool");
  const tip = tips.length > 1 ? `${tips.slice(0, -1).join(", ")}, or ${tips.at(-1)}` : tips[0];
  out.append(el("p", "rr-sum", `${tip[0].toUpperCase()}${tip.slice(1)}.`));
  limits.forEach((x, i) => action(`Clear ${x.name}`, i === 0, x.clear));
  typesNote();
  estNote(d);
}

const noAdvice = (d) => d.nowTotal === 0 && d.sets.every((x) => x.total === 0);

function renderReroll(d) {
  const { best, now } = d;
  if (noAdvice(d)) {
    renderRerollNone(d);
    return;
  }
  setStatus(`${plural(d.sets.length, "option")}, best first.`);
  limitNotes();
  typesNote();
  compareTable(d);
  out.append(el("p", "rr-verdict", best.reroll
    ? `Keep ${[...best.keep].join(", ") || "nothing"} · reroll ${[...best.reroll].join(", ")}`
    : "Keep every letter: no reroll beats this letter pool."));
  if (d.have) {
    const { word, info: i, count } = d.have;
    const p = el("p", "rr-have", `${{ filter: "Best match", budget: "Highest budget", longest: "Longest word", every: "Every letter" }[d.goal]} ${d.goal === "every" ? "used" : "in this letter pool"}: `);
    p.append(el("b", "", word), "");
    if (i) p.insertAdjacentHTML("beforeend", ` - ${[esc(i.type), `<span data-tip="budget">budget</span> ${esc(i.budget)}`, effectHtml(i.effect)].filter(Boolean).join(" - ")}`);
    if (d.goal === "filter") p.append(` (${plural(count, "word")} ${count === 1 ? "matches" : "match"})`);
    out.append(p);
  }
  const v = el("div", "verdict");
  v.setAttribute("role", "list");
  // Every tile is as wide as the longest score (budget scores reach "-999.99"), so none spill into the next.
  v.style.setProperty("--sc-ch", String(Math.max(...d.tiles.map((x) => x.text.length))));
  for (const x of d.tiles) {
    const t = el("div", `vtile ${x.keep ? "keep" : "reroll"}`);
    t.setAttribute("role", "listitem");
    t.innerHTML = `<span class="rtile" aria-hidden="true">${x.letter}</span><span class="lab">${x.keep ? PIN : ""}${x.keep ? "Keep" : "Reroll"}</span><span class="sc">${esc(x.text)}</span>`;
    t.setAttribute("aria-label", `${x.letter}: ${x.keep ? "keep" : "reroll"}, score ${x.text}`);
    v.append(t);
  }
  out.append(v);
  const label = GOAL_VALUE[d.goal];
  const val = (x) => `${x.text}${d.unit}`;
  const n = d.rerolls || 1;
  const after = n > 1 ? `within ${n} rerolls` : "after this reroll";
  // Average goals compare with the word already in the pool; chance goals with keeping every tile.
  const current = { budget: "Current highest budget", longest: "Current longest word" }[d.goal];
  const has = current && `${current}: ${Number(now.text).toLocaleString()}${d.unit}`;
  if (current) {
    out.append(el("p", "rr-sum", best.reroll
      ? `${has}; after ${n > 1 ? `up to ${n} rerolls` : "reroll"}: ${val(best)}`
      : has));
  } else out.append(el("p", "rr-sum", best.reroll
    ? `${label}: ${val(best)} ${after}, against ${val(now)} keeping all ${d.rack.length}.`
    : `${label}: ${val(now)} keeping all ${d.rack.length}.`));
  // What the figures mean, folded. Several rerolls: also how the plan stops, and that it is a floor (CLI wording).
  const notes = el("details", "reads rr-notes");
  notes.innerHTML = `<summary>${CHEV}About these numbers</summary>`;
  notes.append(el("p", "", d.unit === "%"
    ? `Each percentage is the share of the random rerolls tried that ${d.goal === "every" ? "used every letter" : "gave a matching word"}.`
    : "Each figure is the average over the random rerolls tried, not the best case."));
  notes.append(el("p", "", "The number under each tile is how much keeping it adds."));
  if (n > 1) {
    if (d.goal === "budget" || d.goal === "longest") {
      notes.append(el("p", "", "Assumes rerolling stops once more rerolls aren't expected to help."));
    }
    notes.append(el("p", "", "Keeps the same tiles every time. Searching again after each reroll can only do better."));
    if (d.cost) {
      notes.append(el("p", "", `Ore cost of ${n} rerolls: ${d.cost.map((c) => `${c.total.toLocaleString()} (${c.label ?? c.name})`).join(", ")}.`));
    }
  }
  out.append(notes);
  estNote(d);
}

// The options tried, best first. Choosing one leaves its kept tiles in Letter pool.
// Each figure's column header sorts by it; d.sort keeps the choice for these results.
function compareTable(d) {
  const label = GOAL_VALUE[d.goal];
  const val = (x) => `${x.text}${d.unit}`;
  const n = d.rerolls || 1;
  // Several rerolls: on the narrowest screens each row stacks (keep set above, one labelled figure per
  // reroll count), so explicit roles keep it a table for screen readers whatever the CSS display.
  // The column headers then count rerolls, so the caption says what the figures are.
  const colName = (r) => `${r + 1} ${r ? "rerolls" : "reroll"}`;
  const heads = Array.from({ length: n }, (_, r) => `<th role="columnheader" scope="col" class="num"><button type="button" class="sort">${n > 1 ? colName(r) : label} <span class="down">${ARROW}</span></button></th>`).join("");
  // A word unit (" letters") is its own span, which the stacked layout leaves to screen readers only.
  const cellVal = (y) => (d.unit === "%" ? esc(val(y)) : `${esc(y.text)}<span class="unit">${esc(d.unit)}</span>`);
  const cells = (x) => (n > 1 ? x.byReroll : [x]).map((y) => `<td role="cell" class="num">${cellVal(y)}</td>`).join("");
  const t = el("table", n > 4 ? "compare stack many" : n > 1 ? "compare stack" : "compare");
  t.setAttribute("role", "table");
  t.style.setProperty("--n", String(Math.min(n, 4)));
  t.innerHTML = `${n > 1 ? `<caption>${label}<span class="sr-only"> after 1 to ${n} rerolls, for each keep set tried</span></caption>` : '<caption class="sr-only">Keep sets tried</caption>'}<thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Option</th>${heads}</tr></thead><tbody role="rowgroup">${
    d.sets.map((x) => `<tr role="row"${x.best ? ' class="best"' : ""}><th role="rowheader" scope="row"><button type="button" class="take">${setLabel(x, d.rack.length)}</button>${x.best ? ' <span class="tag">best</span>' : ""}</th>${cells(x)}</tr>`).join("")
  }</tbody>`;
  const body = t.tBodies[0];
  const setOf = new Map([...body.rows].map((row, i) => [row, d.sets[i]]));
  let all = d.sets.length <= 10;
  // The search's own order (highest after the last reroll) settles ties.
  const arrange = () => {
    const { col, desc } = d.sort ??= { col: n - 1, desc: true };
    const at = (x) => x.byReroll[col].total;
    const rows = [...setOf].sort(([, a], [, b]) => (desc ? at(b) - at(a) : at(a) - at(b))).map(([row]) => row);
    rows.forEach((row, i) => { row.hidden = !all && i >= 10; });
    body.append(...rows);
    [...t.tHead.querySelectorAll(".sort")].forEach((b, r) => {
      const on = r === col, name = n > 1 ? colName(r) : label;
      b.classList.toggle("sorted", on);
      b.querySelector("span").className = on && !desc ? "up" : "down";
      b.setAttribute("aria-label", on ? `${name}, sorted ${desc ? "high" : "low"} first. Select to reverse.` : `Sort by ${name}`);
      const th = b.parentElement;
      if (on) th.setAttribute("aria-sort", desc ? "descending" : "ascending"); else th.removeAttribute("aria-sort");
    });
    const by = n > 1 ? `by ${colName(col)}, ` : "";
    setStatus(`${plural(d.sets.length, "option")}, ${col === n - 1 && desc ? "best" : `${by}${desc ? "highest" : "lowest"}`} first.`);
  };
  arrange();
  t.tHead.addEventListener("click", (e) => {
    const b = e.target.closest(".sort");
    if (!b) return;
    const col = b.parentElement.cellIndex - 1;
    d.sort = { col, desc: d.sort.col === col ? !d.sort.desc : true };
    count("sort or group");
    arrange();
  });
  // Choosing a row means that reroll was done: its kept tiles become the rack, ready
  // for the new ones. The button inside is the same thing for the keyboard.
  t.addEventListener("click", (e) => {
    const row = e.target.closest("tbody tr");
    if (!row) return;
    const x = setOf.get(row);
    keptOnly = null;
    if (x.reroll) {
      // One reroll used, counted from this search so choosing another row doesn't take two.
      $("rerolls").value = String(Math.max(1, n - 1));
      if (x.keep) keptOnly = { rack: cleanLetters(x.keep), drawn: x.reroll.length };
    }
    setBox(x.reroll ? x.keep : d.rack, true); // keep all: the rack as it was typed
  });
  const wrap = el("div", "compare-wrap");
  wrap.append(t);
  out.append(wrap);
  if (d.sets.length > 10) {
    const b = el("button", "secondary show-all", `Show all ${d.sets.length}`);
    b.type = "button";
    b.addEventListener("click", () => { all = true; arrange(); b.remove(); focusStatus(); });
    out.append(b);
  }
  out.append(el("p", "help", "After a reroll, select its row to leave only the kept tiles in Letter pool."));
}

// ---------------------------------------------------------------- tabs, mode, options fold

// Options (Solve's and Reroll's) fold away on narrow screens and are always open
// on wide ones, as in style.css. The summary counts the options that differ from their defaults, so a
// folded setting is never a hidden surprise.
const wide = window.matchMedia("(min-width: 860px)");
function syncFold() {
  if (wide.matches) $("more").open = $("rr-more").open = true;
}

function countChanged() {
  const reroll = tab === "reroll";
  let n = 0;
  for (const f of $(reroll ? "rr-more" : "more").querySelectorAll(":scope > div > .field")) {
    if (getComputedStyle(f).display === "none") continue;
    const c = f.querySelector("input, select");
    const def = c.tagName === "SELECT"
      ? ([...c.options].find((o) => o.defaultSelected) || c.options[0]).value
      : c.defaultValue;
    if (c.value !== def) n++;
  }
  if (tab === "solve" || (reroll && goal() !== "every")) n += filterCount();
  $(reroll ? "rr-changed" : "changed").textContent = n ? `${n} changed` : "";
}

function syncMode() {
  $("form-solve").dataset.mode = mode();
  homeFilters();
  countChanged();
}

// Switching mode searches again with the letters already typed.
function switchMode() {
  if (pending) {
    restart();
    setBusy(false);
  }
  syncMode();
  closePop();
  if (cleanLetters($("letters").value) && wordCount) run(mode());
  else render();
}

function selectTab(t, focus) {
  if (t === (mechanics ? "mechanics" : tab)) return;
  closePop();
  clearFieldErrors();
  mechanics = t === "mechanics";
  if (!mechanics) tab = t;
  if (t === "reroll") worker.postMessage({ type: "prepare" });
  for (const b of document.querySelectorAll('[role="tab"]')) {
    const on = b.dataset.tab === t;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  for (const f of document.querySelectorAll('form[role="tabpanel"]')) f.hidden = f.dataset.tab !== t;
  $("panel-mechanics").hidden = !mechanics;
  results.hidden = mechanics;
  if (mechanics) return;
  homeFilters();
  countChanged();
  setBusy(Boolean(pending));
  render();
}

// The active tab's letter box, with the cursor at the end of its text.
const BOX = { solve: "letters", lookup: "pattern", reroll: "rack" };
function focusBox(preventScroll = false) {
  const box = $(BOX[tab]);
  box.focus({ preventScroll });
  box.setSelectionRange(box.value.length, box.value.length);
}

// Scroll up to an element: the speed is a parabola, rising to halfway, then falling.
// The user's own scrolling or tapping takes over at once.
function glideTo(target) {
  const from = window.scrollY;
  const to = Math.max(0, from + target.getBoundingClientRect().top - 80);
  if (to >= from) return;
  const go = (top) => window.scrollTo({ top, behavior: "instant" });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { go(to); return; }
  const ms = Math.min(900, 350 + (from - to) / 4);
  const stop = new AbortController();
  for (const type of ["wheel", "touchstart", "pointerdown"]) addEventListener(type, () => stop.abort(), { passive: true, signal: stop.signal });
  const start = performance.now();
  const step = (now) => {
    if (stop.signal.aborted) return;
    const t = Math.min(1, Math.max(0, (now - start) / ms));
    go(from + (to - from) * t * t * (3 - 2 * t));
    if (t < 1) requestAnimationFrame(step);
    else stop.abort();
  };
  requestAnimationFrame(step);
}

// Put letters in the active tab's box as if typed, ready for more.
function setBox(letters, glide = false) {
  clearFieldErrors();
  const box = $(BOX[tab]);
  box.value = letters;
  box.dispatchEvent(new Event("input", { bubbles: true }));
  focusBox(glide);
  if (glide) glideTo(box);
}

// Import: copy the letters from another tab's box into this one's.
function importMenu(box) {
  box.classList.add("import-pop");
  box.append(el("p", "", "Import letters from"));
  for (const t of Object.keys(BOX).filter((x) => x !== tab)) {
    const letters = cleanLetters($(BOX[t]).value);
    const b = el("button", "secondary", `${$(`tab-${t}`).textContent}: ${letters || "empty"}`);
    b.type = "button";
    b.disabled = !letters;
    b.addEventListener("click", () => {
      count("import");
      closePop();
      setBox(letters);
    });
    box.append(b);
  }
  const cancel = el("button", "secondary", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => closePop(true));
  box.append(cancel);
}
for (const b of document.querySelectorAll(".import")) {
  b.addEventListener("click", () => openPop(b, importMenu, "Import letters"));
}

// Reset: the active tab goes back to how it first opened. Filters, types and the
// Show menu are shared, so they go back to their defaults for the other tabs too.
function resetTab() {
  const kinds = tab === "solve" ? ["single", "multi"] : [tab];
  closePop(); // hands the filters back to the form
  clearFieldErrors();
  dropPlace();
  if (pending && (kinds.includes(pending.kind) || !(pending.arrange || pending.more))) {
    const k = pending.kind;
    stopPending();
    setBusy(false);
    views[k] = { status: "Stopped." };
  }
  for (const k of kinds) {
    views[k] = null;
    if (arrangement[k]) Object.assign(arrangement[k], ARRANGE_DEFAULTS[k]);
  }
  formOf(tab).reset();
  clearRows();
  clearExpr();
  const typesOff = Boolean(typesOpt());
  typesOn = new Set(types);
  if (tab === "solve") {
    renderTiles();
    syncContains();
  }
  if (tab === "reroll") {
    renderRack();
    defaultGoal();
  } else {
    for (const [id, on] of SHOW) $(id).checked = on;
  }
  syncMode();
  filtersChanged();
  if (typesOff) typesChanged();
  else render();
  focusBox();
}

const TABS = ["solve", "lookup", "reroll", "mechanics"];
document.querySelector('[role="tablist"]').addEventListener("click", (e) => {
  const b = e.target.closest('[role="tab"]');
  if (!b) return;
  selectTab(b.dataset.tab);
  if (!mechanics) focusBox();
});
document.querySelector('[role="tablist"]').addEventListener("keydown", (e) => {
  const i = TABS.indexOf(mechanics ? "mechanics" : tab);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  selectTab(TABS[(to + TABS.length) % TABS.length], true);
});

for (const f of document.querySelectorAll('form[role="tabpanel"]')) {
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    run();
  });
  f.querySelector(".reset").addEventListener("click", () => { count("reset"); resetTab(); });
  f.querySelector(".stop").addEventListener("click", () => {
    const k = pending ? pending.kind : activeKind();
    if (pending) count(`stopped: ${KIND_NAMES[k]}`);
    stopPending();
    dropPlace();
    setBusy(false);
    setView(k, "Stopped.");
  });
}
$("form-solve").addEventListener("change", (e) => { if (e.target.name === "mode") switchMode(); });
$("form-reroll").addEventListener("change", (e) => { if (e.target.name === "goal") syncGoal(); });
$("letters").addEventListener("input", renderTiles);
for (const type of ["input", "change", "click"]) document.querySelector("main").addEventListener(type, () => { if (!pending) syncHeadTools(); });
$("rack").addEventListener("input", renderRack);
for (const id of ["more", "rr-more"]) for (const type of ["input", "change"]) $(id).addEventListener(type, countChanged);
$("filters").addEventListener("input", (e) => { if (e.target.closest(".filter-row")) filtersChanged(); });
$("filters").addEventListener("change", (e) => { if (e.target.closest(".filter-row")) filtersChanged(); });
$("add-filter").addEventListener("click", () => {
  savedRows = null; // a new row after Advanced edit keeps the text as it is
  clearFieldErrors();
  addFilter();
  syncFilterButtons();
});
$("edit-text").addEventListener("click", editAsText);
$("open-expr").addEventListener("click", () => { exprOpen = true; syncFilterButtons(); $("expr").focus(); });
$("back-rows").addEventListener("click", backToRows);
$("expr").addEventListener("beforeinput", (e) => {
  if (savedRows && !confirm("Use Advanced edit? The filter rows can't be brought back after this.")) {
    e.preventDefault();
    return;
  }
  savedRows = null;
  syncFilterButtons();
});
$("expr").addEventListener("input", () => {
  showExprError(checkExpr());
  filtersChanged();
});
// Enter searches, as in the other boxes; in the results' Filter menu it closes that too.
$("expr").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  if (pop.contains($("expr"))) {
    closePop();
    run();
    focusStatus();
  } else {
    if (!$(`go-${tab}`).disabled) formOf(tab).requestSubmit();
  }
});
// Shown, or its width changed: fit it again.
let exprWidth = 0;
new ResizeObserver(() => {
  const w = $("expr").offsetWidth;
  if (w !== exprWidth) { exprWidth = w; fitExpr(); }
}).observe($("expr"));
$("contains").addEventListener("input", syncContains);
$("contains-mode").addEventListener("change", syncContains);
function syncContains() {
  const on = Boolean(cleanLetters($("contains").value));
  document.querySelector(".contains-mode").hidden = !on;
  $("contains-help").hidden = !on;
  $("contains-help").textContent = {
    word: "One word has all of them, in any order.",
    run: "One word has them together, in this order.",
    combo: "The combo uses them all. This only matters when letters may be left over.",
  }[$("contains-mode").value];
  countChanged();
}
wide.addEventListener("change", syncFold);
syncFold();

// Show settings (kept off-screen; the Show menu toggles them).
const SHOW = [["show-details", true], ["show-cursed", true], ["show-blocked", false]];
for (const [id, on] of SHOW) {
  const c = document.createElement("input");
  c.type = "checkbox";
  c.id = id;
  c.checked = on;
  c.hidden = true;
  document.body.append(c);
}

setBusy(false);
syncMode();
syncGoal();
renderRack();
startWorker();

$("stats-note").hidden = !counting;
count(); // this visit
