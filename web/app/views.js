// Pantallas de la app.
import {
  $, h, icon, api, cached, invalidate, coverEl, setBandColor, setTitle, greeting, fmtNumber, fmtDate, fmtPrice,
  GENRES, genreColors, toast, navigate
} from "./core.js";
import { playList, playTrack, DEMO_TRACKS, onPlayerChange, isCurrent, isPlaying } from "./player.js";

// Botón para escuchar una entrada de concurso con el reproductor de la app.
const contestAudio = (entry, contest) => {
  const track = { id: `c${entry.id}`, title: entry.title, band: entry.band?.name || entry.creator || "Canción IA", band_slug: entry.band?.slug || null, audioUrl: entry.audioUrl, genre: entry.genre, contestEntry: true };
  const btn = h("button", { class: "btn btn-ghost btn-sm", type: "button", style: { justifySelf: "start", margin: "6px 0" }, onclick: () => playTrack(track, contest.title) }, icon("play", "i"), "Escuchar");
  return btn;
};
import { trackList, trackCard, bandCard, productCard, eventCard, shelf, empty, skeletonRail, legalFooter, mountTurnstile, resetTurnstile, openReport } from "./components.js";

const L = () => window.GrooveListener;
const loadTracks = async () => (await cached("/api/tracks").catch(() => ({ tracks: [] }))).tracks || [];
const loadBands = async () => (await cached("/api/bands").catch(() => ({ bands: [] }))).bands || [];

// ============================== INICIO ==============================
export const homeView = async (view) => {
  setTitle("");
  const me = await L()?.ready;
  const hero = me
    ? h("section", { style: { marginTop: "8px" } }, h("p", { class: "kicker", text: "GrooveCave" }), h("h1", { class: "display-l", text: `${greeting()}, ${me.listener.displayName.split(" ")[0]}` }))
    : h("section", { class: "hero-feature" },
        h("div", {},
          h("p", { class: "kicker", text: "Música con alma" }),
          h("h1", { class: "display-xl" }, "El refugio de las ", h("span", { class: "gradient-text", text: "bandas emergentes" })),
          h("p", { text: "Bandas emergentes e independientes, la Banda del Mes que elige la comunidad y canciones IA que una banda real toca en directo. Cada escucha y cada compra apoya a quien hace la música." }),
          h("div", { class: "hero-actions" },
            h("button", { class: "btn btn-primary", type: "button", id: "heroPlay" }, icon("play", "i"), "Empezar a escuchar"),
            h("a", { class: "btn btn-ghost", href: "/para-bandas", "data-link": true, text: "Tengo una banda" }))),
        h("div", { class: "hero-art", id: "heroArt", "aria-hidden": "true" }));
  view.append(hero);

  const spotlightSlot = h("div");
  const newSlot = h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Novedades" })), skeletonRail());
  const bandsSlot = h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Bandas para descubrir" })), skeletonRail(6, true));
  const rest = h("div");
  view.append(spotlightSlot, newSlot, bandsSlot, rest);

  const [tracks, bands] = await Promise.all([loadTracks(), loadBands()]);
  const list = tracks.length ? tracks : DEMO_TRACKS;
  const heroPlay = $("#heroPlay");
  if (heroPlay) heroPlay.addEventListener("click", () => playList(list, 0, tracks.length ? "Novedades" : "Demo"));
  const art = $("#heroArt");
  if (art) art.append(...(bands.length ? bands : list).slice(0, 4).map((x) => coverEl(x.slug ? { ...x, band: x.name } : x, { label: x.name || x.title || "" })));

  // Banda del Mes en directo
  spotlight(spotlightSlot, bands);

  newSlot.replaceWith(shelf(tracks.length ? "Novedades" : "Así sonará GrooveCave", list.slice(0, 18).map((_, i) => trackCard(list, i, tracks.length ? "Novedades" : "Demo")),
    tracks.length ? { link: "/buscar", linkText: "Explorar" } : {}));
  if (!tracks.length) rest.append(h("p", { class: "dim", style: { marginTop: "-4px" }, text: "Son pistas de demostración: las canciones de las primeras bandas aparecerán aquí en cuanto se aprueben." }));
  bandsSlot.replaceWith(bands.length
    ? shelf("Bandas para descubrir", bands.slice().sort(() => Math.random() - 0.5).slice(0, 14).map(bandCard), { link: "/buscar" })
    : h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Bandas para descubrir" })), empty("Estamos abriendo las puertas", "Las primeras bandas están entrando. ¿Tienes una? Súbete al escenario.", h("a", { class: "btn btn-primary", href: "/para-bandas", "data-link": true, text: "Registrar mi banda" }))));

  // Géneros con música
  const genres = [...new Set(tracks.map((t) => t.genre))];
  rest.append(h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Explora por género" }), h("a", { href: "/buscar", "data-link": true, text: "Todos" })),
    h("div", { class: "grid-cards" }, (genres.length ? genres : GENRES.slice(0, 8)).slice(0, 8).map(genreTile))));

  // Concurso IA
  rest.append(h("section", { class: "shelf" }, h("a", { class: "hero-feature", href: "/concursos?tab=ia", "data-link": true, style: { minHeight: "0", background: "radial-gradient(120% 140% at 100% 0%, rgba(143,179,156,.35), transparent 60%), radial-gradient(90% 120% at 0% 100%, rgba(185,143,214,.35), transparent 60%), linear-gradient(135deg,#1d1a20,#141015)" } },
    h("div", {}, h("p", { class: "kicker", style: { color: "var(--moss)" }, text: "Canciones IA × directo" }), h("h2", { class: "display-l", text: "Crea con IA. Una banda real la toca en directo." }),
      h("p", { text: "Un concurso por género. La comunidad vota y la canción ganadora sube a un escenario de verdad." }),
      h("span", { class: "btn btn-ghost" }, "Ver concursos ", icon("right", "i"))))));

  // Próximos conciertos
  const { events = [] } = await cached("/api/events").catch(() => ({}));
  if (events.length) rest.append(h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Próximos conciertos" }), h("a", { href: "/conciertos", "data-link": true, text: "Ver todos" })),
    h("div", { class: "event-list" }, events.slice(0, 3).map((e) => eventCard(e)))));

  // Merch
  const { products = [] } = await cached("/api/shop").catch(() => ({}));
  if (products.length) rest.append(shelf("Apoya a tus bandas", products.slice(0, 10).map((p) => h("div", { style: { scrollSnapAlign: "start" } }, productCard(p))), { link: "/tienda", linkText: "Ir a la tienda" }));
  rest.append(legalFooter());
};

