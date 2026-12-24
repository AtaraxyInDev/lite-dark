// Popup de Lite Dark: alternar, añadir/quitar sitios de la lista negra y verla.
const $ = (id) => document.getElementById(id);
let host = null, tabId = null;

function normEntry(raw) {
  try {
    const s = String(raw || "").trim().toLowerCase().replace(/^.*:\/\//, "").replace(/^[\*\.]*/, "");
    return new URL("http://" + s).hostname.toLowerCase() || null;
  } catch (_) { return null; }
}
const inList = (list, h) => list.some((e) => h === e || h.endsWith("." + e));
const save = (patch) => chrome.storage.local.set(patch);

async function loadState() {
  const { sites = {}, blacklist = [], exceptions = [] } = await chrome.storage.local.get(["sites", "blacklist", "exceptions"]);
  const bl = Array.isArray(blacklist) ? blacklist : [];
  const ex = Array.isArray(exceptions) ? exceptions : [];
  const excluded = host && inList(bl, host) && !ex.includes(host);
  $("site").textContent = host ? host : "Esta pestaña no admite la extensión.";
  $("status").textContent = !host ? ""
    : excluded ? "Excluido: no se aplica el modo oscuro."
    : ex.includes(host) ? "Excepción: activado pese a su dominio padre."
    : sites[host] === "on" ? "Activado manualmente."
    : sites[host] === "off" ? "Desactivado manualmente."
    : "Automático: se aplica solo si la web es clara.";
  $("toggle").disabled = !host;
  $("blacklistBtn").disabled = !host;
  $("blacklistBtn").textContent = excluded ? "Quitar de lista negra" : "Añadir a lista negra";
  $("list").innerHTML = "";
  for (const e of [...bl].sort()) {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.textContent = e;
    const btn = document.createElement("button");
    btn.className = "x"; btn.textContent = "×"; btn.title = "Quitar";
    btn.onclick = async () => { await save({ blacklist: bl.filter((x) => x !== e) }); refresh(); };
    li.append(span, btn);
    $("list").appendChild(li);
  }
  $("empty").style.display = bl.length ? "none" : "";
  return { bl, ex };
}

async function refresh() { await loadState(); }

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.url && /^https?:/.test(tab.url)) { host = new URL(tab.url).hostname.toLowerCase(); tabId = tab.id; }
  await loadState();
}

$("toggle").onclick = async () => {
  if (tabId == null) return;
  try { await chrome.tabs.sendMessage(tabId, { type: "toggle" }); } catch (_) {}
  await refresh();
};

$("blacklistBtn").onclick = async () => {
  if (!host) return;
  const { bl, ex } = await loadState();
  if (inList(bl, host) && !ex.includes(host)) {
    if (bl.includes(host)) await save({ blacklist: bl.filter((e) => e !== host) });
    else if (!ex.includes(host)) await save({ exceptions: [...ex, host] }); // excepción: solo este host exacto
  } else {
    const e = normEntry(host);
    if (e && !bl.includes(e)) await save({ blacklist: [...bl, e] });
    if (ex.includes(host)) await save({ exceptions: ex.filter((x) => x !== host) });
  }
  await refresh();
};

$("addBtn").onclick = async () => {
  const e = normEntry($("newHost").value);
  if (!e) return;
  const { blacklist = [], exceptions = [] } = await chrome.storage.local.get(["blacklist", "exceptions"]);
  if (!blacklist.includes(e)) await save({ blacklist: [...blacklist, e] });
  if (exceptions.includes(e)) await save({ exceptions: exceptions.filter((x) => x !== e) });
  $("newHost").value = "";
  await refresh();
};

$("newHost").addEventListener("keydown", (ev) => { if (ev.key === "Enter") $("addBtn").click(); });

init();
