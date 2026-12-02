import { loadBandProfile } from "../_shared/lib.js";
import { recordStat } from "../_shared/stats.js";

// GET /bandas/:slug — perfil público de una banda, renderizado en el servidor
// (así el enlace muestra foto, nombre y descripción al compartirlo en redes).

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[ch]);

const fmtDate = (value) => {
  if (!value) return "";
  const date = new Date(`${String(value).replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" });
};

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

const LINKS = [
  ["spotify_url", "Spotify"], ["deezer_url", "Deezer"], ["instagram_url", "Instagram"], ["youtube_url", "YouTube"],
  ["bandcamp_url", "Bandcamp"], ["website_url", "Web"], ["other_url", "Más música"]
];

const page = ({ title, description, image, url, body, status = 200 }) => new Response(`<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <meta property="og:type" content="profile" />
    <meta property="og:site_name" content="GrooveCave" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${esc(url)}" />
    ${image ? `<meta property="og:image" content="${esc(image)}" />` : ""}
    <meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />
    <link rel="canonical" href="${esc(url)}" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/styles.css" />
    <link rel="stylesheet" href="/app.css" />
    <link rel="stylesheet" href="/band-profile.css" />
    <link rel="stylesheet" href="/listener.css" />
  </head>
  <body>
    <header class="topbar"><div class="container nav"><a class="brand" href="/"><span class="brand-mark">🦇</span><span>GrooveCave</span></a><span class="nav-actions"><a class="button button-small button-dark" href="/#bandas">Bandas</a><a class="button button-small button-dark" href="/cuenta.html" data-account-link>Mi cuenta</a></span></div></header>
    <main class="profile">${body}</main>
    <script src="/listener.js"></script>
    <script src="/band-profile.js"></script>
  </body>
</html>`, {
  status,
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": status === 200 ? "public, max-age=60" : "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; media-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'"
  }
});

const notFound = (origin) => page({
  title: "Banda no encontrada | GrooveCave",
  description: "Esta banda no existe o todavía no está publicada en GrooveCave.",
  url: `${origin}/#bandas`,
  status: 404,
  body: `<div class="container profile-empty"><h1>Banda no encontrada</h1><p>Puede que todavía esté en revisión o que el enlace no sea correcto.</p><a class="button button-primary" href="/#bandas">Ver todas las bandas</a></div>`
});

