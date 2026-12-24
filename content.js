// Lite Dark â€” modo dinÃ¡mico ligero.
// 1) Mide si la pÃ¡gina ya es oscura (si lo es, no toca nada).
// 2) Si es clara: lee sus hojas de estilo y crea una copia con los colores reescritos (adoptedStyleSheets).
// 3) Si algo falla y la pÃ¡gina sigue clara: cae al filtro invertido.
(() => {
  if (window.top !== window) return;
  const LD = LD_COLOR;
  const host = location.hostname;

  const FB_ID = "__lite_dark_fb__", FILTER_ID = "__lite_dark_filter__";
  const BASE_CSS = ":root{color-scheme:dark!important}";
  const FALLBACK_CSS = "html{color-scheme:dark!important}html,body,body :not(iframe):not(img):not(video):not(canvas):not(picture){background-color:#181a1b!important;border-color:#454a4d!important;color:#e8e6e3!important}";
  const FILTER_CSS = 'html{background:#fff!important;filter:invert(1) hue-rotate(180deg)!important}img,picture,video,canvas,embed,object,iframe,[style*="background-image"],svg image{filter:invert(1) hue-rotate(180deg)!important}';
  const SKIP_HOSTS = /fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|use\.fontawesome\.com/;

  const LONG = [
    ["color", "fg"], ["background-color", "bg"], ["background-image", "bg"],
    ["border-top-color", "bd"], ["border-right-color", "bd"], ["border-bottom-color", "bd"], ["border-left-color", "bd"],
    ["border-block-start-color", "bd"], ["border-block-end-color", "bd"], ["border-inline-start-color", "bd"], ["border-inline-end-color", "bd"],
    ["outline-color", "bd"], ["column-rule-color", "bd"], ["text-decoration-color", "fg"], ["caret-color", "fg"],
    ["fill", "fg"], ["stroke", "fg"], ["-webkit-text-fill-color", "fg"],
  ];
  // atajos: solo cuando llevan var() (si no, ya los cubren las propiedades largas)
  const SHORT = [
    ["background", "bg", "background-color"], ["border", "bd", "border-color"], ["border-top", "bd", "border-top-color"],
    ["border-right", "bd", "border-right-color"], ["border-bottom", "bd", "border-bottom-color"], ["border-left", "bd", "border-left-color"],
    ["border-color", "bd", null], ["outline", "bd", "outline-color"], ["text-decoration", "fg", "text-decoration-color"],
  ];
  const INLINE_KIND = Object.fromEntries(LONG);

  // ---------- lista negra ----------
  // Entrada normalizada: host en minÃºsculas sin esquema, puerto ni ruta.
  // "example.com" excluye tambiÃ©n "sub.example.com" (subdominios).
  const normEntry = (raw) => {
    try {
      const s = String(raw || "").trim().toLowerCase().replace(/^.*:\/\//, "").replace(/^[\*\.]*/, "");
      const h = new URL("http://" + s).hostname.toLowerCase();
      return h || null;
    } catch (_) { return null; }
  };
  let blacklist = [];              // hosts excluidos del modo oscuro (incluyen subdominios)
  let exceptions = [];            // hosts exactos que el usuario activÃ³ pese a su dominio padre
  const isBlacklisted = () => blacklist.some((e) => host === e || host.endsWith("." + e));
  const isExcluded = () => isBlacklisted() && !exceptions.includes(host);

  let override, detected;           // preferencias guardadas
  let mode = "none";                // none | dynamic | filter
  let gen = 0;                      // invalida trabajos en curso
  const ours = new Set();           // hojas adoptadas por nosotros
  const clones = new WeakMap();     // hoja original -> copia reescrita
  const defs = new Map();           // --variable -> valores vistos
  const fetched = new Map();        // href -> reglas de hojas de otro dominio
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let nativeFlag = false;           // la web ya era oscura por sÃ­ misma

  // Avisa al background para que pinte el icono de esta pestaÃ±a
  function report() {
    try { chrome.runtime.sendMessage({ type: "state", active: mode !== "none", native: nativeFlag && mode === "none", blacklisted: isExcluded() }).catch(() => {}); } catch (_) {}
  }

  // ---------- utilidades de <style> ----------
  const wanted = {};
  let waitingRoot = false;
  function setStyleEl(id, css) {
    wanted[id] = css;
    const root = document.head || document.documentElement;
    if (!root) { // document_start muy temprano: esperamos a que exista <html>
      if (!waitingRoot) {
        waitingRoot = true;
        const w = new MutationObserver(() => {
          if (!(document.head || document.documentElement)) return;
          w.disconnect(); waitingRoot = false;
          for (const k in wanted) setStyleEl(k, wanted[k]);
        });
        w.observe(document, { childList: true });
      }
      return;
    }
    let el = document.getElementById(id);
    if (css && !el) {
      el = document.createElement("style");
      el.id = id;
      el.textContent = css;
      root.appendChild(el);
    } else if (!css && el) el.remove();
  }

  function setAdopted(list) {
    const keep = document.adoptedStyleSheets.filter((s) => !ours.has(s));
    ours.clear();
    list.forEach((s) => ours.add(s));
    document.adoptedStyleSheets = [...keep, ...list];
  }

  // ---------- Â¿la pÃ¡gina ya es oscura? ----------
  const SKIP_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "PICTURE", "IFRAME"]);

  const lumOf = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;

  // Fondo del lienzo: el de <html>, o el de <body> si <html> no tiene (el de body se propaga)
  function canvasLum() {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const c = LD.parseColor(getComputedStyle(el).backgroundColor);
      if (c && c.a >= 0.5) return lumOf(c);
    }
    return null;
  }

  // nÃºmero = luminancia del primer fondo opaco; null = nada definido (lienzo por defecto); undefined = ambiguo (imagen)
  function lumAt(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (SKIP_TAGS.has(el.tagName.toUpperCase())) continue;
      if (el === document.documentElement || el === document.body) {
        if (el === document.body) { const c = LD.parseColor(getComputedStyle(el).backgroundColor); if (c && c.a >= 0.5) return lumOf(c); }
        continue;
      }
      const cs = getComputedStyle(el);
      const c = LD.parseColor(cs.backgroundColor);
      if (c && c.a >= 0.5) return lumOf(c);
      if (cs.backgroundImage !== "none") return undefined;
    }
    return canvasLum();
  }

  function darkScore() {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="color-scheme"]');
    const scheme = ((getComputedStyle(root).colorScheme || "") + " " + ((meta && meta.content) || "")).toLowerCase();
    const rootDark = /\bdark\b/.test(scheme) && !/\blight\b/.test(scheme);
    let dark = 0, light = 0;
    for (const [fx, fy] of [[.5, .5], [.5, .2], [.5, .8], [.15, .5], [.85, .5]]) {
      const l = lumAt(Math.floor(innerWidth * fx), Math.floor(innerHeight * fy));
      if (l === undefined) continue;                 // fondo con imagen: no opinamos
      if (l === null) rootDark ? dark++ : light++;   // sin fondo: lienzo por defecto
      else l < 0.4 ? dark++ : light++;
    }
    return { dark, light };
  }

  function nativeDark() { const s = darkScore(); return s.dark > s.light; }

  // ---------- lectura de hojas de estilo ----------
  function usable(s) {
    const o = s.ownerNode;
    if (o && ((o.id && o.id.startsWith("__lite_dark")) || (o.rel && /alternate/i.test(o.rel)))) return false;
    if (s.disabled) return false;
    try { if (/^\s*print\s*$/i.test(s.media.mediaText)) return false; } catch (_) {}
    return true;
  }

  function absolutize(text, base) {
    return text
      .replace(/@import[^;]*;/gi, "")
      .replace(/url\(\s*(['"]?)(?!data:|https?:|\/\/|#)([^'")]+)\1\s*\)/gi, (m, q, u) => {
        try { return `url("${new URL(u, base).href}")`; } catch (_) { return m; }
      });
  }

  async function fetchRules(href) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "css", url: href });
      if (!res || !res.ok) return null;
      const cs = new CSSStyleSheet();
      cs.replaceSync(absolutize(res.text, href));
      return cs.cssRules;
    } catch (_) { return null; }
  }

  async function readRules(s) {
    try { return s.cssRules; } catch (_) { /* otro dominio sin CORS */ }
    const href = s.href;
    if (!href || SKIP_HOSTS.test(href)) return null;
    if (!fetched.has(href)) fetched.set(href, fetchRules(href));
    return fetched.get(href);
  }

  // ---------- reescritura de reglas ----------
  const isKeyframes = (r) => typeof CSSKeyframesRule !== "undefined" && r instanceof CSSKeyframesRule;

  function collectVars(rules) {
    for (const r of rules) {
      if (r.style) {
        const st = r.style;
        for (let i = 0; i < st.length; i++) {
          const n = st[i];
          if (n.charCodeAt(0) === 45 && n.charCodeAt(1) === 45) {
            let set = defs.get(n);
            if (!set) defs.set(n, (set = new Set()));
            set.add(st.getPropertyValue(n).trim());
          }
        }
      }
      if (isKeyframes(r)) continue;
      if (r.cssRules) collectVars(r.cssRules);
      else if (r.styleSheet) { try { collectVars(r.styleSheet.cssRules); } catch (_) {} }
    }
  }

  function computeColorVars() {
    const cv = LD.colorVars;
    cv.clear();
    for (let pass = 0; pass < 4; pass++) {
      let grew = false;
      for (const [n, vals] of defs) {
        if (cv.has(n)) continue;
        for (const v of vals) if (LD.looksColor(v)) { cv.add(n); grew = true; break; }
      }
      if (!grew) break;
    }
  }

  const decl = (st, p, v) => `${p}:${v}${st.getPropertyPriority(p) ? "!important" : ""};`;

  function styleDecls(st) {
    if (!st || !st.length) return "";
    let out = "";
    for (let i = 0; i < st.length; i++) {
      const n = st[i];
      if (n.charCodeAt(0) === 45 && n.charCodeAt(1) === 45 && LD.colorVars.has(n)) out += LD.customDecls(n, st.getPropertyValue(n));
    }
    for (const [p, k] of LONG) {
      let v = st.getPropertyValue(p);
      if (!v) continue;
      // Chrome devuelve "gradiente, initial" en fondos multicapa; "initial" dentro de la lista es invÃ¡lido
      if (p === "background-image") v = v.replace(/(^|,)\s*initial\s*(?=,|$)/g, "$1 none").trim();
      const nv = LD.transformValue(v, k);
      if (nv !== v) out += decl(st, p, nv);
    }
    for (const [p, k, long] of SHORT) {
      const v = st.getPropertyValue(p);
      if (!v || !v.includes("var(")) continue;
      if (!long) { const nv = LD.transformValue(v, k); if (nv !== v) out += decl(st, p, nv); continue; }
      const tok = LD.topTokens(v).find((t) => LD.hasColor(t));
      if (tok) out += `${long}:${LD.transformValue(tok, k)}${st.getPropertyPriority(p) ? "!important" : ""};`;
    }
    return out;
  }

  function ruleText(r) {
    if (typeof CSSStyleRule !== "undefined" && r instanceof CSSStyleRule) {
      const d = styleDecls(r.style);
      const nested = r.cssRules && r.cssRules.length ? listText(r.cssRules) : "";
      return d || nested ? `${r.selectorText}{${d}${nested}}` : "";
    }
    if (typeof CSSNestedDeclarations !== "undefined" && r instanceof CSSNestedDeclarations) return styleDecls(r.style);
    if (r.styleSheet) { // @import
      let inner = "";
      try { inner = listText(r.styleSheet.cssRules); } catch (_) {}
      const mt = r.media && r.media.mediaText;
      return inner && mt && mt !== "all" ? `@media ${mt}{${inner}}` : inner;
    }
    if (isKeyframes(r)) return "";
    if (r.cssRules) { // @media, @supports, @layer, @container, @scope...
      const inner = listText(r.cssRules);
      if (!inner) return "";
      const t = r.cssText;
      return `${t.slice(0, t.indexOf("{")).trim()}{${inner}}`;
    }
    return "";
  }

  function listText(rules) {
    let out = "";
    for (const r of rules) { try { out += ruleText(r); } catch (_) {} }
    return out;
  }

  let baseSheet, lastSig = 0;
  async function doBuild() {
    const sheets = [...document.styleSheets].filter(usable);
    const srcs = await Promise.all(sheets.map(async (s) => [s, await readRules(s)]));
    defs.clear();
    for (const [, r] of srcs) if (r) { try { collectVars(r); } catch (_) {} }
    computeColorVars();
    if (!baseSheet) { baseSheet = new CSSStyleSheet(); baseSheet.replaceSync(BASE_CSS); }
    const list = [baseSheet];
    for (const [s, r] of srcs) {
      if (!r) continue;
      let cs = clones.get(s);
      if (!cs) {
        let media;
        try { media = s.media.mediaText || undefined; } catch (_) {}
        cs = new CSSStyleSheet({ media });
        clones.set(s, cs);
      }
      cs.replaceSync(listText(r));
      list.push(cs);
    }
    setAdopted(list);
  }
  let chain = Promise.resolve();
  const build = () => (chain = chain.then(doBuild, doBuild));

  function signature() {
    let n = document.styleSheets.length;
    for (const s of document.styleSheets) { try { n += s.cssRules.length * 7; } catch (_) {} }
    return n;
  }

  // ---------- estilos inline (style="...") ----------
  const inline = new Map(); // elemento -> Map(prop -> {orig, prio, written})
  const COLORISH = /color|background|fill|stroke|border|outline/i;

  function inlineEl(el) {
    const st = el.style;
    if (!st || !st.length) return;
    const attr = el.getAttribute("style") || "";
    if (!COLORISH.test(attr)) return;
    let rec = inline.get(el);
    for (const p of [...st]) {
      const kind = INLINE_KIND[p];
      if (!kind) continue;
      const v = st.getPropertyValue(p);
      const prev = rec && rec.get(p);
      if (prev && prev.written === v) continue; // lo escribimos nosotros
      const nv = LD.transformValue(v, kind);
      if (nv === v) continue;
      if (!rec) inline.set(el, (rec = new Map()));
      rec.set(p, { orig: v, prio: st.getPropertyPriority(p), written: null });
      st.setProperty(p, nv, "important");
      rec.get(p).written = st.getPropertyValue(p);
    }
  }

  function revertInline() {
    for (const [el, rec] of inline) {
      for (const [p, o] of rec) {
        if (o.orig) el.style.setProperty(p, o.orig, o.prio); else el.style.removeProperty(p);
      }
    }
    inline.clear();
  }

  // ---------- vigilancia de cambios ----------
  let mo, timer = 0, poll = 0, dirty = false;
  const pending = new Set();

  function schedule() { if (!timer) timer = setTimeout(flush, 150); }

  async function flush() {
    timer = 0;
    const g = gen;
    if (dirty) {
      dirty = false;
      await build();
      if (g !== gen) return;
      lastSig = signature();
    }
    for (const el of pending) {
      if (!el.isConnected) continue;
      if (el.hasAttribute && el.hasAttribute("style")) inlineEl(el);
      if (el.querySelectorAll) el.querySelectorAll("[style]").forEach(inlineEl);
    }
    pending.clear();
    if (mo) mo.takeRecords();
  }

  function startWatching() {
    if (mo) return;
    mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") { pending.add(r.target); continue; }
        if (r.target.tagName === "STYLE") dirty = true;
        for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.id && n.id.startsWith("__lite_dark")) continue;
          if (n.tagName === "STYLE" || n.tagName === "LINK") dirty = true; else pending.add(n);
        }
      }
      schedule();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    // CSS-in-JS (insertRule) no dispara eventos: miramos una firma barata
    poll = setInterval(() => {
      if (document.hidden) return;
      if (signature() !== lastSig) { dirty = true; schedule(); }
      if (ours.size && !document.adoptedStyleSheets.includes(baseSheet)) setAdopted([...ours]);
    }, 1500);
  }

  document.addEventListener("load", (e) => {
    if (mode === "dynamic" && e.target && e.target.tagName === "LINK") { dirty = true; schedule(); }
  }, true);

  // ---------- activar / desactivar ----------
  function stopDynamic() {
    if (mo) { mo.disconnect(); mo = null; }
    clearInterval(poll); clearTimeout(timer); timer = 0; poll = 0;
    pending.clear(); dirty = false;
    setAdopted([]);
    revertInline();
    setStyleEl(FB_ID, null);
  }

  function disableAll() {
    gen++;
    stopDynamic();
    setStyleEl(FILTER_ID, null);
    mode = "none";
    report();
  }

  async function enableDynamic() {
    const g = ++gen;
    mode = "dynamic";
    nativeFlag = false;
    report();
    setStyleEl(FB_ID, FALLBACK_CSS);
    try {
      await Promise.race([build(), sleep(4000)]);
      if (g !== gen) return;
      document.querySelectorAll("[style]").forEach(inlineEl);
      startWatching();
      mo.takeRecords();
    } catch (e) { console.debug("[Lite Dark]", e); }
    if (g !== gen) return;
    setStyleEl(FB_ID, null);
    lastSig = signature();
    const sc = darkScore();
    if (sc.light > sc.dark) { // el modo dinÃ¡mico no logrÃ³ oscurecer: filtro de respaldo
      stopDynamic();
      setStyleEl(FILTER_ID, FILTER_CSS);
      mode = "filter";
      report();
    }
  }

  function remember(result) {
    if (result === detected) return;
    detected = result;
    chrome.storage.local.get("seen").then(({ seen = {} }) => {
      seen[host] = result;
      chrome.storage.local.set({ seen });
    });
  }

  // DOMContentLoaded puede llegar antes de que carguen las hojas <link>: esperamos a que estÃ©n listas
  function sheetsReady(timeout = 3000) {
    const links = [...document.querySelectorAll("link[rel~=stylesheet]")].filter((l) => !l.sheet && !l.disabled);
    if (!links.length) return Promise.resolve();
    return new Promise((res) => {
      let n = links.length;
      const done = () => { if (--n <= 0) res(); };
      links.forEach((l) => { l.addEventListener("load", done, { once: true }); l.addEventListener("error", done, { once: true }); });
      setTimeout(res, timeout);
    });
  }

  async function reconcile() {
    if (isExcluded()) return disableAll(); // la lista negra prevalece sobre todo
    if (override === "off") return disableAll();
    if (mode === "none") await sheetsReady();
    if (override !== "on" && mode === "none") {
      setStyleEl(FB_ID, null); // medimos la pÃ¡gina tal cual es
      if (nativeDark()) { nativeFlag = true; report(); return remember("dark"); }
      remember("light");
    }
    if (mode === "none") await enableDynamic();
  }

  // ---------- arranque ----------
  setStyleEl(FB_ID, FALLBACK_CSS); // evita el flash blanco mientras cargan las hojas

  const loaded = chrome.storage.local.get(["sites", "seen", "blacklist", "exceptions"]).then(({ sites = {}, seen = {}, blacklist: bl = [], exceptions: ex = [] }) => {
    override = sites[host];
    detected = seen[host];
    blacklist = Array.isArray(bl) ? bl.filter(Boolean) : [];
    exceptions = Array.isArray(ex) ? ex.filter(Boolean) : [];
    if (isExcluded() || override === "off" || (override === undefined && detected === "dark")) setStyleEl(FB_ID, null);
  });

  async function onReady() { await loaded; reconcile(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onReady, { once: true });
  else onReady();

  // Webs oscuras nativas: si cambian a tema claro, entramos
  let nt;
  const recheckNative = () => {
    clearTimeout(nt);
    nt = setTimeout(() => { if (!isExcluded() && override === undefined && mode === "none" && !nativeDark()) reconcile(); }, 400);
  };
  window.addEventListener("load", () => {
    recheckNative();
    const mo2 = new MutationObserver(recheckNative);
    const opts = { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-color-mode", "data-bs-theme"] };
    mo2.observe(document.documentElement, opts);
    if (document.body) mo2.observe(document.body, opts);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", recheckNative);
  }, { once: true });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.blacklist || changes.exceptions) {
      if (changes.blacklist) blacklist = Array.isArray(changes.blacklist.newValue) ? changes.blacklist.newValue.filter(Boolean) : [];
      if (changes.exceptions) exceptions = Array.isArray(changes.exceptions.newValue) ? changes.exceptions.newValue.filter(Boolean) : [];
      if (isExcluded()) disableAll(); else reconcile();
      return;
    }
    if (!changes.sites) return;
    const next = (changes.sites.newValue || {})[host];
    if (next === override) return;
    override = next;
    if (next === "off") disableAll(); else reconcile();
  });

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type !== "toggle") return;
    // Activar un sitio en lista negra lo saca de la lista (decisiÃ³n explÃ­cita del usuario).
    const wasExcluded = isExcluded();
    const next = wasExcluded ? "on" : mode !== "none" ? "off" : "on";
    override = next;
    if (wasExcluded) {
      if (!exceptions.includes(host)) exceptions = [...exceptions, host];
      chrome.storage.local.set({ exceptions });
    }
    reconcile();
    chrome.storage.local.get("sites").then(({ sites = {} }) => {
      sites[host] = next;
      chrome.storage.local.set({ sites });
    });
    reply({ active: next === "on" });
  });
})();

