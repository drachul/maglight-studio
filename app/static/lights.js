/* Maglight Studio: Individual lights tab (pick bulbs, colour them, groups, saved layouts) */
const OFF = [0, 0, 0, 0, 255];
const L = {
  meta: null, count: 150, colors: [], sel: new Set(), anchor: null,
  undo: [], redo: [], entered: false, layoutId: null, dirty: false,
  groups: [], layouts: [], drag: null,
  pending: new Map(), sending: false,
};
const sameColor = (a, b) => a.every((v, i) => v === b[i]);
const isOff = c => c[4] === 0 || (c[0] + c[1] + c[2] + c[3]) === 0;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---------- bulbs ----------
function setCount(n, persist = true) {
  n = Math.max(1, Math.min(L.meta.max_lamps, Math.round(n) || 1));
  const had = L.colors.length;
  L.count = n;
  L.colors = L.colors.slice(0, n);
  for (let i = had; i < n; i++) L.colors.push([...OFF]);
  [...L.sel].forEach(i => { if (i >= n) L.sel.delete(i); });
  $("#lCount").value = n;
  renderStrip();
  if (persist) api("POST", "/api/lamps/count", { count: n }).catch(() => {});
}
function renderStrip() {
  const box = $("#lStrip"), per = +$("#lPerRow").value;
  box.style.setProperty("--per", per);
  const cells = [];
  for (let i = 0; i < L.count; i++) {
    if (i % per === 0) cells.push(el("span", { class: "rowlabel", "aria-hidden": "true" }, String(i + 1)));
    cells.push(el("span", { class: "bulb", "data-i": i, role: "gridcell" }));
  }
  box.replaceChildren(...cells);
  paintCells();
}
function paintCells(only) {
  const box = $("#lStrip");
  const list = only ? [...only] : null;
  const each = list ? list.map(i => box.querySelector(`[data-i="${i}"]`)).filter(Boolean) : box.querySelectorAll(".bulb");
  each.forEach(cell => {
    const i = +cell.dataset.i, c = L.colors[i], css = cssColor(c);
    cell.style.background = css;
    cell.style.setProperty("--glow", isOff(c) ? "transparent" : css);
    cell.classList.toggle("off", isOff(c));
    cell.classList.toggle("sel", L.sel.has(i));
    cell.title = `Bulb ${i + 1}` + (isOff(c) ? " (off)" : "");
    cell.setAttribute("aria-selected", L.sel.has(i) ? "true" : "false");
  });
  renderSelCount();
}
function renderSelCount() {
  const n = L.sel.size;
  $("#lSelCount").textContent = n ? `${plural(n, "bulb")} selected` : "Nothing selected";
  ["#lApply", "#lOff", "#lGradient", "#lSimilar", "#lGroupNew"].forEach(s => $(s).disabled = !n);
  $("#lGradient").disabled = n < 3;
}
function select(indices, mode = "set") {     // mode: set | add | toggle | remove
  const before = new Set(L.sel);
  if (mode === "set") L.sel.clear();
  indices.forEach(i => {
    if (i < 0 || i >= L.count) return;
    if (mode === "toggle") L.sel.has(i) ? L.sel.delete(i) : L.sel.add(i);
    else if (mode === "remove") L.sel.delete(i);
    else L.sel.add(i);
  });
  const changed = new Set([...before, ...L.sel].filter(i => before.has(i) !== L.sel.has(i)));
  paintCells(changed.size < 400 ? changed : null);
}
const range = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b); return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k); };
function parseRanges(text) {
  const out = [];
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) return null;
    out.push(...range(+m[1] - 1, +(m[2] || m[1]) - 1));
  }
  return out;
}

