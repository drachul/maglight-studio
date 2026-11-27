/* Maglight Studio UI */
const $ = s => document.querySelector(s);
const state = { meta: null, folderCache: {}, openFolders: new Set(), current: null, sel: -1, dirty: false };
const preview = new MaglightPreview.HousePreview($("#house"));

// ---------- helpers ----------
async function api(method, url, body) {
  const opt = { method, headers: {} };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
  const r = await fetch(url, opt);
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
  if (!r.ok) throw new Error(data.detail || `${r.status} ${r.statusText}`);
  return data;
}
let toastTimer;
function toast(msg, error = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast show" + (error ? " error" : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = "toast", error ? 6000 : 2500);
}
const hex2 = v => v.toString(16).padStart(2, "0");
const rgbHex = (r, g, b) => "#" + hex2(r) + hex2(g) + hex2(b);
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
const cssColor = c => { const [r, g, b] = MaglightPreview.toRGB(c); return `rgb(${r | 0},${g | 0},${b | 0})`; };
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  kids.flat().forEach(k => e.append(k instanceof Node ? k : document.createTextNode(k)));
  return e;
}
function strip(colors) {
  return el("div", { class: "strip", "aria-hidden": "true" },
    colors.slice(0, 16).map(c => el("span", { style: `background:${cssColor(c)}` })));
}

// ---------- device ----------
async function refreshDevice() {
  const p = $("#devStatus");
  try {
    const s = await api("GET", "/api/device/status");
    if (s.fake) { p.textContent = "Test mode (no controller)"; p.className = "pill"; }
    else if (s.online) { p.textContent = s.dps && s.dps["20"] === false ? "Lights off" : "Lights on"; p.className = "pill ok"; }
    else { p.textContent = "Lights unreachable"; p.className = "pill bad"; p.title = s.error || ""; }
  } catch (e) { p.textContent = "Lights unreachable"; p.className = "pill bad"; }
}
async function power(on) {
  try { await api("POST", "/api/device/power", { on }); toast(on ? "Lights on" : "Lights off"); refreshDevice(); }
  catch (e) { toast(e.message, true); }
}

// ---------- library ----------
async function renderLibrary() {
  const box = $("#folders");
  const q = $("#search").value.trim();
  box.replaceChildren();
  if (q) {
    const list = await api("GET", "/api/patterns?q=" + encodeURIComponent(q));
    if (!list.length) { box.append(el("p", { class: "muted" }, "No patterns match that search.")); return; }
    const groups = {};
    list.forEach(p => (groups[p.folder] = groups[p.folder] || []).push(p));
    Object.entries(groups).forEach(([f, ps]) => box.append(folderNode({ name: f, count: ps.length, exported: ps.filter(p => p.export).length }, ps)));
    return;
  }
  const folders = await api("GET", "/api/folders");
  const dl = $("#folderList"); dl.replaceChildren(...folders.map(f => el("option", { value: f.name })));
  if (!folders.length) {
    box.append(el("p", { class: "muted" }, "Your library is empty. Start a new pattern, or import the Magnificent app's library from the Home Assistant panel."));
    return;
  }
  for (const f of folders) {
    const cached = state.openFolders.has(f.name) ? await loadFolder(f.name) : null;
    box.append(folderNode(f, cached));
  }
}
async function loadFolder(name, force = false) {
  if (force || !state.folderCache[name]) state.folderCache[name] = await api("GET", "/api/patterns?folder=" + encodeURIComponent(name));
  return state.folderCache[name];
}
function folderNode(f, patterns) {
  const all = f.exported === f.count && f.count > 0;
  const cb = el("input", { type: "checkbox", "aria-label": `Export all of ${f.name} to Home Assistant`, checked: all });
  cb.indeterminate = f.exported > 0 && !all;
  cb.addEventListener("click", e => e.stopPropagation());
  cb.addEventListener("change", async () => {
    await api("POST", "/api/folders/export", { folder: f.name, export: cb.checked });
    delete state.folderCache[f.name];
    toast(cb.checked ? `All of ${f.name} will be exported` : `${f.name} removed from export`);
    renderLibrary();
  });
  const summary = el("summary", {},
    el("span", { class: "folder-name" }, f.name),
    el("span", { class: "count" }, String(f.count)),
    el("label", { class: "fexport", title: "Include this folder in the Home Assistant export", onclick: e => e.stopPropagation() }, cb, "HA"));
  const det = el("details", { class: "folder", open: !!patterns }, summary);
  const list = el("ul", { class: "patterns" });
  det.append(list);
  if (patterns) fillPatterns(list, patterns);
  det.addEventListener("toggle", async () => {
    if (det.open) { state.openFolders.add(f.name); if (!list.children.length) fillPatterns(list, await loadFolder(f.name)); }
    else state.openFolders.delete(f.name);
  });
  return det;
}
function fillPatterns(list, patterns) {
  list.replaceChildren(...patterns.map(p => {
    const play = el("button", { class: "ghost play", type: "button", title: "Play on the house", "aria-label": `Play ${p.name} on the house`,
      onclick: async e => { e.stopPropagation(); try { await api("POST", `/api/patterns/${p.id}/play`); toast(`Playing ${p.name}`); } catch (err) { toast(err.message, true); } } }, "Play");
    const row = el("li", { class: "prow" + (state.current && state.current.id === p.id ? " active" : ""), tabindex: "0",
      onclick: () => openPattern(p.id), onkeydown: e => { if (e.key === "Enter") openPattern(p.id); } },
      el("div", {}, el("div", { class: "pname" }, p.name, p.export ? el("span", { class: "ha-dot", title: "Included in Home Assistant export" }) : ""), strip(p.colors)),
      play);
    row.dataset.id = p.id;
    return row;
  }));
}

