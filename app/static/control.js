/* Maglight Studio: Control tab (power, brightness, speed, solid colour, controller setup) */
const control = { settings: null, meta: null, locked: true };

// The On/Off toggle shows the controller's current state (neither is pressed until it's known).
function showPower(on) {
  $("#powerOn").setAttribute("aria-pressed", on === true ? "true" : "false");
  $("#powerOff").setAttribute("aria-pressed", on === false ? "true" : "false");
}
async function setPower(on) {
  const was = $("#powerOn").getAttribute("aria-pressed") === "true" ? true
    : $("#powerOff").getAttribute("aria-pressed") === "true" ? false : null;
  if (was === on) return;
  showPower(on);                                  // show it straight away
  try { await api("POST", "/api/device/power", { on }); toast(on ? "Lights on" : "Lights off"); }
  catch (e) { showPower(was); toast(e.message, true); }
  refreshDevice();
}
function controlOutputs() {
  $("#gBriOut").textContent = pct($("#gBri").value);
  $("#gSpeedOut").textContent = $("#gSpeed").value + (+$("#gSpeed").value === 10 ? " (fastest)" : "");
  $("#gWhiteOut").textContent = pct($("#gWhite").value);
}
const sendBrightness = debounce(async v => {
  try { await api("POST", "/api/device/brightness", { value: v }); } catch (e) { toast(e.message, true); }
}, 250);
const sendSpeed = debounce(async v => {
  try { await api("POST", "/api/device/speed", { value: v }); } catch (e) { toast(e.message, true); }
}, 250);
// Store what's showing on the controller (E5 00); nothing else Studio sends is stored.
async function keepShowing() {
  const b = $("#gKeep"); b.disabled = true;
  try { await api("POST", "/api/device/save"); toast("Stored: this comes back after a restart"); }
  catch (e) { toast(e.message, true); }
  b.disabled = false;
}
async function sendSolid(rgbw) {
  try { await api("POST", "/api/device/color", { color: rgbw }); toast("Colour set"); refreshDevice(); }
  catch (e) { toast(e.message, true); }
}

function renderInfo(s) {
  const m = control.meta, rows = [];
  const add = (k, v) => rows.push(el("dt", {}, k), el("dd", {}, v == null || v === "" ? "—" : String(v)));
  if (!s) {
    add("Status", "Reading…");
  } else if (!s.online) {
    add("Status", s.error ? `Not answering (${s.error})` : "Not answering");
    add("Address", m.device.ip || "not set");
  } else {
    add("Status", s.fake ? "Test mode (no controller)" : "Online");
    add("Address", m.device.ip || (s.fake ? "test mode" : ""));
    add("Bulbs", s.count);
    add("Colour order", m.colour_orders[s.colour_order]);
    add("Bulb chip", m.ic_types[s.ic_type]);
    add("White channel", s.white_channel ? "Yes" : "No");
    add("Firmware", s.version != null ? "V" + s.version : null);
  }
  $("#gInfo").replaceChildren(...rows);
}
async function readSettings(quiet = false) {
  const btn = $("#gRefresh"); btn.disabled = true; btn.textContent = "Reading…";
  ["#gConfigSave", "#gRestart"].forEach(s => $(s).disabled = true);
  try {
    const s = await api("GET", "/api/device/settings");
    control.settings = s;
    renderInfo(s);
    document.dispatchEvent(new CustomEvent("controller-settings", { detail: s }));
    if (s.online) {
      showPower(s.power);
      $("#gBri").value = s.brightness; $("#gSpeed").value = Math.max(1, Math.min(10, s.speed || 5));
      $("#gCount").value = s.count; $("#gOrder").value = s.colour_order; $("#gIC").value = s.ic_type;
      controlOutputs();
      document.dispatchEvent(new CustomEvent("lamp-count", { detail: s.fake ? s.saved_count : s.count }));
    } else {
      $("#gCount").value = s.saved_count;
      if (!quiet) toast("The controller didn't answer the settings query", true);
    }
  } catch (e) { if (!quiet) toast(e.message, true); }
  btn.disabled = false; btn.textContent = "Read again";
  // setup can only be saved once the current values have been read
  $("#gConfigSave").disabled = !(control.settings && control.settings.online);
  $("#gRestart").disabled = false;
}
async function saveConfig() {
  if (control.locked) return;
  const s = control.settings;
  if (!s || !s.online) { toast("Read the settings from the controller before changing them", true); return; }
  const body = {};
  const n = +$("#gCount").value, order = +$("#gOrder").value, ic = +$("#gIC").value;
  if (!(n >= 1 && n <= control.meta.max_lamps)) { toast(`Number of bulbs must be 1 to ${control.meta.max_lamps}`, true); return; }
  if (n !== s.count) body.count = n;
  if (order !== s.colour_order) body.colour_order = order;
  if (ic !== s.ic_type) body.ic_type = ic;
  if (!Object.keys(body).length) { toast("Nothing has changed"); return; }
  const labels = { count: `Bulbs: ${n}`, colour_order: `Colour order: ${control.meta.colour_orders[order]}`,
                   ic_type: `Bulb chip: ${control.meta.ic_types[ic]}` };
  if (!confirm(`Change the controller's setup?\n\n${Object.keys(body).map(k => labels[k]).join("\n")}`)) return;
  try {
    await api("POST", "/api/device/config", body);
    toast("Saved to the controller");
    if (body.count) document.dispatchEvent(new CustomEvent("lamp-count", { detail: n }));
    setTimeout(() => { if (!control.locked) readSettings(true); }, 1500);
  } catch (e) { toast(e.message, true); }
}

