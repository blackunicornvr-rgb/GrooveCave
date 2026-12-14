// Servidor local que imita Cloudflare Pages: sirve web/ y enruta /api/* a las Functions
// con D1 (SQLite en memoria) y R2 simulados. Uso: node tests/dev-server.mjs [--seed] [puerto]
// Turnstile y Spotify se simulan; ADMIN_TOKEN local = "admin-local-groovecave-0123456789".
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { D1, R2 } from "./mocks.mjs";

const fn = (path) => import(new URL(`../web/functions/api/${path}`, import.meta.url));
const routes = [
  [/^\/api\/waitlist$/, "waitlist.js", () => ({})],
  [/^\/api\/bands$/, "bands/index.js", () => ({})],
  [/^\/api\/bands\/([^/]+)$/, "bands/[slug].js", (m) => ({ slug: m[1] })],
  [/^\/api\/tracks$/, "tracks/index.js", () => ({})],
  [/^\/api\/audio\/(.+)$/, "audio/[[path]].js", (m) => ({ path: m[1].split("/") })],
  [/^\/api\/band-portal$/, "band-portal/index.js", () => ({})],
  [/^\/api\/band-portal\/(profile|photo|stats|shop|product-image|events)$/, null, (m) => ({ portal: m[1] })],
  [/^\/api\/me(?:\/(.*))?$/, "me/[[path]].js", (m) => ({ path: m[1] ? m[1].split("/") : [] })],
  [/^\/api\/stats\/play$/, "stats/play.js", () => ({})],
  [/^\/api\/shop$/, "shop/index.js", () => ({})],
  [/^\/api\/shop\/(checkout|webhook)$/, null, (m) => ({ shop: m[1] })],
  [/^\/api\/events$/, "events/index.js", () => ({})],
  [/^\/api\/events\/checkout$/, "events/checkout.js", () => ({})],
  [/^\/entradas\/(.+)$/, "../entradas/[[path]].js", (m) => ({ path: m[1].split("/") })],
  [/^\/api\/images\/(.+)$/, "images/[[path]].js", (m) => ({ path: m[1].split("/") })],
  [/^\/bandas\/([^/]+)$/, "../bandas/[slug].js", (m) => ({ slug: decodeURIComponent(m[1]) })],
  [/^\/api\/voter$/, "voter.js", () => ({})],
  [/^\/api\/reports$/, "reports.js", () => ({})],
  [/^\/api\/contests$/, "contests/index.js", () => ({})],
  [/^\/api\/contests\/(\d+)$/, "contests/[id]/index.js", (m) => ({ id: m[1] })],
  [/^\/api\/contests\/(\d+)\/(vote|enter|ai-submit|perform)$/, null, (m) => ({ id: m[1] })],
  [/^\/api\/admin\/(.+)$/, "admin/[[path]].js", (m) => ({ path: m[1].split("/") })]
];

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = String(url);
  if (target.includes("turnstile")) return Response.json({ success: true, hostname: "localhost" });
  if (target.includes("spotify.com")) return new Response("{}", { status: 503 });
  if (target.includes("api.deezer.com")) {
    // Deezer simulado: una banda independiente grande y una homónima famosa.
    const { pathname, searchParams } = new URL(target);
    const artists = {
      777: { name: "Banda Pendiente", nb_fan: 250000, albums: [{ id: 7771, release_date: "2025-09-01", label: "Subterfuge Records" }] },
      888: { name: "Los Tejados", nb_fan: 1800000, albums: [{ id: 8881, release_date: "2024-02-01", label: "Universal Music Spain" }] }
    };
    if (pathname === "/search/artist") return Response.json({ data: Object.entries(artists).filter(([, a]) => a.name.toLowerCase() === searchParams.get("q").toLowerCase()).map(([id, a]) => ({ id: Number(id), name: a.name, nb_fan: a.nb_fan })) });
    let m = pathname.match(/^\/artist\/(\d+)\/albums$/);
    if (m) return Response.json({ data: artists[m[1]]?.albums || [] });
    m = pathname.match(/^\/artist\/(\d+)$/);
    if (m) return Response.json({ id: Number(m[1]), ...artists[m[1]], link: `https://www.deezer.com/artist/${m[1]}` });
    m = pathname.match(/^\/album\/(\d+)$/);
    if (m) return Response.json({ label: Object.values(artists).flatMap((a) => a.albums).find((a) => String(a.id) === m[1])?.label });
  }
  return realFetch(url, init);
};