// pointer selection: click, shift+click range, ctrl/cmd+click toggle, drag to select
function cellAt(e) {
  const t = document.elementFromPoint(e.clientX, e.clientY);
  return t && t.classList && t.classList.contains("bulb") ? +t.dataset.i : null;
}
function stripDown(e) {
  const i = cellAt(e);
  if (i == null || e.button !== 0) return;
  e.preventDefault();
  if (e.shiftKey && L.anchor != null) { select(range(L.anchor, i), e.ctrlKey || e.metaKey ? "add" : "set"); return; }
  const additive = e.ctrlKey || e.metaKey;
  const removing = additive && L.sel.has(i);
  L.drag = { mode: removing ? "remove" : additive ? "add" : "set", start: i, base: new Set(L.sel) };
  L.anchor = i;
  select([i], removing ? "remove" : additive ? "add" : "set");
  $("#lStrip").setPointerCapture(e.pointerId);
}
function stripMove(e) {
  if (!L.drag) return;
  const i = cellAt(e);
  if (i == null) return;
  const span = range(L.drag.start, i);
  L.sel = new Set(L.drag.mode === "set" ? [] : L.drag.base);
  span.forEach(k => L.drag.mode === "remove" ? L.sel.delete(k) : L.sel.add(k));
  paintCells();
}
function stripUp() { L.drag = null; }

// ---------- colour changes ----------
function paintColor() {
  return [...hexRgb($("#lColor").value), +$("#lWhite").value, +$("#lBri").value];
}
function lightsOutputs() {
  $("#lWhiteOut").textContent = pct($("#lWhite").value);
  $("#lBriOut").textContent = pct($("#lBri").value);
}
function snapshot() {
  L.undo.push(L.colors.map(c => [...c]));
  if (L.undo.length > 60) L.undo.shift();
  L.redo = [];
  undoButtons();
}
function undoButtons() { $("#lUndo").disabled = !L.undo.length; $("#lRedo").disabled = !L.redo.length; }
function restore(from, to) {
  if (!from.length) return;
  to.push(L.colors.map(c => [...c]));
  const prev = from.pop();
  const changed = [];
  prev.forEach((c, i) => { if (!L.colors[i] || !sameColor(c, L.colors[i])) changed.push(i); });
  if (prev.length !== L.colors.length) { L.colors = prev; setCount(prev.length); }
  else L.colors = prev;
  setDirtyL(true); paintCells(); undoButtons(); live(changed);
}
function setColors(indices, colorFor) {
  if (!indices.length) return;
  snapshot();
  const changed = [];
  indices.forEach((i, k) => {
    const c = colorFor(i, k);
    if (!sameColor(c, L.colors[i])) { L.colors[i] = c; changed.push(i); }
  });
  setDirtyL(true);
  paintCells(changed);
  live(changed);
}
const sortedSel = () => [...L.sel].sort((a, b) => a - b);
function applyToSelected() { const c = paintColor(); setColors(sortedSel(), () => [...c]); }
function offSelected() { setColors(sortedSel(), () => [...OFF]); }
function blendSelected() {
  const idx = sortedSel(), a = L.colors[idx[0]], b = L.colors[idx[idx.length - 1]];
  if (sameColor(a, b)) { toast("The first and last selected bulbs are the same colour, so there's nothing to blend", true); return; }
  setColors(idx, (i, k) => a.map((v, j) => Math.round(v + (b[j] - v) * k / (idx.length - 1))));
}
function selectSimilar() {
  const cols = sortedSel().map(i => L.colors[i]);
  select(L.colors.map((c, i) => cols.some(x => sameColor(x, c)) ? i : -1).filter(i => i >= 0), "add");
}

