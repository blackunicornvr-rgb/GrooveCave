// Núcleo de la app: utilidades de DOM, API, portadas, color de banda y rutas sin recarga.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// Crea elementos: h("div", { class: "x", onclick }, hijos…)
export const h = (tag, props = {}, ...children) => {
  const node = tag === "svg" || tag === "use"
    ? document.createElementNS("http://www.w3.org/2000/svg", tag)
    : document.createElement(tag);
  Object.entries(props || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === "class") node.setAttribute("class", value);
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value; // solo con contenido propio, nunca datos de usuarios
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
    else node.setAttribute(key, value === true ? "" : value);
  });
  children.flat(Infinity).forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return node;
};

export const icon = (name, cls = "") => {
  const svg = h("svg", { class: cls, "aria-hidden": "true" });
  svg.append(h("use", { href: `#i-${name}` }));
  return svg;
};

export const api = async (path, body) => {
  const response = await fetch(path, body === undefined
    ? { credentials: "same-origin" }
    : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "No se pudo completar la acción.");
    error.status = response.status;
    throw error;
  }
  return data;
};

// Caché breve para no repetir peticiones al navegar entre pantallas.
const cache = new Map();
export const cached = async (path, ttl = 60_000) => {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const data = await api(path);
  cache.set(path, { at: Date.now(), data });
  return data;
};
export const invalidate = (prefix = "") => [...cache.keys()].forEach((key) => key.startsWith(prefix) && cache.delete(key));

export const fmtTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  return `${m}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
};
export const fmtPrice = (cents, currency = "eur") =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
export const fmtNumber = (n) => Number(n || 0).toLocaleString("es-ES");
export const fmtDate = (value) => {
  if (!value) return "";
  const date = new Date(`${String(value).replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("es-ES", { day: "numeric", month: "long" });
};

// ---------- Portadas generadas ----------
// Cada banda tiene un degradado estable derivado de su nombre, en la paleta cálida.
const PALETTES = [
  ["#f3c776", "#e2683c"], ["#e2683c", "#7a2e3a"], ["#8fb39c", "#2f5d50"], ["#f0a83a", "#8a3b12"],
  ["#d98ca0", "#5b2a4a"], ["#7fa7d9", "#2b3d66"], ["#c9b26b", "#4f4320"], ["#e86a83", "#f3c776"],
  ["#b98fd6", "#3d2a5c"], ["#6fc3b2", "#1f4f53"]
];
export const hashString = (text) => [...String(text)].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
export const paletteFor = (text) => PALETTES[hashString(text) % PALETTES.length];

export const coverEl = (item, { label, cls = "" } = {}) => {
  const box = h("div", { class: `cover ${cls}`.trim() });
  if (item?.photoUrl || item?.imageUrl) {
    box.append(h("img", { src: item.photoUrl || item.imageUrl, alt: "", loading: "lazy", decoding: "async" }));
  } else {
    const [a, b] = paletteFor(item?.band || item?.name || item?.title || "gc");
    const angle = hashString(item?.title || item?.name || "") % 360;
    box.append(h("div", { class: "cover-gen", style: { background: `linear-gradient(${angle}deg, ${a}, ${b})` } }, label ?? ""));
  }
  return box;
};

// ---------- Color dominante de una imagen (para teñir la página de la banda) ----------
const colorCache = new Map();
export const dominantColor = (url) => new Promise((resolve) => {
  if (!url) return resolve(null);
  if (colorCache.has(url)) return resolve(colorCache.get(url));
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 24; canvas.height = 24;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 24, 24);
      const { data } = ctx.getImageData(0, 0, 24, 24);
      let r = 0, g = 0, b = 0, weight = 0;
      for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        const w = 1 + (max - min) / 32; // favorece los colores saturados
        r += data[i] * w; g += data[i + 1] * w; b += data[i + 2] * w; weight += w;
      }
      // Oscurece un poco para que el texto blanco siempre se lea bien.
      const tone = [r, g, b].map((v) => Math.round((v / weight) * 0.78));
      colorCache.set(url, tone);
      resolve(tone);
    } catch {
      resolve(null);
    }
  };
  img.onerror = () => resolve(null);
  img.src = url;
});

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const setBandColor = async (item, ...targets) => {
  if (!targets.length) targets = [document.documentElement];
  let rgb = null;
  if (item?.photoUrl) rgb = await dominantColor(item.photoUrl);
  if (!rgb) rgb = hexToRgb(paletteFor(item?.band || item?.name || "gc")[0]).map((v) => Math.round(v * 0.7));
  targets.forEach((el) => el?.style.setProperty("--band", rgb.join(", ")));
};
export const resetBandColor = () => document.documentElement.style.setProperty("--band", "240, 168, 58");