const spotlight = async (slot, bands = []) => {
  try {
    const { contests } = await cached("/api/contests?type=band_month&state=active");
    const contest = contests.find((c) => c.phase === "open") || contests[0];
    if (!contest) return;
    const detail = await api(`/api/contests/${contest.id}`);
    const top = detail.entries.slice().sort((a, b) => b.average - a.average || b.votes - a.votes).slice(0, 3);
    const leader = top[0];
    slot.append(h("section", { class: "shelf" },
      h("div", { class: "shelf-head" }, h("h2", { text: "Banda del Mes · en directo" }), h("a", { href: "/concursos", "data-link": true, text: "Votar" })),
      h("div", { class: "spotlight" },
        coverEl(leader?.band ? { ...(bands.find((b) => b.slug === leader.band.slug) || {}), name: leader.band.name, band: leader.band.name } : { title: contest.title }, { label: leader?.band?.name || "?" }),
        h("div", {},
          h("p", { class: "kicker", text: contest.title }),
          h("h3", { text: leader ? `Va en cabeza: ${leader.band?.name || leader.title}` : "¡Las inscripciones están abiertas!" }),
          top.length ? h("div", { class: "leader" }, top.map((e, i) => h("div", { class: "leader-row" },
            h("b", { text: i + 1 }),
            h("div", {}, h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px" } }, h("span", { text: e.band?.name || e.title }), h("span", { class: "muted", text: e.votes ? `${e.average.toFixed(1)} ★` : "—" })),
              h("div", { class: "meter" }, h("i", { style: { width: `${(e.average / 5) * 100}%` } }))),
            h("span")))) : h("p", { class: "muted", text: "Las bandas inscritas aparecerán aquí." })))));
  } catch { /* sin concursos */ }
};

const genreTile = (genre) => h("a", { class: "genre-tile", href: `/genero/${encodeURIComponent(genre)}`, "data-link": true, style: { background: genreColors(genre) }, text: genre });

// ============================== BUSCAR ==============================
export const searchView = async (view) => {
  setTitle("Buscar");
  const params = new URLSearchParams(location.search);
  const input = h("input", { id: "searchInput", type: "search", placeholder: "¿Qué quieres escuchar? Canción, banda, ciudad…", "aria-label": "Buscar", value: params.get("q") || "", autocomplete: "off" });
  const results = h("div");
  view.append(h("div", { class: "search-box", style: { marginTop: "8px" } }, icon("search", "i"), input), results);
  const [tracks, bands, shop] = await Promise.all([loadTracks(), loadBands(), cached("/api/shop").catch(() => ({ products: [] }))]);
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  const browse = () => {
    const cities = [...new Set(bands.map((b) => b.city).filter(Boolean))].sort();
    results.replaceChildren(...[
      cities.length ? h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Escenas locales" })),
        h("div", { class: "chips" }, cities.map((c) => h("button", { class: "chip", type: "button", text: c, onclick: () => { input.value = c; run(); } })))) : null,
      h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Explorar todo" })), h("div", { class: "grid-cards" }, GENRES.map(genreTile)))].filter(Boolean));
  };
  const run = () => {
    const q = norm(input.value.trim());
    history.replaceState({}, "", q ? `/buscar?q=${encodeURIComponent(input.value.trim())}` : "/buscar");
    if (!q) { browse(); return; }
    const t = tracks.filter((x) => norm(`${x.title} ${x.band} ${x.genre} ${x.band_city}`).includes(q));
    const b = bands.filter((x) => norm(`${x.name} ${x.genre} ${x.city}`).includes(q));
    const p = (shop.products || []).filter((x) => norm(`${x.title} ${x.band}`).includes(q));
    if (!t.length && !b.length && !p.length) { results.replaceChildren(h("div", { style: { marginTop: "24px" } }, empty(`Sin resultados para «${input.value.trim()}»`, "Prueba con otro nombre, un género o una ciudad."))); return; }
    results.replaceChildren(...[
      t.length ? h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Canciones" })), trackList(t.slice(0, 30), `Búsqueda «${input.value.trim()}»`)) : null,
      b.length ? shelf("Bandas", b.map(bandCard)) : null,
      p.length ? shelf("Merchandising", p.map((x) => h("div", {}, productCard(x)))) : null].filter(Boolean));
  };
  let timer;
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 160); });
  run();
  if (!params.get("q") && matchMedia("(min-width: 861px)").matches) input.focus();
};

// ============================== GÉNERO ==============================
export const genreView = async (view, { genre }) => {
  setTitle(genre);
  document.documentElement.style.setProperty("--band", "200, 120, 60");
  const [tracks, bands] = await Promise.all([loadTracks(), loadBands()]);
  const list = tracks.filter((t) => t.genre === genre);
  const gBands = bands.filter((b) => b.genre === genre);
  view.append(h("header", { class: "collection-hero", style: { background: `${genreColors(genre)}` } },
    h("div", { class: "info" }, h("p", { class: "kicker", style: { color: "#fff" }, text: "Género" }), h("h1", { text: genre }),
      h("div", { class: "facts" }, h("span", { text: `${list.length} canciones · ${gBands.length} bandas` })))));
  view.append(h("div", { class: "action-bar" }, list.length ? h("button", { class: "play-fab", type: "button", "aria-label": `Reproducir ${genre}`, onclick: () => playList(list, 0, genre) }, icon("play")) : null));
  view.append(list.length ? trackList(list, genre) : empty(`Aún no hay ${genre} en GrooveCave`, "¿Tocas este género? Las primeras bandas tienen todos los focos.", h("a", { class: "btn btn-primary", href: "/para-bandas", "data-link": true, text: "Registrar mi banda" })));
  if (gBands.length) view.append(shelf(`Bandas de ${genre}`, gBands.map(bandCard)));
};