const ADMIN = "admin-local-groovecave-0123456789";
const webRoot = new URL("../web/", import.meta.url).pathname;
// Imita env.ASSETS de Cloudflare Pages (archivos estáticos).
const ASSETS = {
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    try { return new Response(await readFile(join(webRoot, pathname === "/" ? "index.html" : pathname)), { headers: { "Content-Type": "text/html; charset=utf-8" } }); }
    catch { return new Response("Not found", { status: 404 }); }
  }
};
const env = {
  ASSETS,
  GROOVECAVE_DB: new D1(), GROOVECAVE_AUDIO: new R2(),
  TURNSTILE_SECRET_KEY: "local", TURNSTILE_SITE_KEY: "local", ADMIN_TOKEN: ADMIN, VOTE_SECRET: "voto-local-groovecave-0123456789"
};

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain" };

const toRequest = async (req, port) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  Object.entries(req.headers).forEach(([k, v]) => headers.set(k, Array.isArray(v) ? v.join(", ") : v));
  headers.set("CF-Connecting-IP", req.socket.remoteAddress || "127.0.0.1");
  return new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
};

const callApi = async (request) => {
  const { pathname } = new URL(request.url);
  // Las rutas de /bandas/ se enrutan igual que /api/.
  for (const [pattern, file, getParams] of routes) {
    const match = pathname.match(pattern);
    if (!match) continue;
    const params = getParams(match);
    const mod = await fn(file || (params.portal ? `band-portal/${params.portal}.js` : params.shop ? `shop/${params.shop}.js` : `contests/[id]/${match[2]}.js`));
    const handler = mod[`onRequest${request.method[0]}${request.method.slice(1).toLowerCase()}`];
    if (!handler) return new Response("Method Not Allowed", { status: 405 });
    return handler({ request, env, params });
  }
  return new Response("Not found", { status: 404 });
};

// --- Datos de ejemplo -----------------------------------------------------
const wav = (freq, seconds = 6) => {
  const rate = 8000, n = rate * seconds, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 8000), 44 + i * 2);
  return new File([buf], "demo.wav", { type: "audio/wav" });
};

