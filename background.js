// 1) Reenvía el clic del icono / atajo a la pestaña activa.
// 2) Descarga hojas de estilo de otros dominios que la propia página ya carga
//    (el content script no puede leer sus reglas por CORS). Nada más sale a la red.
async function toggle(tab) {
  if (!tab || tab.id == null) return;
  try { await chrome.tabs.sendMessage(tab.id, { type: "toggle" }); } catch (_) {}
}

chrome.action.onClicked.addListener(toggle);

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  toggle(tab);
});

async function fetchCss(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("protocol");
  const res = await fetch(url, { credentials: "omit", cache: "force-cache" });
  if (!res.ok) throw new Error("status");
  const text = await res.text();
  if (text.length > 3_000_000) throw new Error("too big");
  return text;
}

const ICON_ON = { 16: "icons/16.png", 32: "icons/32.png" };
const ICON_OFF = { 16: "icons/off-16.png", 32: "icons/off-32.png" };

function paint(tabId, active, native, blacklisted) {
  chrome.action.setIcon({ tabId, path: active ? ICON_ON : ICON_OFF }).catch(() => {});
  chrome.action.setTitle({
    tabId,
    title: blacklisted ? "Lite Dark: este sitio está en la lista negra (clic para activar)"
      : active ? "Lite Dark: ACTIVO en este sitio (clic para desactivar)"
      : native ? "Lite Dark: esta web ya es oscura (clic para forzar)"
      : "Lite Dark: inactivo en este sitio (clic para activar)",
  }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg && msg.type === "state" && sender.tab) { paint(sender.tab.id, !!msg.active, !!msg.native, !!msg.blacklisted); return; }
  if (!msg || msg.type !== "css" || !sender.tab) return;
  fetchCss(msg.url).then((text) => send({ ok: true, text }), () => send({ ok: false }));
  return true;
});