// ============================== BANDA ==============================
export const bandView = async (view, { slug }, initial) => {
  let data = initial;
  if (!data) {
    view.append(h("div", { class: "collection-hero band" }, h("div", { class: "cover skeleton" }), h("div", { class: "info", style: { flex: 1 } }, h("div", { class: "skeleton", style: { height: "64px", width: "60%" } }))));
    try { data = await cached(`/api/bands/${encodeURIComponent(slug)}`, 30_000); }
    catch (error) {
      view.replaceChildren(h("div", { style: { marginTop: "32px" } }, empty("Banda no encontrada", "Puede que todavía esté en revisión o que el enlace no sea correcto.", h("a", { class: "btn btn-primary", href: "/buscar", "data-link": true, text: "Buscar bandas" }))));
      return;
    }
    view.replaceChildren();
  }
  const { band, tracks: rawTracks, products = [], history, events = [] } = data;
  setTitle(band.name);
  await setBandColor({ ...band, band: band.name });
  const tracks = rawTracks.map((t) => ({ ...t, band: band.name, band_slug: band.slug, photoUrl: band.photoUrl }));
  const facts = [
    band.eligibility === "independiente" ? "Banda independiente" : "Banda emergente",
    [band.genre, band.city].filter(Boolean).join(" · "),
    `${fmtNumber(band.followers_count)} seguidores${["spotify", "deezer"].includes(band.followers_source) ? " ✓" : ""}`
  ];
  view.append(h("header", { class: "collection-hero band" },
    coverEl({ ...band, band: band.name }, { label: band.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("") }),
    h("div", { class: "info" },
      h("span", { class: "badge-pill" }, icon("check", "i"), band.eligibility === "independiente" ? "Independiente verificada" : "Emergente verificada"),
      h("h1", { text: band.name }),
      h("div", { class: "facts" }, facts.map((f) => h("span", { text: f })), h("span", {}, h("b", { "data-groove-followers": true, text: band.grooveFollowers ?? 0 }), " en GrooveCave")))));

  const follow = h("button", { class: "btn btn-ghost", type: "button", "data-follow": band.id, "aria-pressed": "false", text: "Seguir" });
  const share = h("button", { class: "icon-btn", type: "button", "aria-label": "Compartir", onclick: async () => {
    const url = `${location.origin}/bandas/${band.slug}`;
    try { if (navigator.share) await navigator.share({ title: `${band.name} en GrooveCave`, url }); else { await navigator.clipboard.writeText(url); toast("Enlace copiado."); } } catch { /* cancelado */ }
  } }, icon("share"));
  const mainPlay = h("button", { class: "play-fab", type: "button", "aria-label": `Reproducir ${band.name}`, disabled: !tracks.length, onclick: () => playList(tracks, 0, band.name) }, icon("play"));
  const shuffleBtn = h("button", { class: "icon-btn", type: "button", "aria-label": "Reproducir en aleatorio", onclick: () => { const i = Math.floor(Math.random() * tracks.length); playList(tracks, i, band.name); } }, icon("shuffle"));
  const report = h("button", { class: "icon-btn", type: "button", "aria-label": `Denunciar a ${band.name}`, title: "Denunciar", onclick: () => openReport({ type: "band", id: band.id, name: band.name }) }, icon("flag"));
  view.append(h("div", { class: "action-bar" }, mainPlay, tracks.length > 1 ? shuffleBtn : null, follow, share, report));
  const syncPlay = () => { const on = tracks.some(isCurrent) && isPlaying(); mainPlay.replaceChildren(icon(on ? "pause" : "play")); };
  const off = onPlayerChange(syncPlay); syncPlay();
  L()?.sync();

  const links = [["spotify_url", "Spotify"], ["deezer_url", "Deezer"], ["instagram_url", "Instagram"], ["youtube_url", "YouTube"], ["bandcamp_url", "Bandcamp"], ["website_url", "Web"], ["other_url", "Más música"]]
    .filter(([k]) => band[k]).map(([k, label]) => h("a", { href: band[k], target: "_blank", rel: "noopener nofollow", text: label }));

  const left = h("div", {}, h("h2", { style: { fontSize: "1.4rem", fontWeight: 800, margin: "8px 0 12px" }, text: "Canciones" }),
    tracks.length ? trackList(tracks, band.name, { showBand: false }) : empty("Todavía no hay canciones publicadas", "Sigue a la banda para enterarte cuando suban su música."));
  const right = h("div", { style: { display: "grid", gap: "16px" } },
    band.bio || links.length ? h("section", { class: "panel" }, h("h3", { text: "Sobre la banda" }), band.bio ? h("p", { class: "prose", style: { margin: "0 0 14px" }, text: band.bio }) : null, links.length ? h("div", { class: "link-pills" }, links) : null) : null,
    history && (history.contests.length || history.performances.length) ? h("section", { class: "panel" }, h("h3", { text: "Trayectoria" }), h("ul", { class: "timeline" },
      history.performances.map((p) => h("li", {}, h("strong", { text: `🎸 ${p.song || "Canción IA ganadora"}` }), h("span", { text: [p.status === "done" ? "Tocada en directo" : "Próximo directo", fmtDate(p.event_date), p.venue].filter(Boolean).join(" · ") }), p.video_url ? h("a", { href: p.video_url, target: "_blank", rel: "noopener", style: { color: "var(--gold)", fontWeight: 700 }, text: "Ver el directo" }) : null)),
      history.contests.map((c) => h("li", {}, h("strong", { text: `${c.result.startsWith("ganadora") ? "🏆 " : ""}${c.title}` }), h("span", { text: `${c.result} · «${c.track || ""}»${c.votes ? ` · ${c.average.toFixed(2)} ★` : ""}` }))))) : null);
  view.append(h("div", { class: "two-col", style: { marginTop: "12px" } }, left, right));
  if (events.length) {
    const gigs = h("section", { class: "shelf", id: "conciertos" }, h("div", { class: "shelf-head" }, h("h2", { text: "Próximos conciertos" })),
      h("div", { class: "event-list" }, events.map((e) => eventCard({ ...e, band: band.name }, { showBand: false }))));
    view.append(gigs);
    if (location.hash === "#conciertos") setTimeout(() => gigs.scrollIntoView({ behavior: "smooth" }), 200);
  }
  if (products.length) {
    const merch = shelf(`Merch de ${band.name}`, products.map((p) => h("div", {}, productCard({ ...p, band: band.name }))));
    merch.id = "merch";
    view.append(merch);
    if (location.hash === "#merch") setTimeout(() => merch.scrollIntoView({ behavior: "smooth" }), 200);
  }
  view.append(legalFooter());
  return off;
};