// ---------- editor ----------
function confirmDiscard() { return !state.dirty || confirm("Discard unsaved changes to this pattern?"); }
async function openPattern(id) {
  if (!confirmDiscard()) return;
  const p = await api("GET", `/api/patterns/${id}`);
  load(p);
}
function newPattern() {
  if (!confirmDiscard()) return;
  load({ id: null, folder: "My patterns", name: "", effect: 3, speed: 5, direction: 0, brightness: 255,
         bg: [0, 0, 0, 0], colors: [[255, 0, 0, 0, 255], [0, 255, 0, 0, 255], [255, 255, 255, 0, 255]], export: false });
  $("#name").focus();
}
function load(p) {
  state.current = structuredClone(p);
  state.sel = -1;
  $("#emptyEditor").hidden = true; $("#form").hidden = false;
  $("#name").value = p.name; $("#folder").value = p.folder;
  $("#effect").value = p.effect; fillDirections();
  $("#direction").value = p.direction;
  $("#speed").value = p.speed; $("#brightness").value = p.brightness;
  $("#bgColor").value = rgbHex(...p.bg.slice(0, 3)); $("#bgWhite").value = p.bg[3];
  $("#export").checked = p.export;
  $("#delete").hidden = $("#saveCopy").hidden = !p.id;
  setDirty(false); outputs(); renderSwatches(); changed(false);
  document.querySelectorAll(".prow").forEach(r => r.classList.toggle("active", +r.dataset.id === p.id));
}
function fillDirections() {
  const e = state.meta.effects.find(x => x.id === +$("#effect").value);
  const sel = $("#direction"); const prev = +sel.value;
  if (e.type === 1) {
    $("#dirWrap").firstChild.textContent = "Spacing ";
    sel.replaceChildren(...Object.entries(state.meta.spacing).map(([k, s]) => el("option", { value: k }, `${s.on} on, ${s.off} off`)));
  } else {
    $("#dirWrap").firstChild.textContent = "Direction ";
    const dirs = e.directions;
    const keep = state.current && dirs.indexOf(state.current.direction) < 0 && state.current.effect === e.id ? [state.current.direction] : [];
    sel.replaceChildren(...[...dirs, ...keep].map(d => el("option", { value: d }, state.meta.directions[d])));
    sel.disabled = dirs.length + keep.length < 2;
  }
  if ([...sel.options].some(o => +o.value === prev)) sel.value = prev;
}
function outputs() {
  $("#speedOut").textContent = $("#speed").value + (+$("#speed").value === 10 ? " (fastest)" : "");
  $("#briOut").textContent = Math.round($("#brightness").value / 2.55) + "%";
  $("#bgWhiteOut").textContent = "white " + Math.round($("#bgWhite").value / 2.55) + "%";
}
function setDirty(d) { state.dirty = d; $("#dirty").hidden = !d; }
let cmdTimer;
function changed(markDirty = true) {
  const c = state.current;
  c.name = $("#name").value; c.folder = $("#folder").value;
  c.effect = +$("#effect").value; c.direction = +$("#direction").value;
  c.speed = +$("#speed").value; c.brightness = +$("#brightness").value;
  c.bg = [...hexRgb($("#bgColor").value), +$("#bgWhite").value];
  if (markDirty) setDirty(true);
  outputs();
  preview.set(c);
  clearTimeout(cmdTimer);
  cmdTimer = setTimeout(async () => {
    try { $("#cmdHex").textContent = (await api("POST", "/api/command", c)).hex; } catch (e) { $("#cmdHex").textContent = e.message; }
  }, 250);
}
function renderSwatches() {
  const c = state.current, box = $("#swatches");
  box.replaceChildren(...c.colors.map((col, i) => {
    const css = cssColor(col);
    return el("button", { type: "button", class: "sw" + (i === state.sel ? " sel" : ""), style: `background:${css};--glow:${css}`,
      "aria-label": `Colour ${i + 1}`, "aria-pressed": i === state.sel ? "true" : "false", onclick: () => selectColor(i) });
  }));
  if (c.colors.length < state.meta.max_colors)
    box.append(el("button", { type: "button", class: "sw add", "aria-label": "Add colour", onclick: () => {
      c.colors.push([...(c.colors[c.colors.length - 1] || [255, 255, 255, 0, 255])]);
      selectColor(c.colors.length - 1); changed(); } }, "+"));
  $("#colorCount").textContent = `${c.colors.length} of ${state.meta.max_colors}`;
  const ed = $("#colorEdit");
  ed.hidden = state.sel < 0;
  if (state.sel >= 0) {
    const [r, g, b, w, bri] = c.colors[state.sel];
    $("#cColor").value = rgbHex(r, g, b); $("#cWhite").value = w; $("#cBri").value = bri;
    $("#cWhiteOut").textContent = Math.round(w / 2.55) + "%"; $("#cBriOut").textContent = Math.round(bri / 2.55) + "%";
    $("#cLeft").disabled = state.sel === 0; $("#cRight").disabled = state.sel === c.colors.length - 1;
    $("#cDelete").disabled = c.colors.length < 2;
  }
}
function selectColor(i) { state.sel = state.sel === i ? -1 : i; renderSwatches(); }
function editColor() {
  const c = state.current, i = state.sel;
  c.colors[i] = [...hexRgb($("#cColor").value), +$("#cWhite").value, +$("#cBri").value];
  renderSwatches(); changed();
}
function moveColor(d) {
  const c = state.current.colors, i = state.sel, j = i + d;
  [c[i], c[j]] = [c[j], c[i]]; state.sel = j; renderSwatches(); changed();
}