// ---------- sending ----------
// Live mode sends only the bulbs that changed. Changes made while a send is in flight are
// merged and sent next, so dragging a slider doesn't queue hundreds of requests.
function live(indices) {
  if (!$("#lLive").checked || !indices.length) return;
  indices.forEach(i => L.pending.set(i, L.colors[i]));
  flushLive();
}
async function flushLive() {
  if (L.sending || !L.pending.size) return;
  L.sending = true;
  const items = [...L.pending].filter(([i]) => i < L.count);
  L.pending.clear();
  try {
    if (items.length > L.count / 2) await api("POST", "/api/lamps/show", { colors: L.colors });   // cheaper as a whole strip
    else await api("POST", "/api/lamps/set", { items, enter: !L.entered });
    L.entered = true;
  } catch (e) { toast(e.message, true); }
  L.sending = false;
  if (L.pending.size) flushLive();
}
async function sendAll(store = false) {
  const btn = store ? $("#lStore") : $("#lSend"), label = btn.textContent;
  if (store && !confirm(`Store this layout (${plural(L.count, "bulb")}) on the controller?`)) return;
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    const named = L.layoutId && !L.dirty ? (L.layouts.find(l => l.id === L.layoutId) || {}).name : null;
    await api("POST", "/api/lamps/show", { colors: L.colors, store, name: named });
    L.entered = true;
    toast(store ? "Stored on the controller" : `Sent ${plural(L.count, "bulb")} to the lights`);
  } catch (e) { toast(e.message, true); }
  btn.disabled = false; btn.textContent = label;
}

// ---------- groups ----------
async function loadGroups() { L.groups = await api("GET", "/api/lamps/groups"); renderGroups(); }
function renderGroups() {
  const box = $("#lGroups");
  if (!L.groups.length) {
    box.replaceChildren(el("li", { class: "muted small empty-li" }, "No groups yet. Select some bulbs and choose Save selection."));
    return;
  }
  box.replaceChildren(...L.groups.map(g => {
    const pick = el("button", { type: "button", class: "gpick", title: "Select these bulbs (Shift+click to add to the selection)",
      onclick: e => { select(g.lamps, e.shiftKey || e.ctrlKey || e.metaKey ? "add" : "set"); L.anchor = g.lamps[0] ?? null; } },
      el("span", { class: "gname" }, g.name), el("span", { class: "count" }, String(g.lamps.length)));
    const menu = el("details", { class: "gmenu" },
      el("summary", { "aria-label": `Options for ${g.name}`, title: "Options" }, "⋯"),
      el("div", { class: "gmenu-pop" },
        el("button", { type: "button", class: "ghost", onclick: () => updateGroup(g, { lamps: sortedSel() }) }, "Replace with selection"),
        el("button", { type: "button", class: "ghost", onclick: () => updateGroup(g, { lamps: [...new Set([...g.lamps, ...L.sel])] }) }, "Add selection"),
        el("button", { type: "button", class: "ghost", onclick: () => updateGroup(g, { lamps: g.lamps.filter(i => !L.sel.has(i)) }) }, "Remove selection"),
        el("button", { type: "button", class: "ghost", onclick: () => { const n = prompt("Group name", g.name); if (n && n.trim()) updateGroup(g, { name: n.trim() }); } }, "Rename"),
        el("button", { type: "button", class: "ghost danger", onclick: () => deleteGroup(g) }, "Delete")));
    return el("li", { class: "gitem" }, pick, menu);
  }));
}
async function newGroup() {
  if (!L.sel.size) return;
  const name = prompt(`Name for this group of ${plural(L.sel.size, "bulb")}`, `Group ${L.groups.length + 1}`);
  if (!name || !name.trim()) return;
  try { await api("POST", "/api/lamps/groups", { name: name.trim(), lamps: sortedSel() }); await loadGroups(); toast("Group saved"); }
  catch (e) { toast(e.message, true); }
}
async function updateGroup(g, change) {
  const body = { ...g, ...change };
  if (change.lamps && !change.lamps.length && !confirm(`That leaves ${g.name} with no bulbs. Save it anyway?`)) return;
  try { await api("PUT", `/api/lamps/groups/${g.id}`, body); await loadGroups(); toast(`${body.name} updated`); }
  catch (e) { toast(e.message, true); }
}
async function deleteGroup(g) {
  if (!confirm(`Delete the group "${g.name}"? The bulbs themselves don't change.`)) return;
  try { await api("DELETE", `/api/lamps/groups/${g.id}`); await loadGroups(); toast("Group deleted"); }
  catch (e) { toast(e.message, true); }
}