// ============================== BIBLIOTECA ==============================
export const libraryView = async (view) => {
  setTitle("Tu biblioteca");
  const me = await L()?.ready;
  if (!L()?.me) { authView(view); return; }
  view.append(h("div", { style: { marginTop: "8px", display: "flex", alignItems: "end", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" } },
    h("div", {}, h("p", { class: "kicker", text: "Tu biblioteca" }), h("h1", { class: "display-l", text: L().me.listener.displayName }))));
  const body = h("div");
  view.append(body);
  const paint = async () => {
    const [data, tickets] = await Promise.all([api("/api/me/library"), api("/api/me/tickets").catch(() => ({ tickets: [] }))]);
    const ticketsSlot = tickets.tickets.length ? h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Tus entradas" }), h("a", { href: "/conciertos", "data-link": true, text: "Más conciertos" })),
      h("div", { class: "event-list" }, tickets.tickets.map(ticketRow))) : null;
    const favs = data.favorites.map((t) => ({ ...t }));
    const favHero = h("section", { class: "hero-feature", style: { minHeight: "0", marginTop: "18px", background: "linear-gradient(135deg,#5b2a4a,#e86a83 60%,#f3c776)" } },
      h("div", {}, h("p", { class: "kicker", style: { color: "#fff" }, text: "Lista" }), h("h2", { class: "display-l", text: "Tus favoritos" }), h("p", { text: `${favs.length} ${favs.length === 1 ? "canción" : "canciones"}` })),
      favs.length ? h("button", { class: "play-fab", type: "button", "aria-label": "Reproducir favoritos", onclick: () => playList(favs, 0, "Tus favoritos") }, icon("play")) : null);
    body.replaceChildren(favHero,
      favs.length ? h("div", { style: { marginTop: "12px" } }, trackList(favs, "Tus favoritos")) : h("p", { class: "muted", style: { marginTop: "12px" }, text: "Pulsa ♥ en cualquier canción para guardarla aquí." }),
      h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Tus listas" })),
        newPlaylistForm(paint),
        data.playlists.length ? h("div", { style: { display: "grid", gap: "12px", marginTop: "14px" } }, data.playlists.map((p) => playlistPanel(p, paint))) : h("p", { class: "muted", text: "Crea una lista y añade canciones con el botón ⊕." })),
      ticketsSlot,
      data.follows.length ? shelf("Bandas que sigues", data.follows.map(bandCard)) : h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "Bandas que sigues" })), h("p", { class: "muted", text: "Pulsa «Seguir» en una banda para tenerla aquí." })),
      accountPanel(data.listener),
      legalFooter());
  };
  await paint();
  const onChange = () => { if (view.isConnected) paint().catch(() => {}); };
  window.addEventListener("gc:library-changed", onChange);
  return () => window.removeEventListener("gc:library-changed", onChange);
};

const newPlaylistForm = (refresh) => {
  const input = h("input", { class: "input", name: "title", maxlength: "80", placeholder: "Nombre de la nueva lista", "aria-label": "Nombre de la nueva lista", required: true, style: { maxWidth: "320px" } });
  return h("form", { style: { display: "flex", gap: "10px", flexWrap: "wrap" }, onsubmit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    try { await api("/api/me/playlists", { title: input.value.trim() }); input.value = ""; await L().load(); await refresh(); } catch (error) { toast(error.message); }
  } }, input, h("button", { class: "btn btn-ghost", type: "submit", text: "Crear lista" }));
};