const seed = async (port) => {
  const json = (path, method, body, headers = {}) => callApi(new Request(`http://localhost:${port}${path}`, {
    method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": `9.9.${Math.random() * 250 | 0}.${Math.random() * 250 | 0}`, ...headers }, body: JSON.stringify(body)
  })).then((r) => r.json());
  const admin = (path, body) => callApi(new Request(`http://localhost:${port}/api/admin/${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body)
  })).then((r) => r.json());
  const bands = [["Cables Rojos", "Funk", "Sevilla", 3200], ["Siroco Azul", "Soul", "Valencia", 18400], ["La Cueva Brass", "Afrobeat", "Madrid", 920], ["Prisma Sur", "Funk", "Málaga", 51000]];
  const keys = {};
  for (const [name, genre, city, followers] of bands) {
    await json("/api/bands", "POST", { name, genre, city, bio: `${genre} desde ${city}.`, email: `${name.replace(/\s/g, "")}@ex.com`, otherUrl: "https://bandcamp.com", followers, labelStatus: "autogestion", consent: true, turnstileToken: "x" });
  }
  await json("/api/bands", "POST", { name: "Banda Pendiente", genre: "Rock", email: "p@ex.com", deezerUrl: "https://www.deezer.com/es/artist/777", followers: 90000, labelStatus: "indie", labelName: "Subterfuge Records", consent: true, turnstileToken: "x" });
  await json("/api/bands", "POST", { name: "Los Tejados", genre: "Indie Pop", email: "t@ex.com", otherUrl: "https://bandcamp.com/tejados", followers: 1200, labelStatus: "autogestion", consent: true, turnstileToken: "x" });
  const pending = await admin("pending");
  for (const band of pending.bands.filter((b) => !["Banda Pendiente", "Los Tejados"].includes(b.name))) {
    keys[band.name] = (await admin(`bands/${band.id}`, { action: "approve" })).bandKey;
    const form = new FormData();
    form.set("bandKey", keys[band.name]); form.set("title", `Directo en ${band.city}`); form.set("genre", band.genre); form.set("rights", "on");
    form.set("file", wav(220 + band.id * 40));
    await callApi(new Request(`http://localhost:${port}/api/tracks`, { method: "POST", body: form, headers: { "CF-Connecting-IP": "8.8.8.8" } }));
  }
  for (const track of (await admin("pending")).tracks) await admin(`tracks/${track.id}`, { action: "approve" });
  // Perfil completo de ejemplo (la foto se toma de SEED_PHOTO si existe).
  await json("/api/band-portal/profile", "POST", {
    bandKey: keys["Cables Rojos"], city: "Sevilla",
    bio: "Cuarteto de funk sevillano nacido en un local de ensayo de Triana.\nGroove de bajo, vientos y mucha calle.",
    instagramUrl: "https://instagram.com/cablesrojos", youtubeUrl: "https://youtube.com/@cablesrojos", bandcampUrl: "https://cablesrojos.bandcamp.com"
  });
  if (process.env.SEED_PHOTO) {
    const form = new FormData();
    form.set("bandKey", keys["Cables Rojos"]);
    form.set("file", new File([await readFile(process.env.SEED_PHOTO)], "foto.jpg", { type: "image/jpeg" }));
    await callApi(new Request(`http://localhost:${port}/api/band-portal/photo`, { method: "POST", body: form, headers: { "CF-Connecting-IP": "6.6.6.6" } }));
  }
  const month = await admin("contests", { type: "band_month", title: "Banda del Mes · Diciembre 2026", description: "Vota tu banda favorita de cada género.", opensAt: "2026-11-01 00:00", closesAt: "2026-12-31 23:00" });
  const { tracks } = await (await callApi(new Request(`http://localhost:${port}/api/tracks`))).json();
  for (const [name, key] of Object.entries(keys)) {
    const track = tracks.find((t) => t.band === name);
    await json(`/api/contests/${month.id}/enter`, "POST", { bandKey: key, trackId: track.id });
  }
  const aiOpen = await admin("contests", { type: "ai_song", title: "IA Funk · Diciembre", genre: "Funk", description: "Envía un funk creado con IA. La ganadora la tocará una banda en directo.", opensAt: "2026-11-01", closesAt: "2026-12-31" });
  const aiClosed = await admin("contests", { type: "ai_song", title: "IA Soul · Noviembre", genre: "Soul", opensAt: "2026-10-01", closesAt: "2026-12-15" });
  for (const [contestId, title, i] of [[aiOpen.id, "Robot Groove", 1], [aiOpen.id, "Silicon Strut", 2], [aiClosed.id, "Neon Heartache", 3]]) {
    const form = new FormData();
    Object.entries({ title, creatorName: `Creador ${i}`, email: `c${i}@ex.com`, aiTool: "Suno", rights: "on", consent: "on", "cf-turnstile-response": "x" }).forEach(([k, v]) => form.set(k, v));
    form.set("file", wav(300 + i * 50));
    await callApi(new Request(`http://localhost:${port}/api/contests/${contestId}/ai-submit`, { method: "POST", body: form, headers: { "CF-Connecting-IP": `7.7.7.${i}` } }));
  }
  for (const song of (await admin("pending")).aiSongs) await admin(`ai-songs/${song.id}`, { action: "approve" });
  // Votos de ejemplo de varios votantes.
  const db = env.GROOVECAVE_DB.db;
  const entries = db.prepare("SELECT id, contest_id FROM contest_entries").all();
  for (let v = 0; v < 5; v++) {
    db.prepare("INSERT INTO voters (id, ip_hash) VALUES (?, 'seed')").run(`seed${v}`.padEnd(32, "0"));
    for (const entry of entries) db.prepare("INSERT INTO votes (contest_id, entry_id, voter_id, score) VALUES (?, ?, ?, ?)").run(entry.contest_id, entry.id, `seed${v}`.padEnd(32, "0"), 1 + ((entry.id * 3 + v) % 5));
  }
  await admin(`contests/${aiClosed.id}/close`, {});
  await admin(`contests/${aiClosed.id}/performance`, { bandId: pending.bands.find((b) => b.name === "Siroco Azul").id, eventDate: "2026-12-12 21:00", venue: "Sala Moon, Valencia" });
  // Tienda, oyente y estadísticas de ejemplo.
  const shopCall = (body) => json("/api/band-portal/shop", "POST", { bandKey: keys["Cables Rojos"], ...body });
  const tee = await shopCall({ action: "create", title: "Camiseta «Cables Rojos»", description: "Algodón orgánico, serigrafía a mano.", price: "20", stock: "25" });
  await shopCall({ action: "create", title: "Vinilo «Directo en Sevilla»", description: "Edición limitada de 300 copias.", price: "24,90", stock: "0" });
  if (process.env.SEED_PHOTO) {
    const form = new FormData();
    form.set("bandKey", keys["Cables Rojos"]); form.set("productId", String(tee.id));
    form.set("file", new File([await readFile(process.env.SEED_PHOTO)], "tee.jpg", { type: "image/jpeg" }));
    await callApi(new Request(`http://localhost:${port}/api/band-portal/product-image`, { method: "POST", body: form, headers: { "CF-Connecting-IP": "6.6.6.7" } }));
  }
  for (let d = 0; d < 30; d++) {
    const day = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    const trackId = tracks.find((t) => t.band === "Cables Rojos").id;
    const bandId = pending.bands.find((b) => b.name === "Cables Rojos").id;
    db.prepare("INSERT INTO stat_daily (day, band_id, track_id, kind, count) VALUES (?, ?, ?, 'play', ?)").run(day, bandId, trackId, 5 + ((d * 7) % 23));
    db.prepare("INSERT INTO stat_daily (day, band_id, track_id, kind, count) VALUES (?, ?, 0, 'view', ?)").run(day, bandId, 2 + ((d * 5) % 9));
  }
  // Conciertos de ejemplo y una compra pagada con dos entradas (sin Stripe en local).
  const evCall = (body) => json("/api/band-portal/events", "POST", { bandKey: keys["Cables Rojos"], ...body });
  const at = (days, hour) => { const d = new Date(Date.now() + days * 86400000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
  const gig = await evCall({ action: "create", title: "Presentación de «Cables Rojos»", venue: "Sala Malandar", city: "Sevilla", address: "C/ Torneo 43", startsAt: at(12, 20), price: "12", capacity: "150", description: "Puertas a las 21:30. Teloneros: Los Grillos.", externalUrl: "https://example.com/entradas" });
  await evCall({ action: "create", title: "Acústico en la terraza", venue: "La Fábrica", city: "Madrid", startsAt: at(26, 19), price: "8,50", capacity: "12", externalUrl: "https://example.com/entradas2" });
  db.prepare("INSERT INTO ticket_orders (event_id, band_id, quantity, amount_cents, commission_cents, stripe_session_id, status, buyer_email, buyer_name, paid_at) SELECT id, band_id, 2, 2400, 120, 'cs_test_local_demo', 'paid', 'fan@example.com', 'Ana Fan', datetime('now') FROM events WHERE id = ?").run(gig.id);
  const orderId = db.prepare("SELECT id FROM ticket_orders WHERE stripe_session_id = 'cs_test_local_demo'").get().id;
  db.prepare("INSERT INTO tickets (order_id, event_id, code) VALUES (?, ?, 'GR00VECAVE01'), (?, ?, 'GR00VECAVE02')").run(orderId, gig.id, orderId, gig.id);
  console.log(`Entradas de ejemplo: http://localhost:${port}/entradas/pedido/cs_test_local_demo`);
  console.log("Datos de ejemplo cargados. Clave de banda (Cables Rojos):", keys["Cables Rojos"]);
};

const port = Number(process.argv.find((a) => /^\d+$/.test(a)) || 8788);
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let response;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/bandas/") || url.pathname.startsWith("/entradas/")) {
      response = await callApi(await toRequest(req, port));
    } else {
      let file = normalize(join(webRoot, url.pathname === "/" ? "index.html" : url.pathname));
      if (!file.includes("/web/") || file.includes("/functions/")) throw Object.assign(new Error(), { code: "ENOENT" });
      // Como Cloudflare Pages: /cuenta → cuenta.html y, si no hay archivo, la app (index.html).
      if (!extname(file)) {
        file = await readFile(`${file}.html`).then(() => `${file}.html`).catch(() => join(webRoot, "index.html"));
      }
      response = new Response(await readFile(file), { headers: { "Content-Type": types[extname(file)] || "application/octet-stream" } });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(error.code === "ENOENT" ? 404 : 500);
    res.end(error.code === "ENOENT" ? "Not found" : String(error));
  }
}).listen(port, async () => {
  console.log(`GrooveCave local en http://localhost:${port} (admin: ${ADMIN})`);
  if (process.argv.includes("--seed")) await seed(port);
});
