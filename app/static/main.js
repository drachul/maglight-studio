/* Maglight Studio: tabs and start-up */
const TABS = ["control", "lights", "patterns"];
function showTab(name) {
  if (!TABS.includes(name)) name = "control";
  TABS.forEach(t => {
    $(`#tab-${t}`).hidden = t !== name;
    const a = $(`#t-${t}`);
    a.setAttribute("aria-selected", t === name ? "true" : "false");
    a.tabIndex = t === name ? 0 : -1;
  });
  document.body.dataset.tab = name;
  document.dispatchEvent(new CustomEvent("tab-shown", { detail: name }));
}
$(".tabs").addEventListener("keydown", e => {       // arrow keys move between tabs
  const i = TABS.indexOf(document.body.dataset.tab), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (d == null) return;
  const next = TABS[(i + d + TABS.length) % TABS.length];
  location.hash = next; $(`#t-${next}`).focus();
});
window.addEventListener("hashchange", () => showTab(location.hash.slice(1)));

(async () => {
  showTab(location.hash.slice(1));
  const meta = await api("GET", "/api/meta");
  initControl(meta);
  initLights(meta);
  await initPatterns(meta);
  refreshDevice(); setInterval(refreshDevice, 30000);
})().catch(e => toast(e.message, true));