const playlistPanel = (p, refresh) => {
  const tracks = p.tracks;
  const act = (body) => api(`/api/me/playlists/${p.id}`, body).then(async () => { await L().load(); await refresh(); }).catch((e) => toast(e.message));
  return h("details", { class: "panel" },
    h("summary", { style: { cursor: "pointer", display: "flex", alignItems: "center", gap: "14px", listStyle: "none" } },
      h("div", { class: "cover", style: { width: "56px", height: "56px", borderRadius: "10px", overflow: "hidden" } }, ...coverEl({ title: p.title, band: p.title }, { label: "" }).childNodes),
      h("div", { style: { flex: 1, minWidth: 0 } }, h("strong", { style: { display: "block", fontSize: "1.05rem" }, text: p.title }), h("span", { class: "muted", text: `${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"}` })),
      tracks.length ? h("button", { class: "play-fab sm", type: "button", "aria-label": `Reproducir ${p.title}`, onclick: (e) => { e.preventDefault(); playList(tracks, 0, p.title); } }, icon("play")) : null),
    h("div", { style: { marginTop: "12px" } },
      tracks.length ? trackList(tracks, p.title) : h("p", { class: "muted", text: "Añade canciones con ⊕ desde cualquier lista." }),
      h("div", { style: { display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap" } },
        h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Renombrar", onclick: () => { const t = prompt("Nuevo nombre de la lista", p.title); if (t && t.trim()) act({ action: "rename", title: t.trim() }); } }),
        h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Borrar lista", onclick: () => { if (confirm(`¿Borrar «${p.title}»?`)) act({ action: "delete" }); } }))));
};

const accountPanel = (listener) => h("section", { class: "shelf" }, h("div", { class: "panel" },
  h("h3", { text: "Tu cuenta" }), h("p", { class: "muted", style: { margin: "0 0 12px" }, text: `Sesión iniciada como ${listener.email}` }),
  h("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap" } },
    h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Cerrar sesión", onclick: async () => { await api("/api/me/logout", {}); await L().load(); invalidate(); navigate("/"); updateAccountChip(); } }),
    h("a", { class: "btn btn-ghost btn-sm", href: "/cuenta.html", text: "Borrar mi cuenta" }))));

// Acceso y registro dentro de la app (sin recargar: la música sigue sonando).
const authView = (view) => {
  const msgLogin = h("p", { class: "form-msg", "aria-live": "polite" });
  const msgReg = h("p", { class: "form-msg", "aria-live": "polite" });
  const ts = h("div");
  const login = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    const d = new FormData(e.target);
    try { await api("/api/me/login", { email: d.get("email"), password: d.get("password") }); await afterAuth(); } catch (error) { msgLogin.textContent = error.message; }
  } },
    h("label", {}, "Email", h("input", { type: "email", name: "email", autocomplete: "email", required: true })),
    h("label", {}, "Contraseña", h("input", { type: "password", name: "password", autocomplete: "current-password", required: true })),
    h("button", { class: "btn btn-primary", type: "submit", text: "Entrar" }), msgLogin,
    h("a", { href: "/cuenta.html", class: "muted", style: { fontSize: ".88rem" }, text: "¿Has olvidado tu contraseña?" }));
  let getToken;
  const register = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    const d = new FormData(e.target);
    try {
      await api("/api/me/register", { displayName: d.get("displayName"), email: d.get("email"), password: d.get("password"), consent: d.get("consent") === "on", turnstileToken: getToken() });
      await afterAuth();
    } catch (error) { msgReg.textContent = error.message; resetTurnstile(ts); }
  } },
    h("label", {}, "Tu nombre", h("input", { name: "displayName", maxlength: "60", autocomplete: "nickname", required: true })),
    h("label", {}, "Email", h("input", { type: "email", name: "email", autocomplete: "email", required: true })),
    h("label", {}, "Contraseña (mínimo 8 caracteres)", h("input", { type: "password", name: "password", minlength: "8", autocomplete: "new-password", required: true })),
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "consent", required: true }), h("span", {}, "He leído y acepto la ", h("a", { href: "/legal/privacidad.html", target: "_blank", text: "información de privacidad" }), ".")),
    ts, h("button", { class: "btn btn-primary", type: "submit", text: "Crear cuenta gratis" }), msgReg);
  view.append(
    h("section", { class: "hero-feature", style: { minHeight: "0" } }, h("div", {},
      h("p", { class: "kicker", text: "Tu biblioteca" }), h("h1", { class: "display-l", text: "Guarda la música que te remueve" }),
      h("p", { text: "Con tu cuenta gratuita guardas favoritos, sigues a tus bandas, creas listas y votas en los concursos con un clic." }))),
    h("div", { class: "two-col", style: { marginTop: "20px", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px,100%), 1fr))" } },
      h("section", { class: "panel" }, h("h2", { text: "Entrar" }), login),
      h("section", { class: "panel" }, h("h2", { text: "Crear cuenta" }), register)),
    legalFooter());
  getToken = mountTurnstile(ts);
};

const afterAuth = async () => {
  await L().load();
  invalidate();
  updateAccountChip();
  navigate("/biblioteca", { replace: true });
};

export const updateAccountChip = () => {
  const me = L()?.me;
  $("#accountName").textContent = me ? me.listener.displayName.split(" ")[0] : "Entrar";
  $("#accountAvatar").textContent = me ? me.listener.displayName.trim()[0].toUpperCase() : "?";
  const chip = $("#accountChip");
  chip.href = "/biblioteca";
  chip.setAttribute("data-link", "");
  paintSideLibrary();
};

// Biblioteca resumida en la barra lateral (escritorio).
export const paintSideLibrary = async () => {
  const box = $("#sideLibrary");
  if (!box) return;
  const me = L()?.me;
  if (!me) {
    box.replaceChildren(h("div", { class: "side-cta" }, h("strong", { text: "Crea tu primera lista" }), h("p", { text: "Guarda canciones, sigue bandas y vota con tu cuenta gratuita." }), h("a", { class: "btn btn-primary btn-sm", href: "/biblioteca", "data-link": true, text: "Entrar o registrarme" })),
      h("div", { class: "side-cta" }, h("strong", { text: "¿Tienes una banda?" }), h("p", { text: "Sube tu música, vende tu merch y compite en la Banda del Mes." }), h("a", { class: "btn btn-ghost btn-sm", href: "/para-bandas", "data-link": true, text: "Saber más" })));
    return;
  }
  try {
    const data = await cached("/api/me/library", 15_000);
    box.replaceChildren(
      h("a", { class: "side-item", href: "/biblioteca", "data-link": true }, h("div", { class: "cover", style: { background: "linear-gradient(135deg,#5b2a4a,#e86a83 60%,#f3c776)", display: "grid", placeItems: "center" } }, icon("heart-fill", "i")), h("div", {}, h("strong", { text: "Tus favoritos" }), h("span", { text: `Lista · ${data.favorites.length} canciones` }))),
      data.playlists.map((p) => h("button", { class: "side-item", type: "button", style: { width: "100%", border: 0, background: "none", textAlign: "left", cursor: "pointer" }, onclick: () => p.tracks.length ? playList(p.tracks, 0, p.title) : navigate("/biblioteca") },
        coverEl({ title: p.title, band: p.title }), h("div", { style: { minWidth: 0 } }, h("strong", { text: p.title }), h("span", { text: `Lista · ${p.tracks.length}` })))),
      data.follows.map((b) => h("a", { class: "side-item", href: `/bandas/${encodeURIComponent(b.slug)}`, "data-link": true }, coverEl({ ...b, band: b.name }, { cls: "round", label: b.name[0] }), h("div", { style: { minWidth: 0 } }, h("strong", { text: b.name }), h("span", { text: "Banda" })))));
  } catch { /* nada */ }
};

