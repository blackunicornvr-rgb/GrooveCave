// Componentes visuales reutilizables: filas de canciones, tarjetas, estanterías y productos.
import { h, icon, coverEl, fmtPrice, api, toast, $$ } from "./core.js";
import { playList, isCurrent, isPlaying, isFavorite, toggleFavorite, addToQueue, playNext, onPlayerChange } from "./player.js";

// Menú «Cola»: reproducir a continuación o añadir al final (botón de la fila o clic derecho).
export const openQueueMenu = (track, anchor, point) => {
  document.getElementById("gcQueueMenu")?.remove();
  const close = () => { menu.remove(); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", esc); };
  const item = (text, fn) => h("button", { type: "button", role: "menuitem", text, onclick: () => { close(); fn(track); } });
  const menu = h("div", { id: "gcQueueMenu", class: "gc-menu", role: "menu", "aria-label": `Cola: ${track.title}` },
    h("p", { text: "Cola" }), item("Reproducir a continuación", playNext), item("Añadir al final de la cola", addToQueue));
  document.body.append(menu);
  const rect = point ? { right: point.x + menu.offsetWidth, bottom: point.y } : anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.scrollY + rect.bottom + 6, window.scrollY + window.innerHeight - menu.offsetHeight - 12)}px`;
  menu.style.left = `${Math.max(12, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 12))}px`;
  const outside = (e) => { if (!menu.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === "Escape") { close(); anchor?.focus(); } };
  setTimeout(() => { document.addEventListener("pointerdown", outside, true); document.addEventListener("keydown", esc); }, 0);
  menu.querySelector("button").focus();
};

export const eq = () => h("span", { class: `eq${isPlaying() ? "" : " paused"}`, "aria-hidden": "true" }, h("i"), h("i"), h("i"));

// Fila de canción (lista numerada). `list` es la cola que se reproduce al pulsarla.
export const trackRow = (list, index, context, { showCover = true, showBand = true } = {}) => {
  const t = list[index];
  const fav = h("button", { class: `icon-btn fav${isFavorite(t) ? " is-on" : ""}`, type: "button", "aria-label": `Favorito: ${t.title}`, "aria-pressed": String(isFavorite(t)), onclick: (e) => { e.stopPropagation(); toggleFavorite(t); } }, icon(isFavorite(t) ? "heart-fill" : "heart"));
  const add = t.demo ? null : h("button", { class: "icon-btn", type: "button", "data-add": t.id, "aria-label": `Añadir «${t.title}» a una lista`, onclick: (e) => e.stopPropagation() }, icon("plus"));
  const queueBtn = h("button", { class: "icon-btn queue-btn", type: "button", "aria-label": `Añadir «${t.title}» a la cola`, title: "Añadir a la cola", "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); openQueueMenu(t, e.currentTarget); } }, icon("queue"));
  const flag = t.demo ? null : h("button", { class: "icon-btn report-btn", type: "button", "aria-label": `Denunciar «${t.title}»`, title: "Denunciar", onclick: (e) => { e.stopPropagation(); openReport({ type: "track", id: t.id, name: `${t.title}${t.band ? ` · ${t.band}` : ""}` }); } }, icon("flag"));
  const row = h("li", {
    class: `track-row${isCurrent(t) ? " is-current" : ""}`, tabindex: "0", "data-key": `${t.demo ? "d" : "t"}${t.id}`,
    onclick: () => playList(list, index, context),
    onkeydown: (e) => { if (e.key === "Enter") playList(list, index, context); },
    oncontextmenu: (e) => { e.preventDefault(); openQueueMenu(t, row, { x: e.clientX, y: e.clientY }); }
  },
    h("span", { class: "num" }, isCurrent(t) ? eq() : [h("span", { class: "n", text: index + 1 }), h("span", { class: "row-play" }, icon("play"))]),
    showCover ? coverEl(t) : h("span"),
    h("div", { class: "meta" },
      h("strong", {}, t.title, t.demo ? h("span", { class: "demo-badge", text: "DEMO" }) : null),
      showBand ? h("span", {}, t.band_slug ? h("a", { href: `/bandas/${encodeURIComponent(t.band_slug)}`, "data-link": true, text: t.band, onclick: (e) => e.stopPropagation() }) : t.band, t.genre ? ` · ${t.genre}` : "") : h("span", { text: t.genre || "" })),
    h("div", { class: "row-actions" }, fav, queueBtn, add, flag));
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
    h("button", { class: "btn btn-primary", type: "button", "data-buy": p.id, disabled: p.soldOut, text: p.soldOut ? "Agotado" : "Comprar" }),
    h("button", { class: "report-link", type: "button", text: "Denunciar", onclick: () => openReport({ type: "product", id: p.id, name: `${p.title}${p.band ? ` · ${p.band}` : ""}` }) })));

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

// ---------- Denunciar contenido ----------
const REASONS = [
  ["copyright", "Infringe derechos de autor (es mi obra o la represento)"],
  ["offensive", "Contenido ofensivo, odio o acoso"],
  ["spam", "Spam o engaño"],
  ["impersonation", "Suplanta a otra persona o banda"],
  ["illegal", "Otro contenido ilegal"],
  ["other", "Otro motivo"]
];

// Abre un diálogo para denunciar una canción, banda o producto. target = { type, id, name }.
export const openReport = (target) => {
  document.querySelector("dialog.report-dialog")?.remove();
  const logged = Boolean(window.GrooveListener?.me);
  const ts = logged ? null : h("div", { class: "turnstile-wrap" });
  const getToken = ts ? mountTurnstile(ts) : () => "";
  const msg = h("p", { class: "form-msg", "aria-live": "polite" });
  const emailInput = h("input", { type: "email", name: "email", maxlength: "254", autocomplete: "email" });
  const emailLabel = h("span", { text: "Tu email (opcional, no se publica)" });
  const details = h("textarea", { name: "details", maxlength: "2000", rows: "4", placeholder: "Cuéntanos qué pasa. Si es tu obra, indica cuál es y dónde se publicó." });
  const reason = h("select", { name: "reason", required: true, onchange: () => {
    emailInput.required = reason.value === "copyright";
    emailLabel.textContent = reason.value === "copyright" ? "Tu email (obligatorio para derechos de autor, no se publica)" : "Tu email (opcional, no se publica)";
  } }, h("option", { value: "", text: "Elige un motivo" }), REASONS.map(([value, text]) => h("option", { value, text })));
  const submit = h("button", { class: "btn btn-primary", type: "submit", text: "Enviar denuncia" });
  const close = () => { dialog.close(); dialog.remove(); };
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    msg.textContent = "Enviando…";
    try {
      await api("/api/reports", {
        type: target.type, id: target.id, reason: reason.value, details: details.value,
        name: form.elements.name.value, email: emailInput.value, turnstileToken: getToken()
      });
      form.replaceChildren(h("p", { class: "notice", text: "Gracias. Hemos recibido tu denuncia y la revisaremos lo antes posible. Si el contenido incumple las normas, lo retiraremos." }),
        h("button", { class: "btn btn-ghost", type: "button", text: "Cerrar", onclick: close }));
      toast("Denuncia enviada.");
    } catch (error) {
      msg.textContent = error.message;
      if (ts) resetTurnstile(ts);
      submit.disabled = false;
    }
  } },
    h("label", {}, "Motivo", reason),
    h("label", {}, "Explicación", details),
    h("div", { class: "form-row" },
      h("label", {}, "Tu nombre (opcional)", h("input", { name: "name", maxlength: "100", autocomplete: "name" })),
      h("label", {}, emailLabel, emailInput)),
    ts,
    h("p", { class: "muted", style: { fontSize: ".82rem", margin: 0 } }, "Usaremos estos datos solo para gestionar la denuncia. ",
      h("a", { href: "/legal/privacidad.html", target: "_blank", style: { color: "var(--gold)" }, text: "Privacidad" })),
    msg,
    h("div", { style: { display: "flex", gap: "10px", justifyContent: "flex-end" } },
      h("button", { class: "btn btn-ghost", type: "button", text: "Cancelar", onclick: close }), submit));
  const dialog = h("dialog", { class: "report-dialog", "aria-labelledby": "reportTitle", oncancel: (e) => { e.preventDefault(); close(); }, onclick: (e) => { if (e.target === dialog) close(); } },
    h("div", { class: "report-box" },
      h("h2", { id: "reportTitle", text: "Denunciar contenido" }),
      h("p", { class: "muted", style: { margin: "0 0 14px" }, text: target.name }),
      form));
  document.body.append(dialog);
  dialog.showModal();
};