async function save(asCopy = false) {
  const c = structuredClone(state.current);
  if (!c.name.trim()) { toast("Give the pattern a name first", true); $("#name").focus(); return; }
  c.export = $("#export").checked;
  try {
    let saved;
    if (asCopy) { c.name += " (copy)"; c.export = false; saved = await api("POST", "/api/patterns", c); }
    else saved = c.id ? await api("PUT", `/api/patterns/${c.id}`, c) : await api("POST", "/api/patterns", c);
    state.folderCache = {}; state.openFolders.add(saved.folder);
    setDirty(false); load(saved); await renderLibrary();
    toast(asCopy ? "Saved as a copy" : "Saved");
  } catch (e) { toast(e.message, true); }
}
async function del() {
  const c = state.current;
  if (!c.id || !confirm(`Delete "${c.name}"? This can't be undone.`)) return;
  await api("DELETE", `/api/patterns/${c.id}`);
  state.folderCache = {}; setDirty(false);
  state.current = null; preview.set(null);
  $("#form").hidden = true; $("#emptyEditor").hidden = false;
  renderLibrary(); toast("Deleted");
}
async function tryOnHouse() {
  try { await api("POST", "/api/device/play", state.current); toast("Sent to the lights"); }
  catch (e) { toast(e.message, true); }
}
async function toggleExport() {
  const c = state.current;
  if (!c.id) { setDirty(true); return; }        // new pattern: saved with the pattern
  await api("POST", `/api/patterns/${c.id}/export`, { export: $("#export").checked });
  c.export = $("#export").checked;
  delete state.folderCache[c.folder]; renderLibrary();
  toast(c.export ? "Will be exported to Home Assistant" : "Removed from Home Assistant export");
}

