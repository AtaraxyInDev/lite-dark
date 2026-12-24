// Lite Dark — motor de color (sin DOM salvo un canvas 1x1 para sintaxis raras).
// Convierte colores de "página clara" a "página oscura" en HSL, conservando el tono.
const LD_COLOR = (() => {
  const SKIP_WORDS = new Set(["transparent", "currentcolor", "inherit", "initial", "unset", "revert", "revert-layer", "none", "auto"]);
  const colorVars = new Set();      // variables CSS (--x) que contienen colores
  const parsed = new Map();
  const tcache = new Map();
  let ctx;

  // ---------- parseo ----------
  function getCtx() {
    if (ctx === undefined) {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 1;
        ctx = c.getContext("2d", { willReadFrequently: true });
      } catch (_) { ctx = null; }
    }
    return ctx;
  }

  function viaCanvas(s) { // nombres CSS, oklch, lab, color-mix... lo resuelve el navegador
    const c = getCtx();
    if (!c) return null;
    c.fillStyle = "#010203";
    c.fillStyle = s;
    if (c.fillStyle === "#010203") return null; // inválido
    c.clearRect(0, 0, 1, 1);
    c.fillRect(0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  }

  function parseHex(s) {
    const m = /^#([0-9a-f]{3,8})$/i.exec(s);
    if (!m) return null;
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const n = parseInt(h.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }

  function hueOf(t) {
    let v = parseFloat(t);
    if (isNaN(v)) return t === "none" ? 0 : NaN;
    if (/turn$/.test(t)) v *= 360; else if (/rad$/.test(t)) v *= 180 / Math.PI; else if (/grad$/.test(t)) v *= 0.9;
    return ((v % 360) + 360) % 360;
  }

  function parseFn(s) {
    const m = /^(rgba?|hsla?)\(([\s\S]*)\)$/i.exec(s);
    if (!m) return null;
    const isRgb = m[1][0].toLowerCase() === "r";
    const parts = m[2].split("/");
    if (parts.length > 2) return null;
    const ch = parts[0].trim().split(/[\s,]+/).filter(Boolean);
    let alphaTok = parts.length > 1 ? parts[1].trim() : (ch.length === 4 ? ch.pop() : null);
    if (ch.length !== 3) return null;
    let a = 1, alphaRaw = null;
    if (alphaTok !== null) {
      if (/var\(|calc\(/i.test(alphaTok)) alphaRaw = alphaTok;
      else { a = alphaTok.endsWith("%") ? parseFloat(alphaTok) / 100 : parseFloat(alphaTok); if (isNaN(a)) return null; }
    }
    let r, g, b;
    if (isRgb) {
      [r, g, b] = ch.map((t) => (t === "none" ? 0 : t.endsWith("%") ? (parseFloat(t) * 255) / 100 : parseFloat(t)));
    } else {
      const h = hueOf(ch[0]), sat = parseFloat(ch[1]) / 100, lig = parseFloat(ch[2]) / 100;
      if ([h, sat, lig].some(isNaN)) return null;
      [r, g, b] = hslToRgb(h, sat, lig);
    }
    if ([r, g, b].some(isNaN)) return null;
    const cl = (x) => Math.min(255, Math.max(0, Math.round(x)));
    return { r: cl(r), g: cl(g), b: cl(b), a, alphaRaw };
  }

  function parseColor(s) {
    s = s.trim();
    if (parsed.has(s)) return parsed.get(s);
    let c = parseHex(s) || parseFn(s);
    if (!c && !s.includes("var(") && !s.includes("--")) {
      if (/^[a-z]+$/i.test(s)) { if (!SKIP_WORDS.has(s.toLowerCase())) c = viaCanvas(s); }
      else if (/^[a-z-]+\(/i.test(s) && !/^(?:calc|url|min|max|clamp|[a-z-]*gradient)\(/i.test(s)) c = viaCanvas(s);
    }
    parsed.set(s, c || null);
    return c || null;
  }

  // ---------- HSL ----------
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, s, l];
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let r, g, b;
    if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255].map((v) => Math.round(v));
  }

  // kind: "bg" fondo, "fg" texto, "bd" borde
  function mapHsl(kind, h, s, l) {
    const neutral = s < 0.06;
    let nl, ns, nh = h;
    if (kind === "bg") {
      nl = s > 0.35 && l > 0.2 && l < 0.7 ? Math.min(l, 0.36) : l >= 0.5 ? 0.095 + (1 - l) * 0.36 : l * 0.55;
      ns = s * 0.85;
      if (neutral && nl > 0.03) { nh = 200; ns = 0.07; }
    } else if (kind === "fg") {
      nl = l <= 0.5 ? 0.91 - l * 0.5 : 0.66 + (l - 0.5) * 0.55;
      ns = s * 0.9;
      if (neutral) { nh = 40; ns = 0.06; }
    } else {
      nl = l <= 0.5 ? 0.45 - l * 0.2 : 0.35 - (l - 0.5) * 0.34;
      ns = s * 0.8;
      if (neutral) { nh = 200; ns = 0.05; }
    }
    // Conservar el croma: un fondo casi blanco con un toque de color no debe volverse un oscuro intenso
    const room = 1 - Math.abs(2 * nl - 1);
    if (room > 0.001) ns = Math.min(ns, (s * (1 - Math.abs(2 * l - 1)) * 1.15) / room);
    if (neutral) { ns = kind === "fg" ? 0.06 : kind === "bg" ? (nl > 0.03 ? 0.07 : 0) : 0.05; }
    return [nh, Math.min(1, Math.max(0, ns)), Math.min(1, Math.max(0, nl))];
  }

  function transformColor(kind, c) {
    const key = kind + c.r + "," + c.g + "," + c.b + "," + c.a + (c.alphaRaw || "");
    let out = tcache.get(key);
    if (out) return out;
    const [h, s, l] = rgbToHsl(c.r, c.g, c.b);
    const [r, g, b] = hslToRgb(...mapHsl(kind, h, s, l));
    out = c.alphaRaw ? `rgb(${r} ${g} ${b} / ${c.alphaRaw})`
      : c.a < 1 ? `rgba(${r}, ${g}, ${b}, ${+c.a.toFixed(3)})` : `rgb(${r}, ${g}, ${b})`;
    tcache.set(key, out);
    return out;
  }

  // Variables tipo shadcn/Tailwind: "--background: 0 0% 100%"  o  "--x: 255 255 255"
  const HSL3 = /^(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%$/;
  const RGB3 = /^(\d{1,3})([\s,]+)(\d{1,3})[\s,]+(\d{1,3})$/;
  function tripleVariant(kind, v) {
    let m = HSL3.exec(v);
    if (m) {
      const [h, s, l] = mapHsl(kind, +m[1], +m[2] / 100, +m[3] / 100);
      return `${Math.round(h)} ${+(s * 100).toFixed(1)}% ${+(l * 100).toFixed(1)}%`;
    }
    m = RGB3.exec(v);
    if (m) {
      const [h, s, l] = rgbToHsl(+m[1], +m[3], +m[4]);
      return hslToRgb(...mapHsl(kind, h, s, l)).join(m[2].includes(",") ? ", " : " ");
    }
    return null;
  }

  // ---------- recorrido de un valor CSS ----------
  const TOKEN = /url\((?:[^()"']|"[^"]*"|'[^']*')*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z_-])|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(|var\(|[a-zA-Z][a-zA-Z0-9_-]*/y;

  function balanced(s, open) {
    let d = 0, q = null;
    for (let i = open; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === "(") d++;
      else if (ch === ")" && --d === 0) return i;
    }
    return -1;
  }

  function topComma(s) {
    let d = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "(") d++; else if (ch === ")") d--; else if (ch === "," && d === 0) return i;
    }
    return -1;
  }

  function wrapVar(inner, kind) {
    const i = topComma(inner);
    const name = (i < 0 ? inner : inner.slice(0, i)).trim();
    const fb = i < 0 ? null : transformValue(inner.slice(i + 1), kind);
    if (colorVars.has(name)) return `var(--ld-${kind}-${name.slice(2)}, var(${name}${fb === null ? "" : "," + fb}))`;
    return fb === null ? `var(${inner})` : `var(${name},${fb})`;
  }

  function colorFn(name, inner, kind) {
    const full = `${name}(${inner})`;
    const c = parseColor(full);
    if (c) return transformColor(kind, c);
    if (inner.includes("var(")) return `${name}(${transformValue(inner, kind)})`;
    return full;
  }

  function transformValue(v, kind) {
    let out = "", i = 0;
    while (i < v.length) {
      TOKEN.lastIndex = i;
      const m = TOKEN.exec(v);
      if (!m) { out += v[i++]; continue; }
      const t = m[0];
      i += t.length;
      if (t.startsWith("url(") || t[0] === '"' || t[0] === "'") { out += t; continue; }
      if (t.endsWith("(")) {
        const close = balanced(v, i - 1);
        if (close < 0) { out += t; continue; }
        const inner = v.slice(i, close);
        i = close + 1;
        out += t === "var(" ? wrapVar(inner, kind) : colorFn(t.slice(0, -1), inner, kind);
        continue;
      }
      if (t[0] === "#" || /^[a-zA-Z]/.test(t)) {
        const c = parseColor(t);
        out += c ? transformColor(kind, c) : t;
        continue;
      }
      out += t;
    }
    return out;
  }

  function hasColor(v) { return transformValue(v, "fg") !== v; }

  function looksColor(v) {
    v = v.trim();
    if (!v || v.length > 400) return false;
    return HSL3.test(v) || RGB3.test(v) || hasColor(v);
  }

  // Para cada variable de color emitimos 3 variantes (fondo/texto/borde)
  function customDecls(name, value) {
    const v = value.trim(), base = name.slice(2);
    let out = "";
    for (const k of ["bg", "fg", "bd"]) {
      const nv = tripleVariant(k, v) ?? transformValue(v, k);
      out += `--ld-${k}-${base}:${nv};`;
    }
    return out;
  }

  // separa "1px solid var(--c)" en tokens de primer nivel
  function topTokens(v) {
    const out = []; let d = 0, cur = "";
    for (const ch of v) {
      if (ch === "(") d++; else if (ch === ")") d--;
      if (/\s/.test(ch) && d === 0) { if (cur) out.push(cur); cur = ""; } else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  }

  return { colorVars, parseColor, transformValue, transformColor, hasColor, looksColor, customDecls, topTokens, rgbToHsl, hslToRgb };
})();