// ---------- layouts ----------
function setDirtyL(d) { L.dirty = d; renderLayouts(); }
async function loadLayouts() { L.layouts = await api("GET", "/api/lamps/layouts"); renderLayouts(); }
function renderLayouts() {
  const box = $("#lLayouts");
  if (!L.layouts.length) {
    box.replaceChildren(el("li", { class: "muted small empty-li" }, "No layouts yet. Colour some bulbs and choose Save current."));
    return;
  }
  box.replaceChildren(...L.layouts.map(l => {
    const active = l.id === L.layoutId;
    const pick = el("button", { type: "button", class: "gpick", title: "Load this layout",
      onclick: () => openLayout(l.id) },
      el("span", { class: "gname" }, l.name, active && L.dirty ? el("span", { class: "dirty" }, " · edited") : ""),
      el("span", { class: "count" }, String(l.count)), strip(l.preview));
    const menu = el("details", { class: "gmenu" },
      el("summary", { "aria-label": `Options for ${l.name}`, title: "Options" }, "⋯"),
      el("div", { class: "gmenu-pop" },
        el("button", { type: "button", class: "ghost", onclick: () => showLayout(l.id) }, "Show on lights"),
        el("button", { type: "button", class: "ghost", onclick: () => overwriteLayout(l) }, "Save current bulbs here"),
        el("button", { type: "button", class: "ghost", onclick: () => renameLayout(l) }, "Rename"),
        el("button", { type: "button", class: "ghost danger", onclick: () => deleteLayout(l) }, "Delete")));
    return el("li", { class: "gitem layout" + (active ? " active" : "") }, pick, menu);
  }));
}
async function openLayout(id) {
  if (L.dirty && !confirm("Replace the current bulb colours with this layout? Unsaved changes are lost (Undo brings them back).")) return;
  const l = await api("GET", `/api/lamps/layouts/${id}`);
  snapshot();
  if (l.colors.length !== L.count) {
    toast(`This layout has ${plural(l.colors.length, "bulb")}; your lights have ${L.count}. Extra bulbs are left off.`);
  }
  const cols = l.colors.slice(0, L.count);
  while (cols.length < L.count) cols.push([...OFF]);
  L.colors = cols; L.layoutId = id;
  setDirtyL(false); paintCells();
  if ($("#lLive").checked) sendAll();
}
async function showLayout(id) {
  try {
    const l = await api("GET", `/api/lamps/layouts/${id}`);
    await api("POST", "/api/lamps/show", { colors: l.colors.slice(0, L.count), name: l.name });
    L.entered = true; toast(`Showing ${l.name}`);
  } catch (e) { toast(e.message, true); }
}
async function newLayout() {
  const name = prompt("Name for this layout", L.layoutId ? "" : `Layout ${L.layouts.length + 1}`);
  if (!name || !name.trim()) return;
  try {
    const l = await api("POST", "/api/lamps/layouts", { name: name.trim(), colors: L.colors });
    L.layoutId = l.id; L.dirty = false; await loadLayouts(); toast("Layout saved");
  } catch (e) { toast(e.message, true); }
}
async function overwriteLayout(l) {
  if (!confirm(`Save the current bulbs over "${l.name}"?`)) return;
  try {
    await api("PUT", `/api/lamps/layouts/${l.id}`, { name: l.name, colors: L.colors });
    L.layoutId = l.id; L.dirty = false; await loadLayouts(); toast(`${l.name} saved`);
  } catch (e) { toast(e.message, true); }
}
async function renameLayout(l) {
  const name = prompt("Layout name", l.name);
  if (!name || !name.trim()) return;
  const full = await api("GET", `/api/lamps/layouts/${l.id}`);
  try { await api("PUT", `/api/lamps/layouts/${l.id}`, { name: name.trim(), colors: full.colors }); await loadLayouts(); }
  catch (e) { toast(e.message, true); }
}
async function deleteLayout(l) {
  if (!confirm(`Delete the layout "${l.name}"? This can't be undone.`)) return;
  try {
    await api("DELETE", `/api/lamps/layouts/${l.id}`);
    if (L.layoutId === l.id) L.layoutId = null;
    await loadLayouts(); toast("Layout deleted");
  } catch (e) { toast(e.message, true); }
}