// The controller card starts locked: settings are read on load (for the sliders and bulb
// count) but stay hidden, and nothing can be changed until it's unlocked. Unlocking reads
// them again so changes start from fresh values. Saving and restarting still ask first.
function setLocked(locked) {
  control.locked = locked;
  $("#gController").classList.toggle("locked", locked);
  $("#gBody").hidden = locked;
  $("#gLockedNote").hidden = !locked;
  $("#gLockState").textContent = locked ? "Locked" : "Unlocked";
  $("#gLock").textContent = locked ? "Unlock" : "Lock";
  $("#gLock").setAttribute("aria-expanded", locked ? "false" : "true");
  if (!locked) { renderInfo(null); readSettings(); }
}

function initControl(meta) {
  control.meta = meta;
  $("#gOrder").replaceChildren(...meta.colour_orders.map((o, i) => el("option", { value: i }, o)));
  $("#gIC").replaceChildren(...meta.ic_types.map((o, i) => el("option", { value: i }, o)));
  $("#gBri").value = 255; $("#gSpeed").value = 5; $("#gCount").value = meta.lamp_count;
  controlOutputs();
  $("#powerOn").onclick = () => setPower(true); $("#powerOff").onclick = () => setPower(false);
  $("#gKeep").onclick = keepShowing;
  $("#gBri").addEventListener("input", () => { controlOutputs(); sendBrightness(+$("#gBri").value); });
  $$("[data-bri]").forEach(b => b.onclick = () => { $("#gBri").value = b.dataset.bri; controlOutputs(); sendBrightness(+b.dataset.bri); });
  $("#gSpeed").addEventListener("input", () => { controlOutputs(); sendSpeed(+$("#gSpeed").value); });
  $("#gWhite").addEventListener("input", controlOutputs);
  $("#gColorSend").onclick = () => sendSolid([...hexRgb($("#gColor").value), +$("#gWhite").value]);
  presetButtons($("#gPresets"), ([r, g, b, w]) => {
    $("#gColor").value = rgbHex(r, g, b); $("#gWhite").value = w; controlOutputs(); sendSolid([r, g, b, w]);
  });
  $("#gRefresh").onclick = () => readSettings();
  $("#gConfigSave").onclick = saveConfig;
  $("#gLock").onclick = () => setLocked(!control.locked);
  $("#gRestart").onclick = async () => {
    if (control.locked || !confirm("Restart the controller? The lights go out for a few seconds.")) return;
    try { await api("POST", "/api/device/restart"); toast("Restarting the controller"); } catch (e) { toast(e.message, true); }
  };
  document.addEventListener("device-status", e => {
    const s = e.detail;
    if (s && s.online && s.dps && "20" in s.dps) showPower(s.dps["20"]);
  });
  setLocked(true);
  readSettings(true);
}