// ---------- Home Assistant ----------
async function openHA() {
  const info = await api("GET", "/api/ha");
  $("#haSummary").textContent = info.exported
    ? `${info.exported} pattern${info.exported === 1 ? "" : "s"} marked for export, in ${info.folders.length} folder${info.folders.length === 1 ? "" : "s"}:`
    : "No patterns are marked for export yet. Tick “Include in Home Assistant export” on a pattern, or the HA box next to a folder.";
  $("#haFolders").replaceChildren(...info.folders.map(f => el("li", {}, f)));
  $("#haWhere").textContent = info.can_write
    ? `Writes ${info.tuya_local_path} and ${info.package_path}` + (info.can_reload ? ", then asks Home Assistant to reload." : ". Restart Home Assistant afterwards (no HA_URL/HA_TOKEN set for automatic reload).")
    : "The Home Assistant config folder isn't mounted (HA_CONFIG_DIR), so use the download buttons and copy the files in yourself.";
  $("#haWrite").disabled = !info.can_write || !info.exported;
  $("#dlPkg").hidden = !info.exported;
  $("#haResult").hidden = true;
  $("#haDialog").showModal();
}
async function writeHA() {
  const btn = $("#haWrite"); btn.disabled = true; btn.textContent = "Writing…";
  const out = $("#haResult");
  try {
    const r = await api("POST", "/api/ha/export");
    const lines = [`Wrote ${r.count} patterns to:`, ...r.written.map(w => "  " + w)];
    if (r.reload.length) lines.push("", ...r.reload.map(x => `${x.ok ? "Reloaded" : "Couldn't reload"} ${x.service}${x.detail ? ": " + x.detail : ""}`));
    else lines.push("", "Restart Home Assistant to load the changes.");
    out.textContent = lines.join("\n"); toast("Written to Home Assistant");
  } catch (e) { out.textContent = e.message; toast(e.message, true); }
  out.hidden = false; btn.disabled = false; btn.textContent = "Write to Home Assistant";
}
async function importLibrary() {
  const f = $("#importFile").files[0];
  if (!f) { toast("Choose the DEFAULT-DB-05.db file first", true); return; }
  const fd = new FormData(); fd.append("file", f);
  try { const r = await api("POST", "/api/import", fd); toast(`Imported ${r.imported} patterns`); state.folderCache = {}; renderLibrary(); }
  catch (e) { toast(e.message, true); }
}

// ---------- wiring ----------
async function init() {
  state.meta = await api("GET", "/api/meta");
  window.MAGLIGHT_SPACING = state.meta.spacing;
  $("#effect").replaceChildren(...state.meta.effects.map(e => el("option", { value: e.id }, e.name)));
  ["#name", "#folder", "#speed", "#brightness", "#bgColor", "#bgWhite", "#direction"].forEach(s => $(s).addEventListener("input", () => changed()));
  $("#effect").addEventListener("input", () => { fillDirections(); changed(); });
  ["#cColor", "#cWhite", "#cBri"].forEach(s => $(s).addEventListener("input", editColor));
  $("#cLeft").onclick = () => moveColor(-1); $("#cRight").onclick = () => moveColor(1);
  $("#cDelete").onclick = () => { state.current.colors.splice(state.sel, 1); state.sel = -1; renderSwatches(); changed(); };
  $("#form").addEventListener("submit", e => { e.preventDefault(); save(); });
  $("#saveCopy").onclick = () => save(true);
  $("#delete").onclick = del;
  $("#tryHouse").onclick = tryOnHouse;
  $("#export").addEventListener("change", toggleExport);
  $("#newPattern").onclick = newPattern;
  let st; $("#search").addEventListener("input", () => { clearTimeout(st); st = setTimeout(renderLibrary, 200); });
  $("#powerOn").onclick = () => power(true); $("#powerOff").onclick = () => power(false);
  $("#openHA").onclick = openHA; $("#haWrite").onclick = writeHA; $("#importBtn").onclick = importLibrary;
  window.addEventListener("beforeunload", e => { if (state.dirty) e.preventDefault(); });
  await renderLibrary();
  refreshDevice(); setInterval(refreshDevice, 30000);
  // show something on the roofline before a pattern is picked
  preview.set({ effect: 5, speed: 3, direction: 0, brightness: 255, bg: [0, 0, 0, 0],
                colors: [[255, 190, 90, 0, 255], [255, 120, 40, 0, 200], [255, 230, 180, 0, 255]] });
}
init().catch(e => toast(e.message, true));