export const onRequestGet = async ({ params, env, request }) => {
  const origin = new URL(request.url).origin;
  if (!env.GROOVECAVE_DB) return notFound(origin);
  let profile;
  try {
    profile = await loadBandProfile(env, params.slug);
  } catch (error) {
    console.error("band profile failed", error);
    return new Response("Error interno", { status: 500 });
  }
  if (!profile) return notFound(origin);
  // Visita al perfil (una por persona y día). Un fallo aquí nunca rompe la página.
  const isBot = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram/i.test(request.headers.get("User-Agent") || "");
  if (!isBot) await recordStat(env, request, { bandId: profile.band.id, kind: "view" }).catch(() => {});

  const { band, tracks, products, history } = profile;
  const price = (cents, currency) => new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  const url = `${origin}/bandas/${band.slug}`;
  const place = [band.genre, band.city].filter(Boolean).join(" · ");
  const description = band.bio ? band.bio.slice(0, 180) : `${band.name}: ${place}. Escúchala en GrooveCave, la casa de las bandas emergentes e independientes.`;
  const links = LINKS.filter(([field]) => band[field]).map(([field, label]) =>
    `<a class="profile-link" href="${esc(band[field])}" target="_blank" rel="noopener nofollow">${label}</a>`).join("");

  const trackList = tracks.length
    ? `<ol class="profile-tracks">${tracks.map((track, i) => `
        <li class="profile-track-row"><button type="button" class="profile-track" data-src="${esc(track.audioUrl)}" data-title="${esc(track.title)}" data-track-id="${track.id}" data-index="${i}">
          <span class="profile-track-icon" aria-hidden="true">▶</span>
          <span class="profile-track-text"><strong>${esc(track.title)}</strong><span>${esc(track.genre)}</span></span>
        </button><button type="button" class="track-fav" data-fav="${track.id}" aria-pressed="false" aria-label="Añadir «${esc(track.title)}» a favoritos">♡</button><button type="button" class="track-add" data-add="${track.id}" aria-label="Añadir «${esc(track.title)}» a una lista">＋</button></li>`).join("")}</ol>
       <div class="profile-player" hidden><p class="profile-now" aria-live="polite"></p><audio controls preload="none"></audio></div>`
    : `<p class="arena-empty">Esta banda aún no ha publicado canciones.</p>`;

  const contestItems = history.contests.map((item) => `
    <li class="portal-item">
      <header><strong>${esc(item.title)}</strong><span class="pill ${item.result.startsWith("ganadora") ? "approved" : ""}">${item.result.startsWith("ganadora") ? "🏆 " : ""}${esc(item.result)}</span></header>
      <p>Con «${esc(item.track || "")}»${item.votes ? ` · ${item.average.toFixed(2)} / 5 (${item.votes} ${item.votes === 1 ? "valoración" : "valoraciones"})` : ""}</p>
    </li>`).join("");

  const performanceItems = history.performances.map((item) => `
    <li class="portal-item">
      <header><strong>🎸 ${esc(item.song || "Canción IA ganadora")}</strong><span class="pill">${item.status === "done" ? "Tocada en directo" : "Próximo directo"}</span></header>
      <p>${esc(item.title)}${item.creator ? ` · creada por ${esc(item.creator)}` : ""}</p>
      ${item.event_date || item.venue ? `<p>${esc([fmtDate(item.event_date), item.venue].filter(Boolean).join(" · "))}</p>` : ""}
      ${item.video_url ? `<p><a class="inline-link" href="${esc(item.video_url)}" target="_blank" rel="noopener nofollow">Ver el directo</a></p>` : ""}
    </li>`).join("");

  const body = `
    <section class="profile-hero">
      <div class="container profile-hero-inner">
        ${band.photoUrl
          ? `<img class="profile-photo" src="${esc(band.photoUrl)}" alt="Foto de ${esc(band.name)}" width="180" height="180" />`
          : `<div class="profile-photo profile-photo-empty" aria-hidden="true">${esc(initials(band.name))}</div>`}
        <div class="profile-headline">
          <p class="eyebrow">${band.eligibility === "independiente" ? "Banda independiente" : "Banda emergente"}</p>
          <h1>${esc(band.name)}</h1>
          <p class="profile-place">${esc(place)}</p>
          <p class="profile-followers"><span data-groove-followers>${band.grooveFollowers}</span> en GrooveCave · ${Number(band.followers_count).toLocaleString("es-ES")} seguidores${{ spotify: " · verificado en Spotify", deezer: " · verificado en Deezer" }[band.followers_source] || ""}</p>
          <div class="profile-actions">
            ${tracks.length ? `<button type="button" class="button button-primary" data-play-all>▶ Escuchar</button>` : ""}
            <button type="button" class="button button-dark" data-follow="${band.id}" aria-pressed="false">Seguir</button>
            <button type="button" class="button button-dark" data-share data-url="${esc(url)}" data-title="${esc(band.name)}">Compartir</button>
          </div>
          ${links ? `<nav class="profile-links" aria-label="Enlaces de la banda">${links}</nav>` : ""}
        </div>
      </div>
    </section>
    <div class="container profile-body">
      <section class="portal-panel"><h2>Canciones</h2>${trackList}</section>
      ${products.length ? `<section class="portal-panel" id="merch"><h2>Merchandising</h2><div class="shop-grid">${products.map((product) => `
        <article class="shop-card">
          ${product.imageUrl ? `<img src="${esc(product.imageUrl)}" alt="${esc(product.title)}" loading="lazy" />` : `<div class="shop-card-empty" aria-hidden="true">👕</div>`}
          <div class="shop-card-body"><h3>${esc(product.title)}</h3>${product.description ? `<p>${esc(product.description)}</p>` : ""}
            <p class="shop-price">${price(product.price_cents, product.currency)}</p>
            <button type="button" class="button button-primary full-width" data-buy="${product.id}" ${product.soldOut ? "disabled" : ""}>${product.soldOut ? "Agotado" : "Comprar"}</button>
          </div>
        </article>`).join("")}</div></section>` : ""}
      ${band.bio ? `<section class="portal-panel"><h2>Sobre la banda</h2><p class="profile-bio">${esc(band.bio)}</p></section>` : ""}
      ${contestItems || performanceItems ? `<section class="portal-panel"><h2>Trayectoria en GrooveCave</h2><ul class="portal-list">${performanceItems}${contestItems}</ul></section>` : ""}
      <p class="profile-share-msg" aria-live="polite"></p>
    </div>`;

  const title = `${band.name} | GrooveCave`;
  const image = band.photoUrl ? `${origin}${band.photoUrl}` : `${origin}/assets/og-groovecave.png`;
  // Con la app disponible, se sirve la app completa con el perfil ya cargado (la música no se corta al navegar)
  // y las etiquetas para buscadores y redes sociales. Sin ella, la página independiente de siempre.
  if (env.ASSETS) {
    try {
      const shell = await env.ASSETS.fetch(new Request(`${origin}/`));
      if (shell.ok) {
        const html = (await shell.text())
          .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
          .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}" />`)
          .replace(/<!--SSR_HEAD-->[\s\S]*?<!--\/SSR_HEAD-->/, () => `
    <meta property="og:type" content="profile" />
    <meta property="og:site_name" content="GrooveCave" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${esc(url)}" />
    <meta property="og:image" content="${esc(image)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="canonical" href="${esc(url)}" />`)
          .replace(/<!--SSR_BODY-->[\s\S]*?<!--\/SSR_BODY-->/, () => `<div class="ssr">${body}</div><script type="application/json" id="gc-initial">${JSON.stringify(profile).replace(/</g, "\\u003c")}</script>`);
        return new Response(html, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=60",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": APP_CSP
          }
        });
      }
    } catch (error) {
      console.error("app shell failed", error);
    }
  }
  return page({ title, description, image, url, body });
};

const APP_CSP = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'";
