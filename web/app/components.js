// Componentes visuales reutilizables: filas de canciones, tarjetas, estanterías y productos.
import { h, icon, coverEl, fmtPrice, $$ } from "./core.js";
import { playList, isCurrent, isPlaying, isFavorite, toggleFavorite, addToQueue, onPlayerChange } from "./player.js";

export const eq = () => h("span", { class: `eq${isPlaying() ? "" : " paused"}`, "aria-hidden": "true" }, h("i"), h("i"), h("i"));

// Fila de canción (lista numerada). `list` es la cola que se reproduce al pulsarla.
export const trackRow = (list, index, context, { showCover = true, showBand = true } = {}) => {
  const t = list[index];
  const fav = h("button", { class: `icon-btn fav${isFavorite(t) ? " is-on" : ""}`, type: "button", "aria-label": `Favorito: ${t.title}`, "aria-pressed": String(isFavorite(t)), onclick: (e) => { e.stopPropagation(); toggleFavorite(t); } }, icon(isFavorite(t) ? "heart-fill" : "heart"));
  const add = t.demo ? null : h("button", { class: "icon-btn", type: "button", "data-add": t.id, "aria-label": `Añadir «${t.title}» a una lista`, onclick: (e) => e.stopPropagation() }, icon("plus"));
  const row = h("li", {
    class: `track-row${isCurrent(t) ? " is-current" : ""}`, tabindex: "0", "data-key": `${t.demo ? "d" : "t"}${t.id}`,
    onclick: () => playList(list, index, context),
    onkeydown: (e) => { if (e.key === "Enter") playList(list, index, context); },
    oncontextmenu: (e) => { e.preventDefault(); addToQueue(t); }
  },
    h("span", { class: "num" }, isCurrent(t) ? eq() : [h("span", { class: "n", text: index + 1 }), h("span", { class: "row-play" }, icon("play"))]),
    showCover ? coverEl(t) : h("span"),
    h("div", { class: "meta" },
      h("strong", {}, t.title, t.demo ? h("span", { class: "demo-badge", text: "DEMO" }) : null),
      showBand ? h("span", {}, t.band_slug ? h("a", { href: `/bandas/${encodeURIComponent(t.band_slug)}`, "data-link": true, text: t.band, onclick: (e) => e.stopPropagation() }) : t.band, t.genre ? ` · ${t.genre}` : "") : h("span", { text: t.genre || "" })),
    h("div", { class: "row-actions" }, fav, add));
  return row;
};

export const trackList = (list, context, options) => {
  const ol = h("ol", { class: "tracklist" }, list.map((_, i) => trackRow(list, i, context, options)));
  // Mantiene marcada la canción que suena sin volver a pintar toda la pantalla.
  const off = onPlayerChange(() => {
    if (!ol.isConnected) { off(); return; }
    $$(".track-row", ol).forEach((row, i) => { if (list[i]) row.replaceWith(trackRow(list, i, context, options)); });
  });
  return ol;
};

// Tarjeta de canción con botón de reproducir flotante.
export const trackCard = (list, index, context) => {
  const t = list[index];
  const playBtn = h("button", { class: "play-fab sm card-play", type: "button", "aria-label": `Reproducir ${t.title}`, onclick: (e) => { e.stopPropagation(); playList(list, index, context); } }, icon(isCurrent(t) && isPlaying() ? "pause" : "play"));
  const cover = coverEl(t, { label: t.title });
  cover.append(playBtn);
  return h("div", { class: `card${isCurrent(t) ? " is-playing" : ""}`, role: "button", tabindex: "0", onclick: () => playList(list, index, context), onkeydown: (e) => { if (e.key === "Enter") playList(list, index, context); } },
    cover, h("strong", {}, t.title, t.demo ? h("span", { class: "demo-badge", text: "DEMO" }) : null), h("span", { text: t.band }));
};

export const bandCard = (band) => h("a", { class: "card round", href: `/bandas/${encodeURIComponent(band.slug)}`, "data-link": true },
  coverEl({ ...band, band: band.name }, { label: band.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("") }),
  h("strong", { text: band.name }),
  h("span", { text: [band.eligibility === "independiente" ? "Independiente" : "Banda", band.genre].filter(Boolean).join(" · ") }));

export const productCard = (p) => h("article", { class: "product" },
  coverEl(p, { label: "👕" }),
  h("div", { class: "product-body" },
    h("strong", { text: p.title }),
    p.band_slug ? h("a", { class: "band-link", href: `/bandas/${encodeURIComponent(p.band_slug)}`, "data-link": true, text: p.band }) : null,
    p.description ? h("span", { class: "muted", style: { fontSize: ".86rem" }, text: p.description }) : null,
    h("span", { class: "price", text: fmtPrice(p.price_cents, p.currency) }),
    h("button", { class: "btn btn-primary", type: "button", "data-buy": p.id, disabled: p.soldOut, text: p.soldOut ? "Agotado" : "Comprar" })));

export const shelf = (title, items, { link, linkText = "Mostrar todo", rail = true } = {}) => h("section", { class: "shelf" },
  h("div", { class: "shelf-head" }, h("h2", { text: title }), link ? h("a", { href: link, "data-link": true, text: linkText }) : null),
  h("div", { class: rail ? "rail" : "grid-cards" }, items));

export const empty = (title, text, action) => h("div", { class: "empty" }, h("strong", { text: title }), text ? h("p", { style: { margin: "4px 0 0" }, text }) : null, action ? h("p", { style: { marginTop: "14px" } }, action) : null);

export const skeletonRail = (n = 6, round = false) => h("div", { class: "rail" }, Array.from({ length: n }, () => h("div", { class: "card" }, h("div", { class: "cover skeleton", style: round ? { borderRadius: "50%" } : {} }), h("div", { class: "skeleton", style: { height: "14px", width: "70%", marginTop: "8px" } }))));

export const legalFooter = () => h("nav", { class: "footer-legal", "aria-label": "Información legal" },
  ["Aviso legal:aviso-legal", "Privacidad:privacidad", "Cookies:cookies", "Condiciones de venta:condiciones-venta", "Bases de los concursos:bases-concursos"].map((item) => {
    const [label, slug] = item.split(":");
    return h("a", { href: `/legal/${slug}.html`, text: label });
  }),
  h("a", { href: "/banda.html", text: "Portal de bandas" }));

// Turnstile en formularios que aparecen después de cargar la página.
export const mountTurnstile = (container) => {
  const tryRender = (attempt = 0) => {
    if (!container.isConnected) { if (attempt < 60) setTimeout(() => tryRender(attempt + 1), 150); return; }
    if (window.turnstile?.render) {
      container.replaceChildren();
      container.dataset.widget = window.turnstile.render(container, { sitekey: "0x4AAAAAAF_DP8Ss630qEKZN", theme: "dark" });
    } else if (attempt < 60) setTimeout(() => tryRender(attempt + 1), 150);
  };
  tryRender();
  return () => window.turnstile?.getResponse?.(container.dataset.widget) || container.querySelector('[name="cf-turnstile-response"]')?.value || "";
};
export const resetTurnstile = (container) => { try { window.turnstile?.reset(container.dataset.widget); } catch { /* nada */ } };
