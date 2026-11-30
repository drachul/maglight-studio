/* Maglight Studio: helpers shared by every tab */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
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

const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const pct = v => Math.round(v / 2.55) + "%";
// Colour presets used by the control and lights tabs: [label, r, g, b, w]
const PRESETS = [
  ["Warm white", 0, 0, 0, 255], ["Bright white", 255, 255, 255, 255], ["Soft white", 255, 200, 140, 120],
  ["Red", 255, 0, 0, 0], ["Orange", 255, 90, 0, 0], ["Amber", 255, 160, 20, 0], ["Yellow", 255, 220, 0, 0],
  ["Green", 0, 255, 0, 0], ["Teal", 0, 200, 160, 0], ["Blue", 0, 0, 255, 0], ["Purple", 140, 0, 255, 0],
  ["Pink", 255, 40, 140, 0],
];
function presetButtons(box, onPick) {
  box.replaceChildren(...PRESETS.map(([name, r, g, b, w]) => {
    const css = cssColor([r, g, b, w, 255]);
    return el("button", { type: "button", class: "preset", title: name, "aria-label": name,
      style: `background:${css};--glow:${css}`, onclick: () => onPick([r, g, b, w]) });
  }));
}
// Device status pill in the header; tabs can listen for "device-status".
const device = { status: null };
async function refreshDevice() {
  const p = $("#devStatus");
  try {
    const s = await api("GET", "/api/device/status");
    device.status = s;
    if (s.fake) { p.textContent = "Test mode (no controller)"; p.className = "pill"; }
    else if (s.online) { p.textContent = s.dps && s.dps["20"] === false ? "Lights off" : "Lights on"; p.className = "pill ok"; p.title = ""; }
    else { p.textContent = "Lights unreachable"; p.className = "pill bad"; p.title = s.error || ""; }
  } catch (e) { device.status = { online: false }; p.textContent = "Lights unreachable"; p.className = "pill bad"; }
  document.dispatchEvent(new CustomEvent("device-status", { detail: device.status }));
}