// ============================== CONCURSOS ==============================
export const contestsView = async (view) => {
  setTitle("Concursos");
  const tab = new URLSearchParams(location.search).get("tab") === "ia" ? "ia" : "mes";
  view.append(h("div", { style: { marginTop: "8px" } }, h("p", { class: "kicker", text: "La comunidad decide" }), h("h1", { class: "display-l", text: "Concursos" })));
  const tabs = h("div", { class: "chips tabs", role: "tablist" },
    h("button", { class: "chip", type: "button", role: "tab", "aria-pressed": String(tab === "mes"), onclick: () => navigate("/concursos") }, "🏆 Banda del Mes"),
    h("button", { class: "chip", type: "button", role: "tab", "aria-pressed": String(tab === "ia"), onclick: () => navigate("/concursos?tab=ia") }, "🤖 Canciones IA × directo"));
  view.append(tabs);
  const root = h("div", { class: "contest-root" });
  if (tab === "mes") {
    view.append(h("p", { class: "muted", style: { maxWidth: "70ch" }, text: "Cada mes, las bandas inscritas compiten con una canción. Puntúa de 1 a 5 (o abstente): gana la mejor de cada género y la mejor absoluta, con un mínimo de 3 valoraciones." }), root);
    window.GrooveArena.mountContestList(root, "band_month", { emptyText: "La primera Banda del Mes se anunciará muy pronto.", audioButton: contestAudio });
  } else {
    view.append(h("ol", { class: "steps", style: { marginBottom: "18px" } },
      h("li", {}, h("strong", { text: "Crea" }), h("span", { text: "Compón un tema con IA para el género del concurso." })),
      h("li", {}, h("strong", { text: "Vota" }), h("span", { text: "La comunidad puntúa las canciones de 1 a 5." })),
      h("li", {}, h("strong", { text: "Directo" }), h("span", { text: "Una banda de GrooveCave interpreta la ganadora en un concierto." }))), root);
    const formWrap = h("section", { class: "panel", hidden: true, style: { marginTop: "18px", maxWidth: "680px" } });
    view.append(formWrap);
    window.GrooveArena.mountContestList(root, "ai_song", { emptyText: "El primer concurso de canciones IA se abrirá pronto.", entryLabel: "Creada por", audioButton: contestAudio, onSelect: (c) => aiForm(formWrap, c) });
  }
  view.append(h("p", { class: "dim", style: { marginTop: "18px", fontSize: ".85rem" } }, "Consulta las ", h("a", { href: "/legal/bases-concursos.html", style: { textDecoration: "underline" }, text: "bases de los concursos" }), "."), legalFooter());
};

const aiForm = (wrap, contest) => {
  const accepting = contest && ["open", "upcoming"].includes(contest.phase);
  wrap.hidden = !accepting;
  if (!accepting) return;
  const ts = h("div");
  const msg = h("p", { class: "form-msg", "aria-live": "polite" });
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    data.set("cf-turnstile-response", getToken());
    if (data.get("file")?.size > 25 * 1024 * 1024) { msg.textContent = "El archivo debe pesar como máximo 25 MB."; return; }
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Subiendo…";
    try {
      const res = await fetch(`/api/contests/${contest.id}/ai-submit`, { method: "POST", body: data });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "No se pudo enviar la canción.");
      form.reset();
      msg.textContent = "¡Recibida! La revisaremos y, si cumple las bases, entrará en la votación.";
    } catch (error) { msg.textContent = error.message; resetTurnstile(ts); }
    finally { btn.disabled = false; btn.textContent = "Enviar canción"; }
  } },
    h("label", {}, "Título de la canción", h("input", { name: "title", maxlength: "120", required: true })),
    h("div", { class: "form-row" },
      h("label", {}, "Tu nombre o alias", h("input", { name: "creatorName", maxlength: "100", required: true })),
      h("label", {}, "Email (no se publica)", h("input", { type: "email", name: "email", maxlength: "254", required: true }))),
    h("label", {}, "Herramienta de IA", h("input", { name: "aiTool", maxlength: "80", placeholder: "Suno, Udio…", required: true })),
    h("label", {}, "Notas para la banda (opcional)", h("textarea", { name: "notes", rows: "3", maxlength: "2000", placeholder: "Tonalidad, tempo, letra, ideas para el directo…" })),
    h("label", {}, "Audio (MP3, WAV, OGG, FLAC o M4A · máx. 25 MB)", h("input", { type: "file", name: "file", accept: "audio/*", required: true })),
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "rights", required: true }), h("span", { text: "Las condiciones de la herramienta de IA me permiten presentar esta canción y que una banda la interprete en directo." })),
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "consent", required: true }), h("span", {}, "Acepto la ", h("a", { href: "/legal/privacidad.html", target: "_blank", text: "privacidad" }), " y las ", h("a", { href: "/legal/bases-concursos.html", target: "_blank", text: "bases" }), ".")),
    h("label", { class: "honeypot", "aria-hidden": "true" }, "No completar", h("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
    ts, h("button", { class: "btn btn-primary", type: "submit", text: "Enviar canción" }), msg);
  wrap.replaceChildren(h("h2", { text: `Envía tu canción IA · ${contest.genre}` }), form);
  const getToken = mountTurnstile(ts);
};