// ---------- wiring ----------
function initLights(meta) {
  L.meta = meta;
  $("#lCount").max = meta.max_lamps;
  if (matchMedia("(max-width: 820px)").matches) $("#lPerRow").value = 25;
  setCount(meta.lamp_count, false);
  lightsOutputs();
  presetButtons($("#lPresets"), ([r, g, b, w]) => {
    $("#lColor").value = rgbHex(r, g, b); $("#lWhite").value = w; lightsOutputs();
    if (L.sel.size) applyToSelected();
  });
  ["#lWhite", "#lBri"].forEach(s => $(s).addEventListener("input", lightsOutputs));
  $("#lCount").addEventListener("change", () => setCount(+$("#lCount").value));
  $("#lPerRow").addEventListener("change", renderStrip);
  const strip = $("#lStrip");
  strip.addEventListener("pointerdown", stripDown);
  strip.addEventListener("pointermove", stripMove);
  strip.addEventListener("pointerup", stripUp);
  strip.addEventListener("pointercancel", stripUp);
  $("#lAll").onclick = () => select(range(0, L.count - 1));
  $("#lNone").onclick = () => select([]);
  $("#lInvert").onclick = () => select(range(0, L.count - 1), "toggle");
  $("#lSimilar").onclick = selectSimilar;
  $("#lEvery").onclick = () => {
    const on = Math.max(1, +$("#lEveryOn").value || 1), off = Math.max(0, +$("#lEveryOff").value || 0);
    select(range(0, L.count - 1).filter(i => i % (on + off) < on));
  };
  const goRange = () => {
    const r = parseRanges($("#lRange").value);
    if (!r) { toast("Use bulb numbers and ranges, like 1-20, 35, 40-60", true); return; }
    select(r); L.anchor = r[0] ?? null;
  };
  $("#lRangeGo").onclick = goRange;
  $("#lRange").addEventListener("keydown", e => { if (e.key === "Enter") goRange(); });
  $("#lApply").onclick = applyToSelected;
  $("#lOff").onclick = offSelected;
  $("#lGradient").onclick = blendSelected;
  $("#lClear").onclick = () => { if (confirm("Turn every bulb off in this layout?")) setColors(range(0, L.count - 1), () => [...OFF]); };
  $("#lUndo").onclick = () => restore(L.undo, L.redo);
  $("#lRedo").onclick = () => restore(L.redo, L.undo);
  $("#lSend").onclick = () => sendAll(false);
  $("#lStore").onclick = () => sendAll(true);
  $("#lGroupNew").onclick = newGroup;
  $("#lLayoutNew").onclick = newLayout;
  // turning live on sends everything so the lights match the screen
  $("#lLive").addEventListener("change", () => { if ($("#lLive").checked) sendAll(); });
  document.addEventListener("lamp-count", e => { if (e.detail && e.detail !== L.count) setCount(e.detail, false); });
  document.addEventListener("keydown", e => {
    if (document.body.dataset.tab !== "lights" || e.target.closest("input, select, textarea")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? restore(L.redo, L.undo) : restore(L.undo, L.redo); }
    else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); restore(L.redo, L.undo); }
    else if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); select(range(0, L.count - 1)); }
    else if (e.key === "Escape") select([]);
  });
  // close any open ⋯ menu when clicking elsewhere
  document.addEventListener("click", e => $$(".gmenu[open]").forEach(d => { if (!d.contains(e.target)) d.open = false; }));
  undoButtons();
  loadGroups().catch(e => toast(e.message, true));
  loadLayouts().catch(e => toast(e.message, true));
}