// ---------- Rutas ----------
const routes = [];
export const route = (pattern, render) => {
  const keys = [];
  const regex = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, key) => { keys.push(key); return "([^/]+)"; })}/?$`);
  routes.push({ regex, keys, render });
};

let currentCleanup = null;
export const navigate = (path, { replace = false } = {}) => {
  if (path === location.pathname + location.search && !replace) return;
  history[replace ? "replaceState" : "pushState"]({}, "", path);
  render();
};

export const render = async () => {
  const path = decodeURI(location.pathname);
  const view = $("#view");
  const match = routes.map((r) => ({ r, m: path.match(r.regex) })).find((x) => x.m);
  if (currentCleanup) { try { currentCleanup(); } catch { /* nada */ } currentCleanup = null; }
  const params = {};
  if (match) match.r.keys.forEach((key, i) => { params[key] = decodeURIComponent(match.m[i + 1]); });
  view.replaceChildren();
  view.style.animation = "none";
  void view.offsetWidth;
  view.style.animation = "";
  $("#main").scrollTo({ top: 0, behavior: "instant" });
  window.scrollTo({ top: 0, behavior: "instant" });
  const section = path.split("/")[1] || "inicio";
  $$("[data-nav]").forEach((link) => {
    if (link.dataset.nav === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  setTitle("");
  resetBandColor();
  try {
    const result = await (match ? match.r.render(view, params) : notFound(view));
    if (typeof result === "function") currentCleanup = result;
  } catch (error) {
    console.error(error);
    view.replaceChildren(h("div", { class: "empty", style: { marginTop: "24px" } }, h("strong", { text: "Algo ha fallado" }), error.message || "Inténtalo de nuevo en un momento."));
  }
};

const notFound = (view) => {
  document.title = "No encontrado · GrooveCave";
  view.append(h("div", { class: "empty", style: { marginTop: "40px" } }, h("strong", { text: "Esta página no existe" }), h("p", {}, h("a", { href: "/", "data-link": true, class: "btn btn-primary", text: "Volver al inicio" }))));
};

export const setTitle = (title) => {
  document.title = title ? `${title} · GrooveCave` : "GrooveCave · El refugio de las bandas emergentes";
  $("#topbarTitle").textContent = title || "";
};

// Enlaces internos sin recargar (la música sigue sonando).
export const enableLinks = () => {
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-link]");
    if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || link.target === "_blank") return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) return;
    event.preventDefault();
    navigate(url.pathname + url.search);
  });
  window.addEventListener("popstate", render);
  document.querySelector("[data-back]")?.addEventListener("click", () => history.back());
  document.querySelector("[data-forward]")?.addEventListener("click", () => history.forward());
  const main = $("#main");
  const topbar = $("#topbar");
  const onScroll = () => topbar.classList.toggle("is-scrolled", (main.scrollTop || window.scrollY) > 40);
  main.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
};

export const greeting = () => {
  const hour = new Date().getHours();
  return hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 21 ? "Buenas tardes" : "Buenas noches";
};

export const toast = (text, link) => window.GrooveListener?.toast(text, link);

export const GENRES = ["Soul", "Funk", "Afrobeat", "Jazz", "Acid Jazz", "Afro Jazz", "Swing", "Reggae", "Rock", "Rock Psicodélico", "Indie Rock", "Indie Pop", "Folk", "Flamenco", "Rumba", "Fusión"];
export const genreColors = (genre) => {
  const [a, b] = paletteFor(`genre-${genre}`);
  return `linear-gradient(135deg, ${a}, ${b})`;
};
export const slug = (text) => String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