// ============================== TIENDA ==============================
export const shopView = async (view) => {
  setTitle("Tienda");
  const status = new URLSearchParams(location.search).get("pedido");
  view.append(h("section", { class: "hero-feature", style: { minHeight: "0", marginTop: "8px" } }, h("div", {},
    h("p", { class: "kicker", text: "Tienda" }), h("h1", { class: "display-l", text: "Lleva a tus bandas puestas" }),
    h("p", {}, "Camisetas, vinilos y más, directamente de las bandas. La mayor parte de cada compra va para ellas. ", h("a", { href: "/legal/condiciones-venta.html", style: { textDecoration: "underline" }, text: "Condiciones de venta" }), "."))));
  if (status) view.append(h("p", { class: "notice", style: { marginTop: "16px" }, text: status === "ok" ? "¡Gracias por tu compra! Recibirás la confirmación por email y la banda te enviará el pedido." : "Has cancelado el pago. No se ha cobrado nada." }));
  const input = h("input", { type: "search", placeholder: "Buscar producto o banda", "aria-label": "Buscar en la tienda" });
  const grid = h("div", { class: "grid-cards", style: { gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 100%), 1fr))", marginTop: "16px" } });
  view.append(h("div", { class: "search-box", style: { marginTop: "20px" } }, icon("search", "i"), input), grid, legalFooter());
  const { products = [] } = await cached("/api/shop", 30_000).catch(() => ({}));
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const list = products.filter((p) => !q || `${p.title} ${p.band}`.toLowerCase().includes(q));
    grid.replaceChildren(...(list.length ? list.map(productCard) : [h("div", { style: { gridColumn: "1 / -1" } }, empty(products.length ? "No hay productos que coincidan" : "La tienda está calentando motores", products.length ? "" : "Las bandas están preparando su merchandising. ¡Vuelve pronto!"))]));
  };
  input.addEventListener("input", paint);
  paint();
};

// ============================== CONCIERTOS ==============================
export const eventsView = async (view) => {
  setTitle("Conciertos");
  const status = new URLSearchParams(location.search).get("compra");
  view.append(h("section", { class: "hero-feature", style: { minHeight: "0", marginTop: "8px", background: "radial-gradient(120% 140% at 100% 0%, rgba(226,104,60,.35), transparent 60%), radial-gradient(90% 120% at 0% 100%, rgba(243,199,118,.28), transparent 60%), linear-gradient(135deg,#21170f,#140f0b)" } }, h("div", {},
    h("p", { class: "kicker", text: "Conciertos" }), h("h1", { class: "display-l", text: "Vívelas en directo" }),
    h("p", {}, "Entradas para los conciertos de las bandas de GrooveCave. Pagas con tarjeta, recibes el QR al momento y casi todo el dinero va para la banda. ", h("a", { href: "/legal/condiciones-venta.html#entradas", style: { textDecoration: "underline" }, text: "Condiciones" }), "."))));
  if (status === "cancelada") view.append(h("p", { class: "notice", style: { marginTop: "16px" }, text: "Has cancelado el pago. No se ha cobrado nada y las entradas vuelven a estar disponibles." }));
  const input = h("input", { type: "search", placeholder: "Buscar banda, sala o ciudad", "aria-label": "Buscar conciertos" });
  const cities = h("div", { class: "chips", style: { marginTop: "14px" } });
  const list = h("div", { class: "event-list", style: { marginTop: "16px" } });
  view.append(h("div", { class: "search-box", style: { marginTop: "20px" } }, icon("search", "i"), input), cities, list, legalFooter());
  const { events = [], maxPerOrder = 6 } = await cached("/api/events", 30_000).catch(() => ({}));
  let city = "";
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const paint = () => {
    const q = norm(input.value.trim());
    const shown = events.filter((e) => (!city || e.city === city) && (!q || norm(`${e.band} ${e.title} ${e.venue} ${e.city}`).includes(q)));
    list.replaceChildren(...(shown.length ? shown.map((e) => eventCard(e, { maxPerOrder })) : [empty(events.length ? "No hay conciertos que coincidan" : "Pronto habrá conciertos", events.length ? "" : "Las bandas están preparando sus fechas. Sigue a tus favoritas para no perderte nada.")]));
  };
  const allCities = [...new Set(events.map((e) => e.city))].sort();
  if (allCities.length > 1) cities.append(...["", ...allCities].map((c) => h("button", { class: "chip", type: "button", "aria-pressed": String(c === city), text: c || "Todas", onclick: (ev) => {
    city = c; cities.querySelectorAll(".chip").forEach((chip) => chip.setAttribute("aria-pressed", String(chip === ev.currentTarget))); paint();
  } })));
  input.addEventListener("input", paint);
  paint();
};

const ticketRow = (t) => {
  const date = new Date(`${String(t.starts_at).replace(" ", "T")}Z`).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const state = t.status === "refunded" || t.event_status === "cancelled" ? "Cancelado · reembolsado" : `${t.quantity} ${t.quantity === 1 ? "entrada" : "entradas"}`;
  return h("div", { class: "ticket-row" },
    h("div", { style: { display: "grid", gap: "2px" } },
      h("strong", { text: `${t.band} · ${t.title}` }),
      h("span", { class: "muted", text: `${date} · ${t.venue}, ${t.city} · ${state}` })),
    t.orderUrl && t.status === "paid" ? h("a", { class: "btn btn-primary btn-sm", href: t.orderUrl, text: "Ver entradas (QR)" }) : null);
};

// ============================== PARA BANDAS ==============================
export const forBandsView = async (view) => {
  setTitle("Para bandas");
  view.append(h("section", { class: "hero-feature", style: { marginTop: "8px" } }, h("div", {},
    h("p", { class: "kicker", text: "Para bandas" }), h("h1", { class: "display-xl" }, "Tu música, ", h("span", { class: "gradient-text", text: "tu escenario" })),
    h("p", { text: "Perfil propio, estadísticas reales, tienda de merch, venta de entradas para tus conciertos, la Banda del Mes y la oportunidad de tocar en directo las canciones IA ganadoras. Sin multinacionales de por medio." }),
    h("div", { class: "hero-actions" }, h("a", { class: "btn btn-primary", href: "#registro", text: "Registrar mi banda" }), h("a", { class: "btn btn-ghost", href: "/banda.html", text: "Ya tengo clave: ir al portal" })))));
  view.append(h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", { text: "¿Quién puede entrar?" })),
    h("div", { class: "grid-cards", style: { gridTemplateColumns: "repeat(auto-fit, minmax(min(280px,100%),1fr))" } },
      h("div", { class: "panel" }, h("p", { class: "kicker", text: "Emergente" }), h("h3", { text: "Menos de 100.000 seguidores" }), h("p", { class: "muted", text: "Sumando todas las plataformas. Da igual con quién publiques." })),
      h("div", { class: "panel" }, h("p", { class: "kicker", text: "Independiente" }), h("h3", { text: "Sin contrato con una multinacional" }), h("p", { class: "muted", text: "Aunque tengas más seguidores: si no estás con Universal, Sony o Warner (ni sus sellos), eres bienvenida. Los sellos indie cuentan como independientes." })),
      h("div", { class: "panel" }, h("p", { class: "kicker", text: "Automático" }), h("h3", { text: "Verificado con Deezer" }), h("p", { class: "muted", text: "Con tu perfil de Deezer comprobamos fans y sellos de tus discos. Sin papeleo." })))));
  view.append(h("ol", { class: "steps", style: { marginTop: "24px" } },
    h("li", {}, h("strong", { text: "Regístrate" }), h("span", { text: "Rellena el formulario. Lo revisamos a mano." })),
    h("li", {}, h("strong", { text: "Recibe tu clave" }), h("span", { text: "Te llega por email con el acceso a tu portal." })),
    h("li", {}, h("strong", { text: "Sube y vende" }), h("span", { text: "Canciones, foto, merch, entradas y estadísticas en tu portal." })),
    h("li", {}, h("strong", { text: "Compite" }), h("span", { text: "Banda del Mes y directos de canciones IA." }))));
  const section = h("section", { class: "shelf", id: "registro" }, h("div", { class: "panel", style: { maxWidth: "760px" } }, h("h2", { class: "display-l", style: { marginBottom: "16px" }, text: "Registra tu banda" }), bandForm()));
  view.append(section, legalFooter());
  if (location.hash === "#registro") setTimeout(() => section.scrollIntoView({ behavior: "smooth" }), 100);
  view.querySelector('a[href="#registro"]')?.addEventListener("click", (e) => { e.preventDefault(); section.scrollIntoView({ behavior: "smooth" }); });
};

const bandForm = () => {
  const ts = h("div");
  const msg = h("p", { class: "form-msg", "aria-live": "polite" });
  const hint = h("p", { class: "form-msg", "aria-live": "polite" });
  const labelWrap = h("label", { hidden: true }, "Nombre del sello", h("input", { name: "labelName", maxlength: "120" }));
  const genreSelect = h("select", { name: "genre", required: true }, h("option", { value: "", text: "Selecciona un género" }), GENRES.map((g) => h("option", { value: g, text: g })));
  const status = h("select", { name: "labelStatus", required: true },
    h("option", { value: "autogestion", text: "Autogestionados, sin sello" }), h("option", { value: "indie", text: "Con un sello independiente" }), h("option", { value: "multinacional", text: "Con Universal, Sony, Warner o uno de sus sellos" }));
  const followers = h("input", { type: "number", name: "followers", min: "0", step: "1", required: true });
  const updateHint = () => {
    labelWrap.hidden = status.value === "autogestion";
    const n = Number(followers.value || 0);
    hint.textContent = n >= 100000 && status.value === "multinacional" ? "Con más de 100.000 seguidores y contrato con una multinacional no podéis entrar en GrooveCave."
      : n >= 100000 ? "Podéis entrar como banda independiente: verificaremos que vuestros discos no salen con una multinacional." : "";
  };
  status.addEventListener("change", updateHint);
  followers.addEventListener("input", updateHint);
  let getToken;
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    const d = new FormData(form);
    const payload = Object.fromEntries(d);
    payload.followers = Number(payload.followers);
    payload.consent = d.get("consent") === "on";
    payload.turnstileToken = getToken();
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const result = await api("/api/bands", payload);
      form.reset();
      updateHint();
      const how = { deezer: " Hemos verificado vuestros datos en Deezer.", spotify: " Hemos verificado vuestros seguidores en Spotify." }[result.verifiedWith] || "";
      msg.textContent = `¡Solicitud recibida!${how} Os escribiremos con vuestra clave de banda cuando la aprobemos.`;
    } catch (error) { msg.textContent = error.message; }
    finally { btn.disabled = false; resetTurnstile(ts); }
  } },
    h("div", { class: "form-row" }, h("label", {}, "Nombre de la banda", h("input", { name: "name", maxlength: "100", required: true })), h("label", {}, "Género principal", genreSelect)),
    h("div", { class: "form-row" }, h("label", {}, "Ciudad (opcional)", h("input", { name: "city", maxlength: "80" })), h("label", {}, "Email de contacto (no se publica)", h("input", { type: "email", name: "email", maxlength: "254", required: true }))),
    h("label", {}, "Biografía corta (opcional)", h("textarea", { name: "bio", rows: "3", maxlength: "1500" })),
    h("div", { class: "form-row" }, h("label", {}, "Perfil de Deezer (recomendado: verificamos con él)", h("input", { type: "url", name: "deezerUrl", placeholder: "https://www.deezer.com/artist/…" })), h("label", {}, "Perfil de Spotify", h("input", { type: "url", name: "spotifyUrl", placeholder: "https://open.spotify.com/artist/…" }))),
    h("label", {}, "Otro enlace (Bandcamp, YouTube, Instagram…)", h("input", { type: "url", name: "otherUrl", placeholder: "https://…" })),
    h("div", { class: "form-row" }, h("label", {}, "Seguidores totales (todas las plataformas)", followers), h("label", {}, "Situación discográfica", status)),
    labelWrap, hint,
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "consent", required: true }), h("span", {}, "Los datos son ciertos y acepto la ", h("a", { href: "/legal/privacidad.html", target: "_blank", text: "privacidad" }), " y las ", h("a", { href: "/legal/bases-concursos.html", target: "_blank", text: "bases de los concursos" }), ".")),
    h("label", { class: "honeypot", "aria-hidden": "true" }, "No completar", h("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
    ts, h("button", { class: "btn btn-primary", type: "submit", text: "Enviar solicitud" }), msg);
  getToken = mountTurnstile(ts);
  return form;
};
