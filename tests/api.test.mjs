// Pruebas de la API con D1 simulado sobre SQLite real (node:sqlite), R2 en memoria y Turnstile/Spotify simulados.
// Ejecutar: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { D1, R2 } from "./mocks.mjs";

import * as bands from "../web/functions/api/bands/index.js";
import * as bandSlug from "../web/functions/api/bands/[slug].js";
import * as tracks from "../web/functions/api/tracks/index.js";
import * as audio from "../web/functions/api/audio/[[path]].js";
import * as portal from "../web/functions/api/band-portal/index.js";
import * as portalProfile from "../web/functions/api/band-portal/profile.js";
import * as portalPhoto from "../web/functions/api/band-portal/photo.js";
import * as images from "../web/functions/api/images/[[path]].js";
import * as profilePage from "../web/functions/bandas/[slug].js";
import * as voterApi from "../web/functions/api/voter.js";
import * as contests from "../web/functions/api/contests/index.js";
import * as contest from "../web/functions/api/contests/[id]/index.js";
import * as vote from "../web/functions/api/contests/[id]/vote.js";
import * as enter from "../web/functions/api/contests/[id]/enter.js";
import * as aiSubmit from "../web/functions/api/contests/[id]/ai-submit.js";
import * as perform from "../web/functions/api/contests/[id]/perform.js";
import * as admin from "../web/functions/api/admin/[[path]].js";
import * as waitlist from "../web/functions/api/waitlist.js";
import { majorLabelOf } from "../web/functions/_shared/eligibility.js";
import * as me from "../web/functions/api/me/[[path]].js";
import * as statsPlay from "../web/functions/api/stats/play.js";
import * as portalStats from "../web/functions/api/band-portal/stats.js";
import * as portalShop from "../web/functions/api/band-portal/shop.js";
import * as productImage from "../web/functions/api/band-portal/product-image.js";
import * as shop from "../web/functions/api/shop/index.js";
import * as checkout from "../web/functions/api/shop/checkout.js";
import * as webhook from "../web/functions/api/shop/webhook.js";
import { hmac } from "../web/functions/_shared/lib.js";
import * as robots from "../web/functions/robots.txt.js";
import * as sitemap from "../web/functions/sitemap.xml.js";
import * as reports from "../web/functions/api/reports.js";
import { existsSync, readFileSync } from "node:fs";
import * as events from "../web/functions/api/events/index.js";
import * as eventCheckout from "../web/functions/api/events/checkout.js";
import * as portalEvents from "../web/functions/api/band-portal/events.js";
import * as ticketPage from "../web/functions/entradas/[[path]].js";
import { normalizeCode, formatCode, qrSvg } from "../web/functions/_shared/tickets.js";

// --- Simuladores ----------------------------------------------------------

let spotifyFollowersMock = null;
// Deezer simulado: artistas por id ({ name, nb_fan, albums: [{ id, release_date, label }] }).
let deezerArtists = {};
let deezerDown = false;
globalThis.fetch = async function (url) {
  const target = String(url);
  if (target.includes("turnstile")) return Response.json({ success: true, hostname: "groovecave.test" });
  if (target.includes("accounts.spotify.com")) return Response.json({ access_token: "x" });
  if (target.includes("api.spotify.com")) return Response.json({ followers: { total: spotifyFollowersMock } });
  if (target.includes("api.deezer.com")) {
    if (deezerDown) return new Response("down", { status: 503 });
    const { pathname, searchParams } = new URL(target);
    if (pathname === "/search/artist") {
      const q = searchParams.get("q").toLowerCase();
      return Response.json({ data: Object.entries(deezerArtists).filter(([, a]) => a.name.toLowerCase() === q).map(([id, a]) => ({ id: Number(id), name: a.name, nb_fan: a.nb_fan })) });
    }
    let m = pathname.match(/^\/artist\/(\d+)\/albums$/);
    if (m) return Response.json({ data: (deezerArtists[m[1]]?.albums || []).map(({ id, release_date }) => ({ id, release_date })) });
    m = pathname.match(/^\/artist\/(\d+)$/);
    if (m) return deezerArtists[m[1]] ? Response.json({ id: Number(m[1]), name: deezerArtists[m[1]].name, nb_fan: deezerArtists[m[1]].nb_fan, link: `https://www.deezer.com/artist/${m[1]}` }) : Response.json({ error: { message: "no data" } });
    m = pathname.match(/^\/album\/(\d+)$/);
    if (m) {
      const album = Object.values(deezerArtists).flatMap((a) => a.albums || []).find((al) => String(al.id) === m[1]);
      return Response.json({ id: Number(m[1]), label: album?.label });
    }
  }
  if (target.includes("api.stripe.com/v1/checkout/sessions")) {
    stripeCalls.push(Object.fromEntries(new URLSearchParams(String(arguments[1]?.body))));
    return Response.json({ id: `cs_test_${stripeCalls.length}`, url: `https://checkout.stripe.com/c/pay/cs_test_${stripeCalls.length}` });
  }
  if (target.includes("api.stripe.com/v1/refunds")) {
    const body = Object.fromEntries(new URLSearchParams(String(arguments[1]?.body)));
    refundCalls.push(body);
    if (body.payment_intent === "pi_falla") return Response.json({ error: { message: "no" } }, { status: 400 });
    return Response.json({ id: `re_${refundCalls.length}`, status: "succeeded" });
  }
  if (target.includes("api.resend.com/emails")) {
    sentEmails.push(JSON.parse(arguments[1].body));
    return Response.json({ id: `email_${sentEmails.length}` });
  }
  throw new Error(`fetch inesperado: ${target}`);
};
const stripeCalls = [];
const refundCalls = [];
const sentEmails = [];

const ADMIN = "admin-token-de-pruebas-suficientemente-largo";
const makeEnv = (extra = {}) => ({
  GROOVECAVE_DB: new D1(), GROOVECAVE_AUDIO: new R2(),
  TURNSTILE_SECRET_KEY: "s", TURNSTILE_SITE_KEY: "k", ADMIN_TOKEN: ADMIN,
  VOTE_SECRET: "secreto-de-voto-suficientemente-largo", ...extra
});

let ipCounter = 1;
const call = async (handler, env, { method = "GET", path = "/", body, form, params = {}, headers = {}, ip } = {}) => {
  const init = { method, headers: { "CF-Connecting-IP": ip || `10.0.0.${ipCounter++}`, ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers["Content-Type"] = "application/json"; }
  if (form) init.body = form;
  const request = new Request(`https://groovecave.test${path}`, init);
  const response = await handler({ request, env, params });
  const text = response.headers.get("Content-Type")?.includes("json") ? await response.json() : await response.arrayBuffer();
  return { status: response.status, data: text, headers: response.headers };
};
const adminCall = (env, method, segments, body) => call(admin[method === "GET" ? "onRequestGet" : "onRequestPost"], env, {
  method, body, params: { path: segments }, headers: { Authorization: `Bearer ${ADMIN}` }
});

const bandBody = (overrides = {}) => ({
  name: "Los Grillos Eléctricos", genre: "Funk", city: "Sevilla", bio: "Funk de barrio",
  email: "grillos@example.com", spotifyUrl: "https://open.spotify.com/artist/0123456789abcdefghijkl",
  followers: 4200, labelStatus: "autogestion", consent: true, turnstileToken: "ok", ...overrides
});

const audioFile = (name = "tema.mp3", type = "audio/mpeg", size = 2048) => new File([new Uint8Array(size).fill(7)], name, { type });

// Crea una banda aprobada con una canción aprobada y devuelve sus datos.
const approvedBandWithTrack = async (env, name, genre = "Funk", overrides = {}) => {
  const signup = await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ name, genre, email: `${name.replace(/\s/g, "")}@ex.com`, ...overrides }) });
  assert.equal(signup.status, 201, JSON.stringify(signup.data));
  const { data: pending } = await adminCall(env, "GET", ["pending"]);
  const band = pending.bands.find((b) => b.name === name);
  const { data: approved } = await adminCall(env, "POST", ["bands", String(band.id)], { action: "approve" });
  const form = new FormData();
  form.set("bandKey", approved.bandKey); form.set("title", `Tema de ${name}`); form.set("genre", genre); form.set("rights", "on");
  form.set("file", audioFile());
  const upload = await call(tracks.onRequestPost, env, { method: "POST", form });
  assert.equal(upload.status, 201, JSON.stringify(upload.data));
  const { data: pending2 } = await adminCall(env, "GET", ["pending"]);
  const track = pending2.tracks.find((t) => t.band === name);
  await adminCall(env, "POST", ["tracks", String(track.id)], { action: "approve" });
  return { bandId: band.id, bandKey: approved.bandKey, trackId: track.id };
};

const voterCookie = async (env, ip) => {
  const res = await call(voterApi.onRequestPost, env, { method: "POST", body: { turnstileToken: "ok" }, ip });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.headers.get("Set-Cookie").split(";")[0];
};

// --- Pruebas --------------------------------------------------------------

test("lista de espera sigue funcionando con el esquema completo", async () => {
  const env = makeEnv();
  const res = await call(waitlist.onRequestPost, env, { method: "POST", body: { name: "Ana", email: "ana@ex.com", role: "oyente", consent: true, turnstileToken: "ok" } });
  assert.equal(res.status, 201);
});

test("criterio: detecta sellos de multinacionales sin falsos positivos", () => {
  for (const label of ["Sony Music Entertainment España", "Warner Music Spain", "EMI Records", "Universal Music S.L.", "Atlantic Records", "Polydor"]) {
    assert.ok(majorLabelOf(label), label);
  }
  for (const label of ["Eminem Fan Records", "Epic Sound Collective", "Elefant Records", "Subterfuge Records", "DistroKid", "Island Vibes Music"]) {
    assert.equal(majorLabelOf(label), null, label);
  }
});

test("criterio: entra con menos de 100.000 O sin multinacional", async () => {
  deezerArtists = {
    111: { name: "Mar de Fondo", nb_fan: 300000, albums: [{ id: 9001, release_date: "2025-03-01", label: "Sony Music Entertainment España" }] },
    222: { name: "Los Indomables", nb_fan: 300000, albums: [{ id: 9002, release_date: "2025-05-01", label: "Subterfuge Records" }] },
    333: { name: "Los Grillos Eléctricos", nb_fan: 2000000, albums: [{ id: 9003, release_date: "2024-01-01", label: "Universal Music Spain" }] }
  };
  const env = makeEnv();
  const post = (overrides) => call(bands.onRequestPost, env, { method: "POST", body: bandBody(overrides) });

  // Declara más de 100.000 y multinacional: fuera sin consultar nada.
  let res = await post({ name: "Gigantes", email: "g@ex.com", followers: 150000, labelStatus: "multinacional", labelName: "Sony" });
  assert.equal(res.status, 403);

  // Más de 100.000 pero autogestionada: entra como independiente.
  res = await post({ name: "Autogestión Total", email: "a@ex.com", followers: 250000, spotifyUrl: "" , otherUrl: "https://bandcamp.com/x" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.eligibility, "independiente");

  // Deezer (por su enlace) muestra 300.000 fans y discos con Sony: rechazo automático.
  res = await post({ name: "Mar de Fondo", email: "m@ex.com", followers: 5000, deezerUrl: "https://www.deezer.com/es/artist/111" });
  assert.equal(res.status, 403);
  assert.match(res.data.error, /Sony Music/);

  // Deezer muestra 300.000 fans con un sello indie: entra como independiente con el dato verificado.
  res = await post({ name: "Los Indomables", email: "i@ex.com", followers: 5000, labelStatus: "indie", labelName: "Subterfuge", deezerUrl: "https://www.deezer.com/artist/222" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.eligibility, "independiente");
  assert.equal(res.data.verifiedWith, "deezer");

  // Una banda grande con el mismo nombre en Deezer no la deja fuera: solo se anota para revisión.
  res = await post({});
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.eligibility, "emergente");

  // Si Deezer no responde, se decide con lo declarado.
  deezerDown = true;
  res = await post({ name: "Sin Conexión", email: "s@ex.com", followers: 800 });
  assert.equal(res.status, 201);
  deezerDown = false;

  const { data } = await adminCall(env, "GET", ["pending"]);
  const indomables = data.bands.find((b) => b.name === "Los Indomables");
  assert.equal(indomables.followers_count, 300000);
  assert.equal(indomables.followers_declared, 5000);
  assert.equal(indomables.followers_source, "deezer");
  assert.deepEqual(JSON.parse(indomables.verification).sources[0].labels, ["Subterfuge Records"]);
  const grillos = data.bands.find((b) => b.name === "Los Grillos Eléctricos");
  assert.match(JSON.parse(grillos.verification).notes.join(" "), /solo por nombre/);
  assert.match(JSON.parse(data.bands.find((b) => b.name === "Sin Conexión").verification).notes.join(" "), /Deezer no respondió/);
  deezerArtists = {};
});

test("criterio: Spotify con acceso ampliado también cuenta", async () => {
  const env = makeEnv({ SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "secret" });
  spotifyFollowersMock = 250000;
  const res = await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ followers: 1000, labelStatus: "indie", labelName: "Elefant Records" }) });
  assert.equal(res.status, 201);
  assert.equal(res.data.eligibility, "independiente");
  assert.equal(res.data.verifiedWith, "spotify");
  spotifyFollowersMock = null;
});

test("criterio: se vuelve a verificar al inscribirse si han pasado 30 días", async () => {
  const env = makeEnv();
  deezerArtists = { 444: { name: "Crecida Rápida", nb_fan: 20000, albums: [{ id: 9444, release_date: "2025-01-01", label: "Autoeditado" }] } };
  const band = await approvedBandWithTrack(env, "Crecida Rápida", "Rock", { deezerUrl: "https://www.deezer.com/artist/444" });
  // Firmó con Warner y creció: al cabo de un mes la verificación lo detecta.
  deezerArtists[444] = { name: "Crecida Rápida", nb_fan: 400000, albums: [{ id: 9445, release_date: "2026-10-01", label: "Warner Music Spain" }] };
  env.GROOVECAVE_DB.db.prepare("UPDATE bands SET verified_at = datetime('now', '-40 days') WHERE id = ?").run(band.bandId);
  const created = await adminCall(env, "POST", ["contests"], { type: "band_month", title: "Mes", opensAt: "2020-01-01", closesAt: "2099-01-01" });
  const res = await call(enter.onRequestPost, env, { method: "POST", params: { id: String(created.data.id) }, body: { bandKey: band.bandKey, trackId: band.trackId } });
  assert.equal(res.status, 403);
  assert.match(res.data.error, /Warner/);
  // Desde ese momento su clave deja de servir.
  assert.equal((await call(portal.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey } })).status, 403);
  // El admin puede volver a verificar manualmente.
  const re = await adminCall(env, "POST", ["bands", String(band.bandId)], { action: "reverify" });
  assert.equal(re.data.eligibility, "no_elegible");
  deezerArtists = {};
});

test("registro de banda: validaciones básicas", async () => {
  const env = makeEnv();
  assert.equal((await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ genre: "Trap" }) })).status, 400);
  assert.equal((await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ consent: false }) })).status, 400);
  assert.equal((await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ spotifyUrl: "https://open.spotify.com/track/xyz", otherUrl: "" }) })).status, 400);
  assert.equal((await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ spotifyUrl: "", otherUrl: "" }) })).status, 400);
  const ok = await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ spotifyUrl: "", otherUrl: "https://bandcamp.com/x" }) });
  assert.equal(ok.status, 201);
  // Las bandas pendientes no son públicas.
  assert.equal((await call(bands.onRequestGet, env, {})).data.bands.length, 0);
});

test("admin: requiere token", async () => {
  const env = makeEnv();
  assert.equal((await call(admin.onRequestGet, env, { params: { path: ["pending"] } })).status, 401);
  assert.equal((await call(admin.onRequestGet, env, { params: { path: ["pending"] }, headers: { Authorization: "Bearer malo" } })).status, 401);
  assert.equal((await call(admin.onRequestGet, makeEnv({ ADMIN_TOKEN: "" }), { params: { path: ["pending"] } })).status, 503);
});

test("flujo de banda: aprobar, subir canción, revisar y publicar con audio y Range", async () => {
  const env = makeEnv();
  const { bandKey, trackId } = await approvedBandWithTrack(env, "Nebula Cueva", "Soul");

  const list = await call(bands.onRequestGet, env, {});
  assert.equal(list.data.bands.length, 1);
  assert.equal(list.data.bands[0].contact_email, undefined, "no se expone el email");

  const profile = await call(bandSlug.onRequestGet, env, { params: { slug: "nebula-cueva" } });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.tracks.length, 1);

  const catalog = await call(tracks.onRequestGet, env, { path: "/api/tracks?q=nebula" });
  assert.equal(catalog.data.tracks.length, 1);
  const audioPath = catalog.data.tracks[0].audioUrl.replace("/api/audio/", "").split("/");

  const full = await call(audio.onRequestGet, env, { params: { path: audioPath } });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("Content-Type"), "audio/mpeg");
  const partial = await call(audio.onRequestGet, env, { params: { path: audioPath }, headers: { Range: "bytes=0-99" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("Content-Range"), "bytes 0-99/2048");

  const me = await call(portal.onRequestPost, env, { method: "POST", body: { bandKey } });
  assert.equal(me.data.tracks[0].id, trackId);
  assert.equal((await call(portal.onRequestPost, env, { method: "POST", body: { bandKey: "gc_clave_incorrecta_123456" } })).status, 401);
});

test("audio pendiente no es público pero el admin puede escucharlo", async () => {
  const env = makeEnv();
  await call(bands.onRequestPost, env, { method: "POST", body: bandBody() });
  const { data: p } = await adminCall(env, "GET", ["pending"]);
  const { data: a } = await adminCall(env, "POST", ["bands", String(p.bands[0].id)], { action: "approve" });
  const form = new FormData();
  form.set("bandKey", a.bandKey); form.set("title", "Demo"); form.set("rights", "on"); form.set("file", audioFile("a.wav", "audio/wav"));
  assert.equal((await call(tracks.onRequestPost, env, { method: "POST", form })).status, 201);
  const { data: p2 } = await adminCall(env, "GET", ["pending"]);
  const segments = p2.tracks[0].audioUrl.replace("/api/audio/", "").split("/");
  assert.equal((await call(audio.onRequestGet, env, { params: { path: segments } })).status, 404);
  assert.equal((await call(audio.onRequestGet, env, { params: { path: segments }, headers: { Authorization: `Bearer ${ADMIN}` } })).status, 200);
});

test("subida: rechaza formatos no admitidos y sin derechos", async () => {
  const env = makeEnv();
  await call(bands.onRequestPost, env, { method: "POST", body: bandBody() });
  const { data: p } = await adminCall(env, "GET", ["pending"]);
  const { data: a } = await adminCall(env, "POST", ["bands", String(p.bands[0].id)], { action: "approve" });
  const bad = new FormData();
  bad.set("bandKey", a.bandKey); bad.set("title", "x"); bad.set("rights", "on"); bad.set("file", audioFile("x.exe", "application/octet-stream"));
  assert.equal((await call(tracks.onRequestPost, env, { method: "POST", form: bad })).status, 400);
  const noRights = new FormData();
  noRights.set("bandKey", a.bandKey); noRights.set("title", "x"); noRights.set("file", audioFile());
  assert.equal((await call(tracks.onRequestPost, env, { method: "POST", form: noRights })).status, 400);
  assert.equal(env.GROOVECAVE_AUDIO.objects.size, 0);
});

test("Banda del Mes: inscripción, votos 1-5, abstención, cierre y ganadoras", async () => {
  const env = makeEnv();
  const funk = await approvedBandWithTrack(env, "Cables Rojos", "Funk");
  const funk2 = await approvedBandWithTrack(env, "Prisma Sur", "Funk");
  const soul = await approvedBandWithTrack(env, "Siroco Azul", "Soul");

  const created = await adminCall(env, "POST", ["contests"], { type: "band_month", title: "Banda del Mes · Diciembre", opensAt: "2020-01-01 00:00", closesAt: "2099-01-01 00:00" });
  assert.equal(created.status, 201);
  const contestId = String(created.data.id);

  for (const band of [funk, funk2, soul]) {
    const res = await call(enter.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: band.bandKey, trackId: band.trackId } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
  }
  const again = await call(enter.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: funk.bandKey, trackId: funk.trackId } });
  assert.equal(again.status, 409);
  const stolen = await call(enter.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: funk.bandKey, trackId: soul.trackId } });
  assert.equal(stolen.status, 400, "no se puede inscribir una canción ajena");

  const { data: detail } = await call(contest.onRequestGet, env, { params: { id: contestId } });
  assert.equal(detail.entries.length, 3);
  const entryOf = (title) => detail.entries.find((e) => e.title === title).id;

  // Sin sesión de votante no se puede votar.
  assert.equal((await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { entryId: entryOf("Tema de Cables Rojos"), score: 5 } })).status, 401);

  const plan = [[5, 3, 4], [4, 4, 5], [5, 2, 4], [4, 3, 3]]; // [Cables, Prisma, Siroco] por votante
  for (let i = 0; i < plan.length; i++) {
    const cookie = await voterCookie(env, `20.0.0.${i}`);
    const titles = ["Tema de Cables Rojos", "Tema de Prisma Sur", "Tema de Siroco Azul"];
    for (let j = 0; j < 3; j++) {
      const res = await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: cookie }, body: { entryId: entryOf(titles[j]), score: plan[i][j] } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
    }
    if (i === 3) {
      // Cambiar el voto y luego abstenerse en una entrada.
      await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: cookie }, body: { entryId: entryOf(titles[0]), score: 1 } });
      const abstain = await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: cookie }, body: { entryId: entryOf(titles[0]), score: 0 } });
      assert.equal(abstain.data.votes, 3);
      const mine = await call(contest.onRequestGet, env, { params: { id: contestId }, headers: { Cookie: cookie } });
      assert.equal(mine.data.myVotes[entryOf(titles[0])], undefined);
      assert.equal(mine.data.myVotes[entryOf(titles[1])], 3);
    }
  }
  assert.equal((await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: await voterCookie(env, "30.0.0.1") }, body: { entryId: entryOf("Tema de Siroco Azul"), score: 9 } })).status, 400);

  // Cookie falsificada no sirve.
  assert.equal((await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: `gc_voter=${"a".repeat(32)}.${"b".repeat(64)}` }, body: { entryId: entryOf("Tema de Siroco Azul"), score: 5 } })).status, 401);

  const closed = await adminCall(env, "POST", ["contests", contestId, "close"]);
  assert.equal(closed.status, 200);
  // Cables Rojos: 5,4,5 → 4.67 (3 votos) ; Prisma Sur: 3,4,2,3 → 3 ; Siroco Azul: 4,5,4,3 → 4
  assert.equal(closed.data.byGenre.Funk.title, "Tema de Cables Rojos");
  assert.equal(closed.data.byGenre.Soul.title, "Tema de Siroco Azul");
  assert.equal(closed.data.overall.title, "Tema de Cables Rojos");

  const after = await call(contest.onRequestGet, env, { params: { id: contestId } });
  assert.equal(after.data.contest.phase, "closed");
  assert.equal(after.data.winners.overall, entryOf("Tema de Cables Rojos"));
  const lateVote = await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: await voterCookie(env, "40.0.0.1") }, body: { entryId: entryOf("Tema de Prisma Sur"), score: 5 } });
  assert.equal(lateVote.status, 409);
});

test("votantes: máximo 3 sesiones nuevas por IP al día", async () => {
  const env = makeEnv();
  for (let i = 0; i < 3; i++) await voterCookie(env, "50.0.0.1");
  const res = await call(voterApi.onRequestPost, env, { method: "POST", body: { turnstileToken: "ok" }, ip: "50.0.0.1" });
  assert.equal(res.status, 429);
});

test("concurso IA: envío, revisión, votación, ganadora y banda en directo", async () => {
  const env = makeEnv();
  const created = await adminCall(env, "POST", ["contests"], { type: "ai_song", title: "IA Funk · Diciembre", genre: "Funk", opensAt: "2020-01-01", closesAt: "2099-01-01" });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await adminCall(env, "POST", ["contests"], { type: "ai_song", title: "Sin género", opensAt: "2020-01-01", closesAt: "2099-01-01" })).status, 400);
  const contestId = String(created.data.id);

  const submit = async (title, mail) => {
    const form = new FormData();
    Object.entries({ title, creatorName: "Creador", email: mail, aiTool: "Suno", notes: "", rights: "on", consent: "on", "cf-turnstile-response": "ok" })
      .forEach(([k, v]) => form.set(k, v));
    form.set("file", audioFile("ia.mp3"));
    return call(aiSubmit.onRequestPost, env, { method: "POST", params: { id: contestId }, form });
  };
  assert.equal((await submit("Robot Groove", "a@ex.com")).status, 201);
  assert.equal((await submit("Robot Groove 2", "a@ex.com")).status, 409, "una canción por persona");
  assert.equal((await submit("Silicon Soulfunk", "b@ex.com")).status, 201);

  // Pendientes no aparecen como entradas.
  assert.equal((await call(contest.onRequestGet, env, { params: { id: contestId } })).data.entries.length, 0);
  const { data: p } = await adminCall(env, "GET", ["pending"]);
  assert.equal(p.aiSongs.length, 2);
  for (const song of p.aiSongs) await adminCall(env, "POST", ["ai-songs", String(song.id)], { action: "approve" });

  const { data: detail } = await call(contest.onRequestGet, env, { params: { id: contestId } });
  assert.equal(detail.entries.length, 2);
  assert.equal(detail.entries[0].genre, "Funk");
  assert.ok(detail.entries[0].audioUrl);
  const robot = detail.entries.find((e) => e.title === "Robot Groove").id;
  const silicon = detail.entries.find((e) => e.title === "Silicon Soulfunk").id;
  for (let i = 0; i < 3; i++) {
    const cookie = await voterCookie(env, `60.0.0.${i}`);
    await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: cookie }, body: { entryId: robot, score: 5 } });
    await call(vote.onRequestPost, env, { method: "POST", params: { id: contestId }, headers: { Cookie: cookie }, body: { entryId: silicon, score: 2 } });
  }

  // Antes de cerrar nadie puede ofrecerse para tocarla.
  const band = await approvedBandWithTrack(env, "La Cueva Brass", "Afrobeat");
  assert.equal((await call(perform.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: band.bandKey } })).status, 409);

  const closed = await adminCall(env, "POST", ["contests", contestId, "close"]);
  assert.equal(closed.data.overall.title, "Robot Groove");

  const apply = await call(perform.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: band.bandKey, message: "¡La tocamos con vientos!" } });
  assert.equal(apply.status, 201);
  assert.equal((await call(perform.onRequestPost, env, { method: "POST", params: { id: contestId }, body: { bandKey: band.bandKey } })).status, 409);
  const { data: p2 } = await adminCall(env, "GET", ["pending"]);
  assert.equal(p2.applications.length, 1);

  const assign = await adminCall(env, "POST", ["contests", contestId, "performance"], { bandId: p2.applications[0].band_id, eventDate: "2026-12-20 21:00", venue: "Sala Even, Sevilla" });
  assert.equal(assign.status, 200, JSON.stringify(assign.data));
  const final = await call(contest.onRequestGet, env, { params: { id: contestId } });
  assert.equal(final.data.performance.band, "La Cueva Brass");
  assert.equal(final.data.performance.venue, "Sala Even, Sevilla");
  assert.equal((await adminCall(env, "GET", ["pending"])).data.applications.length, 0);

  const list = await call(contests.onRequestGet, env, { path: "/api/contests?type=ai_song" });
  assert.equal(list.data.contests.length, 1);
  assert.equal(list.data.contests[0].phase, "closed");
});

test("ganadora necesita un mínimo de votos", async () => {
  const env = makeEnv();
  const a = await approvedBandWithTrack(env, "Banda A", "Jazz");
  const created = await adminCall(env, "POST", ["contests"], { type: "band_month", title: "Mes", opensAt: "2020-01-01", closesAt: "2099-01-01" });
  const id = String(created.data.id);
  await call(enter.onRequestPost, env, { method: "POST", params: { id }, body: { bandKey: a.bandKey, trackId: a.trackId } });
  const { data } = await call(contest.onRequestGet, env, { params: { id } });
  await call(vote.onRequestPost, env, { method: "POST", params: { id }, headers: { Cookie: await voterCookie(env, "70.0.0.1") }, body: { entryId: data.entries[0].id, score: 5 } });
  const closed = await adminCall(env, "POST", ["contests", id, "close"]);
  assert.equal(closed.data.overall, null);
});

test("admin: corregir seguidores recalcula el criterio y revoca la clave si no cumple", async () => {
  const env = makeEnv();
  // Una banda con multinacional pero menos de 100.000 seguidores sí entra…
  const band = await approvedBandWithTrack(env, "Crecida", "Rock", { labelStatus: "multinacional", labelName: "Sony Music" });
  // …pero si el admin comprueba que tiene 120.000, deja de cumplir.
  const res = await adminCall(env, "POST", ["bands", String(band.bandId)], { action: "approve", followers: 120000 });
  assert.equal(res.data.status, "rejected");
  assert.equal((await call(portal.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey } })).status, 401);
  assert.equal((await call(tracks.onRequestGet, env, {})).data.tracks.length, 0, "sus canciones dejan de ser públicas");

  // Una autogestionada con 120.000 sigue dentro.
  const indie = await approvedBandWithTrack(env, "Muy Escuchada", "Rock");
  const ok = await adminCall(env, "POST", ["bands", String(indie.bandId)], { action: "new-key", followers: 120000 });
  assert.equal(ok.data.status, "approved");
});

test("acepta el binding R2 con el nombre AUDIO_BUCKET", async () => {
  const env = makeEnv();
  env.AUDIO_BUCKET = env.GROOVECAVE_AUDIO;
  delete env.GROOVECAVE_AUDIO;
  await approvedBandWithTrack(env, "Banda Bucket", "Folk");
  assert.equal(env.AUDIO_BUCKET.objects.size, 1);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);

test("perfil de banda: editar, foto, página pública e historial", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Luna Verde", "Folk");

  const edit = await call(portalProfile.onRequestPost, env, { method: "POST", body: {
    bandKey: band.bandKey, city: "Granada", bio: "Folk <b>de</b> montaña", instagramUrl: "https://www.instagram.com/lunaverde",
    youtubeUrl: "https://youtu.be/abc", bandcampUrl: "https://lunaverde.bandcamp.com", websiteUrl: "https://lunaverde.es"
  } });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal(edit.data.profileUrl, "/bandas/luna-verde");
  const badLink = await call(portalProfile.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, instagramUrl: "https://evil.example/x" } });
  assert.equal(badLink.status, 400);

  // Foto: se rechaza un archivo que no es imagen aunque diga serlo.
  const fake = new FormData();
  fake.set("bandKey", band.bandKey); fake.set("file", new File([new Uint8Array([1, 2, 3, 4])], "x.png", { type: "image/png" }));
  assert.equal((await call(portalPhoto.onRequestPost, env, { method: "POST", form: fake })).status, 400);
  const photo = new FormData();
  photo.set("bandKey", band.bandKey); photo.set("file", new File([PNG], "foto.png", { type: "image/png" }));
  const uploaded = await call(portalPhoto.onRequestPost, env, { method: "POST", form: photo });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const segments = uploaded.data.photoUrl.replace("/api/images/", "").split("/");
  const image = await call(images.onRequestGet, env, { params: { path: segments } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");

  // Una segunda foto sustituye y borra la anterior.
  const photo2 = new FormData();
  photo2.set("bandKey", band.bandKey); photo2.set("file", new File([PNG], "foto2.png", { type: "image/png" }));
  await call(portalPhoto.onRequestPost, env, { method: "POST", form: photo2 });
  assert.equal((await call(images.onRequestGet, env, { params: { path: segments } })).status, 404);

  // Gana la Banda del Mes para que aparezca en su historial.
  const created = await adminCall(env, "POST", ["contests"], { type: "band_month", title: "Banda del Mes · Enero", opensAt: "2020-01-01", closesAt: "2099-01-01" });
  const id = String(created.data.id);
  await call(enter.onRequestPost, env, { method: "POST", params: { id }, body: { bandKey: band.bandKey, trackId: band.trackId } });
  const { data } = await call(contest.onRequestGet, env, { params: { id } });
  for (let i = 0; i < 3; i++) {
    await call(vote.onRequestPost, env, { method: "POST", params: { id }, headers: { Cookie: await voterCookie(env, `80.0.0.${i}`) }, body: { entryId: data.entries[0].id, score: 5 } });
  }
  await adminCall(env, "POST", ["contests", id, "close"]);

  const api = await call(bandSlug.onRequestGet, env, { params: { slug: "luna-verde" } });
  assert.equal(api.data.band.city, "Granada");
  assert.equal(api.data.band.contact_email, undefined);
  assert.equal(api.data.band.photo_key, undefined);
  assert.ok(api.data.band.photoUrl);
  assert.equal(api.data.history.contests[0].result, "ganadora");

  const html = await call(profilePage.onRequestGet, env, { params: { slug: "luna-verde" } });
  assert.equal(html.status, 200);
  const text = new TextDecoder().decode(html.data);
  assert.match(text, /<h1>Luna Verde<\/h1>/);
  assert.match(text, /Folk &lt;b&gt;de&lt;\/b&gt; montaña/, "la bio se escapa");
  assert.match(text, /og:image" content="https:\/\/groovecave\.test\/api\/images\//);
  assert.match(text, /Banda del Mes · Enero/);
  assert.match(text, /data-src="\/api\/audio\/tracks\//);

  const missing = await call(profilePage.onRequestGet, env, { params: { slug: "no-existe" } });
  assert.equal(missing.status, 404);

  // Si la banda deja de estar aprobada, su perfil y su foto dejan de ser públicos.
  await adminCall(env, "POST", ["bands", String(band.bandId)], { action: "reject" });
  assert.equal((await call(profilePage.onRequestGet, env, { params: { slug: "luna-verde" } })).status, 404);
  assert.equal((await call(images.onRequestGet, env, { params: { path: api.data.band.photoUrl.replace("/api/images/", "").split("/") } })).status, 404);
});

// --- Cuentas de oyente, estadísticas y tienda ----------------------------

const meCall = (env, method, segments, body, cookie, ip) => call(me[method === "GET" ? "onRequestGet" : "onRequestPost"], env, {
  method, body, params: { path: segments }, headers: cookie ? { Cookie: cookie } : {}, ip
});
const cookieOf = (res) => (res.headers.get("Set-Cookie") || "").split(";")[0];

test("cuentas: registro, login, sesión, cierre y borrado", async () => {
  const env = makeEnv();
  const reg = await meCall(env, "POST", ["register"], { email: "Ana@Ex.com", password: "secreta123", displayName: "Ana", consent: true, turnstileToken: "ok" });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const cookie = cookieOf(reg);
  assert.match(cookie, /^gc_session=[a-f0-9]{64}$/);
  assert.match(reg.headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Lax/);
  const row = env.GROOVECAVE_DB.db.prepare("SELECT password_hash FROM listeners").get();
  assert.notEqual(row.password_hash, "secreta123");

  assert.equal((await meCall(env, "POST", ["register"], { email: "ana@ex.com", password: "otra12345", displayName: "Ana 2", consent: true, turnstileToken: "ok" })).status, 409);
  assert.equal((await meCall(env, "POST", ["register"], { email: "b@ex.com", password: "corta", displayName: "B", consent: true, turnstileToken: "ok" })).status, 400);

  const who = await meCall(env, "GET", [], undefined, cookie);
  assert.equal(who.data.listener.displayName, "Ana");
  assert.equal((await meCall(env, "GET", [])).data.listener, null);

  assert.equal((await meCall(env, "POST", ["login"], { email: "ana@ex.com", password: "mala-clave" })).status, 401);
  assert.equal((await meCall(env, "POST", ["login"], { email: "nadie@ex.com", password: "mala-clave" })).status, 401);
  const login = await meCall(env, "POST", ["login"], { email: "ANA@ex.com", password: "secreta123" });
  assert.equal(login.status, 200);
  const cookie2 = cookieOf(login);

  await meCall(env, "POST", ["logout"], {}, cookie2);
  assert.equal((await meCall(env, "GET", [], undefined, cookie2)).data.listener, null, "la sesión cerrada ya no vale");
  assert.equal((await meCall(env, "GET", [], undefined, cookie)).data.listener.displayName, "Ana", "la otra sesión sigue");

  assert.equal((await meCall(env, "POST", ["delete"], { password: "mala" }, cookie)).status, 401);
  assert.equal((await meCall(env, "POST", ["delete"], { password: "secreta123" }, cookie)).status, 200);
  assert.equal(env.GROOVECAVE_DB.db.prepare("SELECT COUNT(*) AS n FROM listeners").get().n, 0);
  assert.equal(env.GROOVECAVE_DB.db.prepare("SELECT COUNT(*) AS n FROM listener_sessions").get().n, 0);
});

test("cuentas: favoritos, seguir bandas, listas y biblioteca", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Faro Norte", "Indie Rock");
  const cookie = cookieOf(await meCall(env, "POST", ["register"], { email: "o@ex.com", password: "secreta123", displayName: "Oyente", consent: true, turnstileToken: "ok" }));

  assert.equal((await meCall(env, "POST", ["favorite"], { trackId: band.trackId, on: true })).status, 401, "sin sesión no se guarda");
  assert.equal((await meCall(env, "POST", ["favorite"], { trackId: band.trackId, on: true }, cookie)).status, 200);
  assert.equal((await meCall(env, "POST", ["favorite"], { trackId: 999, on: true }, cookie)).status, 404);
  const follow = await meCall(env, "POST", ["follow"], { bandId: band.bandId, on: true }, cookie);
  assert.equal(follow.data.followers, 1);

  const created = await meCall(env, "POST", ["playlists"], { title: "Para correr", trackId: band.trackId }, cookie);
  assert.equal(created.status, 201);
  const pid = String(created.data.id);
  await meCall(env, "POST", ["playlists", pid], { action: "rename", title: "Para entrenar" }, cookie);

  const summary = await meCall(env, "GET", [], undefined, cookie);
  assert.deepEqual(summary.data.favorites, [band.trackId]);
  assert.deepEqual(summary.data.follows, [band.bandId]);
  assert.deepEqual(summary.data.playlists[0].tracks, [band.trackId]);
  assert.equal(summary.data.playlists[0].title, "Para entrenar");

  const library = await meCall(env, "GET", ["library"], undefined, cookie);
  assert.equal(library.data.favorites[0].band, "Faro Norte");
  assert.match(library.data.favorites[0].audioUrl, /^\/api\/audio\//);
  assert.equal(library.data.follows[0].slug, "faro-norte");
  assert.equal(library.data.playlists[0].tracks.length, 1);

  // Otra cuenta no puede tocar la lista ajena.
  const other = cookieOf(await meCall(env, "POST", ["register"], { email: "x@ex.com", password: "secreta123", displayName: "X", consent: true, turnstileToken: "ok" }));
  assert.equal((await meCall(env, "POST", ["playlists", pid], { action: "delete" }, other)).status, 404);

  await meCall(env, "POST", ["playlists", pid], { action: "remove", trackId: band.trackId }, cookie);
  await meCall(env, "POST", ["playlists", pid], { action: "delete" }, cookie);
  assert.equal((await meCall(env, "GET", [], undefined, cookie)).data.playlists.length, 0);
});

test("cuentas: votar con cuenta sin Turnstile y un solo voto por cuenta", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Voto Firme", "Soul");
  const created = await adminCall(env, "POST", ["contests"], { type: "band_month", title: "Mes", opensAt: "2020-01-01", closesAt: "2099-01-01" });
  const id = String(created.data.id);
  await call(enter.onRequestPost, env, { method: "POST", params: { id }, body: { bandKey: band.bandKey, trackId: band.trackId } });
  const { data } = await call(contest.onRequestGet, env, { params: { id } });
  const cookie = cookieOf(await meCall(env, "POST", ["register"], { email: "v@ex.com", password: "secreta123", displayName: "V", consent: true, turnstileToken: "ok" }));
  const entryId = data.entries[0].id;
  // Desde dos IP distintas, la misma cuenta sigue siendo un solo votante.
  const v1 = await call(vote.onRequestPost, env, { method: "POST", params: { id }, headers: { Cookie: cookie }, body: { entryId, score: 5 }, ip: "1.1.1.1" });
  assert.equal(v1.status, 200, JSON.stringify(v1.data));
  const v2 = await call(vote.onRequestPost, env, { method: "POST", params: { id }, headers: { Cookie: cookie }, body: { entryId, score: 3 }, ip: "2.2.2.2" });
  assert.equal(v2.data.votes, 1);
  assert.equal(v2.data.average, 3);
  assert.equal((await call(voterApi.onRequestGet, env, { headers: { Cookie: cookie } })).data.active, true);
});

test("estadísticas: escuchas y visitas deduplicadas por persona y día", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Ruido Blanco", "Rock");
  const listen = (ip, ua = "Firefox") => call(statsPlay.onRequestPost, env, { method: "POST", body: { trackId: band.trackId }, ip, headers: { "User-Agent": ua } });
  assert.equal((await listen("5.5.5.1")).data.counted, true);
  assert.equal((await listen("5.5.5.1")).data.counted, false, "misma persona, mismo día");
  assert.equal((await listen("5.5.5.2")).data.counted, true);
  assert.equal((await call(statsPlay.onRequestPost, env, { method: "POST", body: { trackId: 999 } })).status, 404);

  await call(profilePage.onRequestGet, env, { params: { slug: "ruido-blanco" }, ip: "6.6.6.1", headers: { "User-Agent": "Safari" } });
  await call(profilePage.onRequestGet, env, { params: { slug: "ruido-blanco" }, ip: "6.6.6.1", headers: { "User-Agent": "Safari" } });
  await call(profilePage.onRequestGet, env, { params: { slug: "ruido-blanco" }, ip: "6.6.6.2", headers: { "User-Agent": "WhatsApp/2.0" } });

  const cookie = cookieOf(await meCall(env, "POST", ["register"], { email: "f@ex.com", password: "secreta123", displayName: "F", consent: true, turnstileToken: "ok" }));
  await meCall(env, "POST", ["favorite"], { trackId: band.trackId, on: true }, cookie);
  await meCall(env, "POST", ["follow"], { bandId: band.bandId, on: true }, cookie);

  const stats = await call(portalStats.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey } });
  assert.equal(stats.status, 200, JSON.stringify(stats.data));
  assert.equal(stats.data.totals.plays30d, 2);
  assert.equal(stats.data.totals.views30d, 1, "la visita repetida y el bot de WhatsApp no cuentan");
  assert.equal(stats.data.totals.followers, 1);
  assert.equal(stats.data.series.length, 30);
  assert.equal(stats.data.series.at(-1).plays, 2);
  assert.equal(stats.data.tracks[0].plays_total, 2);
  assert.equal(stats.data.tracks[0].favorites, 1);
});

test("tienda: productos, compra con Stripe, webhook firmado, envío y pago a la banda", async () => {
  const env = makeEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test", COMMISSION_PERCENT: "10" });
  const band = await approvedBandWithTrack(env, "Merch Total", "Funk");
  const shopCall = (body) => call(portalShop.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, ...body } });

  assert.equal((await shopCall({ action: "create", title: "Camiseta", price: "0,50" })).status, 400, "precio mínimo 1 €");
  const created = await shopCall({ action: "create", title: "Camiseta Groove", description: "Algodón orgánico", price: "20,00", stock: "2" });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const productId = created.data.id;

  const img = new FormData();
  img.set("bandKey", band.bandKey); img.set("productId", String(productId)); img.set("file", new File([PNG], "c.png", { type: "image/png" }));
  const uploaded = await call(productImage.onRequestPost, env, { method: "POST", form: img });
  assert.equal(uploaded.status, 201);
  assert.equal((await call(images.onRequestGet, env, { params: { path: uploaded.data.imageUrl.replace("/api/images/", "").split("/") } })).status, 200);

  const listing = await call(shop.onRequestGet, env, { path: "/api/shop?band=merch-total" });
  assert.equal(listing.data.products.length, 1);
  assert.equal(listing.data.products[0].price_cents, 2000);
  assert.equal(listing.data.checkout, true);

  assert.equal((await call(checkout.onRequestPost, env, { method: "POST", body: { productId, quantity: 3 } })).status, 409, "no hay stock para 3");
  const buy = await call(checkout.onRequestPost, env, { method: "POST", body: { productId, quantity: 2 } });
  assert.equal(buy.status, 200, JSON.stringify(buy.data));
  assert.match(buy.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const sent = stripeCalls.at(-1);
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "2000");
  assert.equal(sent["line_items[0][quantity]"], "2");
  assert.equal(sent["shipping_address_collection[allowed_countries][0]"], "ES");
  const sessionId = `cs_test_${stripeCalls.length}`;

  const event = JSON.stringify({ type: "checkout.session.completed", data: { object: {
    id: sessionId, payment_status: "paid", customer_details: { email: "comprador@ex.com", name: "Luis", phone: "+34600000000" },
    collected_information: { shipping_details: { name: "Luis Pérez", address: { line1: "Calle Feria 1", city: "Sevilla", postal_code: "41003", country: "ES" } } }
  } } });
  const t = Math.floor(Date.now() / 1000);
  const goodSig = `t=${t},v1=${await hmac("whsec_test", `${t}.${event}`)}`;
  const send = (sig, body = event) => webhook.onRequestPost({ env, params: {}, request: new Request("https://groovecave.test/api/shop/webhook", { method: "POST", body, headers: { "Stripe-Signature": sig } }) });
  assert.equal((await send(`t=${t},v1=${"0".repeat(64)}`)).status, 400, "firma falsa");
  assert.equal((await send(`t=${t - 3600},v1=${await hmac("whsec_test", `${t - 3600}.${event}`)}`)).status, 400, "firma caducada");
  assert.equal((await send(goodSig)).status, 200);
  assert.equal((await send(goodSig)).status, 200, "Stripe puede reenviar: no duplica");

  const order = env.GROOVECAVE_DB.db.prepare("SELECT * FROM orders").get();
  assert.equal(order.status, "paid");
  assert.equal(order.amount_cents, 4000);
  assert.equal(order.commission_cents, 400);
  assert.equal(env.GROOVECAVE_DB.db.prepare("SELECT stock FROM products").get().stock, 0);
  assert.equal((await call(shop.onRequestGet, env, {})).data.products[0].soldOut, true);

  const bandView = await shopCall({ action: "list" });
  assert.equal(bandView.data.orders[0].shipping_address.city, "Sevilla");
  assert.equal(bandView.data.orders[0].buyer_name, "Luis Pérez");
  assert.equal((await shopCall({ action: "ship", orderId: order.id, tracking: "CORREOS123" })).status, 200);

  const adminShop = await adminCall(env, "GET", ["shop"]);
  assert.equal(adminShop.data.owed[0].owed_cents, 3600);
  await adminCall(env, "POST", ["orders", String(order.id)], { action: "payout" });
  assert.equal((await adminCall(env, "GET", ["shop"])).data.owed.length, 0);

  const stats = await call(portalStats.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey } });
  assert.equal(stats.data.sales.earningsCents, 3600);

  // El admin puede retirar un producto y la banda no puede volver a ponerlo a la venta.
  await adminCall(env, "POST", ["products", String(productId)], { action: "block" });
  assert.equal((await shopCall({ action: "status", productId, status: "active" })).status, 403);
  assert.equal((await call(shop.onRequestGet, env, {})).data.products.length, 0);
});

test("tienda: sin Stripe usa el enlace externo de la banda", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Enlace Fuera", "Folk");
  const shopCall = (body) => call(portalShop.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, ...body } });
  const withLink = await shopCall({ action: "create", title: "Vinilo", price: "25", externalUrl: "https://enlacefuera.bandcamp.com/merch" });
  const without = await shopCall({ action: "create", title: "Chapas", price: "3" });
  const a = await call(checkout.onRequestPost, env, { method: "POST", body: { productId: withLink.data.id } });
  assert.equal(a.data.external, true);
  assert.equal(a.data.url, "https://enlacefuera.bandcamp.com/merch");
  assert.equal((await call(checkout.onRequestPost, env, { method: "POST", body: { productId: without.data.id } })).status, 503);
  // Otra banda no puede editar productos ajenos.
  const other = await approvedBandWithTrack(env, "Otra Banda", "Folk");
  assert.equal((await call(portalShop.onRequestPost, env, { method: "POST", body: { bandKey: other.bandKey, action: "update", productId: without.data.id, title: "Hack", price: "1" } })).status, 404);
});

// --- Lanzamiento: emails, recuperar contraseña, gestión de bandas, SEO y legal ---

const MAIL = { RESEND_API_KEY: "re_test", MAIL_FROM: "GrooveCave <hola@groovecave.test>" };

test("emails: la clave de banda se envía al aprobar y la banda recibe aviso de pedido", async () => {
  sentEmails.length = 0;
  const env = makeEnv({ ...MAIL, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test" });
  await call(bands.onRequestPost, env, { method: "POST", body: bandBody({ name: "Correo Rápido", email: "banda@ex.com" }) });
  const { data } = await adminCall(env, "GET", ["pending"]);
  const approved = await adminCall(env, "POST", ["bands", String(data.bands[0].id)], { action: "approve" });
  assert.equal(approved.data.emailed, true);
  const welcome = sentEmails.at(-1);
  assert.deepEqual(welcome.to, ["banda@ex.com"]);
  assert.ok(welcome.html.includes(approved.data.bandKey));
  assert.match(welcome.html, /\/bandas\/correo-rapido/);

  const product = await call(portalShop.onRequestPost, env, { method: "POST", body: { bandKey: approved.data.bandKey, action: "create", title: "Chapa <b>", price: "3" } });
  await call(checkout.onRequestPost, env, { method: "POST", body: { productId: product.data.id } });
  const event = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: `cs_test_${stripeCalls.length}`, payment_status: "paid", customer_details: { email: "c@ex.com" } } } });
  const t = Math.floor(Date.now() / 1000);
  await webhook.onRequestPost({ env, params: {}, request: new Request("https://groovecave.test/api/shop/webhook", { method: "POST", body: event, headers: { "Stripe-Signature": `t=${t},v1=${await hmac("whsec_test", `${t}.${event}`)}` } }) });
  const notice = sentEmails.at(-1);
  assert.deepEqual(notice.to, ["banda@ex.com"]);
  assert.match(notice.subject, /Nuevo pedido/);
  assert.ok(notice.html.includes("Chapa &lt;b&gt;"), "el nombre del producto se escapa");

  // Sin Resend, nada se rompe y el panel indica que hay que enviarla a mano.
  const noMail = makeEnv();
  await call(bands.onRequestPost, noMail, { method: "POST", body: bandBody() });
  const { data: p2 } = await adminCall(noMail, "GET", ["pending"]);
  assert.equal((await adminCall(noMail, "POST", ["bands", String(p2.bands[0].id)], { action: "approve" })).data.emailed, false);
});

test("cuentas: recuperar contraseña por email (un solo uso, 1 hora, cierra sesiones)", async () => {
  sentEmails.length = 0;
  const env = makeEnv(MAIL);
  const oldCookie = cookieOf(await meCall(env, "POST", ["register"], { email: "r@ex.com", password: "antigua123", displayName: "Rosa", consent: true, turnstileToken: "ok" }));

  // No revela si el email existe.
  const unknown = await meCall(env, "POST", ["forgot"], { email: "nadie@ex.com" }, undefined, "9.1.1.1");
  assert.equal(unknown.status, 200);
  assert.equal(sentEmails.length, 0);
  const forgot = await meCall(env, "POST", ["forgot"], { email: "R@ex.com" }, undefined, "9.1.1.2");
  assert.equal(forgot.data.emailEnabled, true);
  const token = sentEmails[0].text.match(/reset=([a-f0-9]{64})/)[1];

  assert.equal((await meCall(env, "POST", ["reset"], { token: "f".repeat(64), password: "nueva12345" })).status, 400);
  const reset = await meCall(env, "POST", ["reset"], { token, password: "nueva12345" });
  assert.equal(reset.status, 200);
  assert.ok(cookieOf(reset).startsWith("gc_session="));
  assert.equal((await meCall(env, "POST", ["reset"], { token, password: "otra123456" })).status, 400, "el enlace solo vale una vez");
  assert.equal((await meCall(env, "GET", [], undefined, oldCookie)).data.listener, null, "se cierran las sesiones anteriores");
  assert.equal((await meCall(env, "POST", ["login"], { email: "r@ex.com", password: "antigua123" })).status, 401);
  assert.equal((await meCall(env, "POST", ["login"], { email: "r@ex.com", password: "nueva12345" })).status, 200);

  // Enlace caducado.
  const forgot2 = await meCall(env, "POST", ["forgot"], { email: "r@ex.com" }, undefined, "9.1.1.3");
  const token2 = sentEmails.at(-1).text.match(/reset=([a-f0-9]{64})/)[1];
  env.GROOVECAVE_DB.db.prepare("UPDATE password_resets SET expires_at = datetime('now', '-1 minute')").run();
  assert.equal((await meCall(env, "POST", ["reset"], { token: token2, password: "nueva99999" })).status, 400);
  assert.equal(forgot2.status, 200);

  // Sin email configurado, el admin puede generar el enlace.
  const noMail = makeEnv();
  await meCall(noMail, "POST", ["register"], { email: "s@ex.com", password: "antigua123", displayName: "S", consent: true, turnstileToken: "ok" });
  assert.equal((await meCall(noMail, "POST", ["forgot"], { email: "s@ex.com" })).data.emailEnabled, false);
  const link = await adminCall(noMail, "POST", ["listeners", "reset-link"], { email: "s@ex.com" });
  const adminToken = link.data.link.match(/reset=([a-f0-9]{64})/)[1];
  assert.equal((await meCall(noMail, "POST", ["reset"], { token: adminToken, password: "nueva12345" })).status, 200);
  assert.equal((await adminCall(noMail, "POST", ["listeners", "reset-link"], { email: "x@ex.com" })).status, 404);
});

test("admin: listar, buscar, editar, suspender y reactivar bandas", async () => {
  const env = makeEnv();
  const a = await approvedBandWithTrack(env, "Alfa Centauro", "Jazz");
  await approvedBandWithTrack(env, "Beta Ruido", "Rock");
  const all = await adminCall(env, "GET", ["bands"]);
  assert.equal(all.data.bands.length, 2);
  assert.equal(all.data.overview.bands_approved, 2);
  assert.equal(all.data.overview.tracks, 2);

  const search = await call(admin.onRequestGet, env, { path: "/api/admin/bands?q=alfa&status=approved", params: { path: ["bands"] }, headers: { Authorization: `Bearer ${ADMIN}` } });
  assert.equal(search.data.bands.length, 1);
  assert.equal(search.data.bands[0].tracks, 1);

  const edit = await adminCall(env, "POST", ["bands", String(a.bandId)], { action: "edit", name: "Alfa Centauri", genre: "Acid Jazz", city: "Bilbao", spotifyUrl: "", deezerUrl: "" });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  const profile = await call(bandSlug.onRequestGet, env, { params: { slug: "alfa-centauro" } });
  assert.equal(profile.data.band.name, "Alfa Centauri", "el enlace del perfil no cambia al renombrar");
  assert.equal(profile.data.band.genre, "Acid Jazz");
  assert.equal((await adminCall(env, "POST", ["bands", String(a.bandId)], { action: "edit", name: "X", genre: "Trap" })).status, 400);

  await adminCall(env, "POST", ["bands", String(a.bandId)], { action: "reject" });
  assert.equal((await call(bandSlug.onRequestGet, env, { params: { slug: "alfa-centauro" } })).status, 404);
  const back = await adminCall(env, "POST", ["bands", String(a.bandId)], { action: "approve" });
  assert.equal(back.data.status, "approved");
  assert.equal((await call(portal.onRequestPost, env, { method: "POST", body: { bandKey: a.bandKey } })).status, 401, "la clave antigua ya no sirve");
  assert.equal((await call(portal.onRequestPost, env, { method: "POST", body: { bandKey: back.data.bandKey } })).status, 200);
});

test("SEO: robots.txt y sitemap con los perfiles de banda", async () => {
  const env = makeEnv();
  await approvedBandWithTrack(env, "Mapa Sonoro", "Folk");
  const r = await robots.onRequestGet({ request: new Request("https://groovecave.test/robots.txt"), env });
  const text = await r.text();
  assert.match(text, /Disallow: \/admin\.html/);
  assert.match(text, /Sitemap: https:\/\/groovecave\.test\/sitemap\.xml/);
  const sm = await sitemap.onRequestGet({ request: new Request("https://groovecave.test/sitemap.xml"), env });
  const xml = await sm.text();
  assert.match(xml, /<loc>https:\/\/groovecave\.test\/bandas\/mapa-sonoro<\/loc>/);
  assert.match(xml, /legal\/privacidad\.html/);
});

test("legal: existen las páginas y los formularios enlazan a la privacidad", () => {
  for (const page of ["aviso-legal", "privacidad", "cookies", "condiciones-venta", "bases-concursos"]) {
    assert.ok(existsSync(new URL(`../web/legal/${page}.html`, import.meta.url)), page);
  }
  // Los formularios están en la app (registro de oyente, de banda y envío de canción IA).
  const views = readFileSync(new URL("../web/app/views.js", import.meta.url), "utf8");
  const consents = views.match(/name: "consent"[^\n]*/g);
  assert.ok(consents.length >= 3);
  consents.forEach((line) => assert.match(line, /legal\/privacidad\.html/));
  const headers = readFileSync(new URL("../web/_headers", import.meta.url), "utf8");
  assert.match(headers, /Content-Security-Policy: .*challenges\.cloudflare\.com/);
});

test("perfil compartido: sirve la app con Open Graph y los datos del perfil escapados", async () => {
  const env = makeEnv();
  env.ASSETS = { fetch: async () => new Response(readFileSync(new URL("../web/index.html", import.meta.url), "utf8")) };
  const band = await approvedBandWithTrack(env, "Comillas $& Cía", "Funk");
  await call(portalProfile.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, bio: "Bio con </script><script>alert(1)</script> y $' raro" } });
  const res = await call(profilePage.onRequestGet, env, { params: { slug: "comillas-cia" } });
  assert.equal(res.status, 200);
  const html = new TextDecoder().decode(res.data);
  assert.match(html, /<script type="module" src="\/app\/main\.js"><\/script>/, "es la app completa");
  assert.match(html, /<title>Comillas \$&amp; Cía \| GrooveCave<\/title>/);
  assert.match(html, /og:title" content="Comillas \$&amp; Cía \| GrooveCave"/);
  assert.equal((html.match(/og:title/g) || []).length, 1, "sin etiquetas duplicadas");
  const json = html.match(/<script type="application\/json" id="gc-initial">([^]*?)<\/script>/)[1];
  assert.ok(!json.includes("</script>"), "el JSON no puede cerrar la etiqueta");
  assert.equal(JSON.parse(json).band.bio, "Bio con </script><script>alert(1)</script> y $' raro");
  assert.match(res.headers.get("Content-Security-Policy"), /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
});

test("tienda: tras pagar se vuelve a la tienda de la app", async () => {
  const env = makeEnv({ STRIPE_SECRET_KEY: "sk_test_x" });
  const band = await approvedBandWithTrack(env, "Vuelta Casa", "Folk");
  const product = await call(portalShop.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, action: "create", title: "Taza", price: "9" } });
  await call(checkout.onRequestPost, env, { method: "POST", body: { productId: product.data.id } });
  assert.equal(stripeCalls.at(-1).success_url, "https://groovecave.test/tienda?pedido=ok");
});

test("denuncias: oyente o anónimo con anti-spam, panel retira el contenido y cierra sus denuncias", async () => {
  const env = makeEnv({ RESEND_API_KEY: "re_x", MAIL_FROM: "GrooveCave <hola@ex.com>", ADMIN_EMAIL: "admin@ex.com" });
  const band = await approvedBandWithTrack(env, "Ruido Blanco", "Rock");
  const report = (body, extra = {}) => call(reports.onRequestPost, env, { method: "POST", body, ...extra });

  assert.equal((await report({ type: "track", id: band.trackId, reason: "spam" })).status, 400, "sin sesión exige anti-spam");
  assert.equal((await report({ type: "nada", id: 1, reason: "spam", turnstileToken: "ok" })).status, 400);
  assert.equal((await report({ type: "track", id: band.trackId, reason: "inventado", turnstileToken: "ok" })).status, 400);
  assert.equal((await report({ type: "track", id: band.trackId, reason: "copyright", details: "Es una canción mía publicada en 2019", turnstileToken: "ok" })).status, 400, "derechos de autor exige email");
  assert.equal((await report({ type: "track", id: band.trackId, reason: "copyright", details: "corto", email: "autor@ex.com", turnstileToken: "ok" })).status, 400, "exige explicación");
  assert.equal((await report({ type: "track", id: 9999, reason: "spam", turnstileToken: "ok" })).status, 404);

  const before = sentEmails.length;
  const first = await report({ type: "track", id: band.trackId, reason: "copyright", details: "Es una canción mía publicada en 2019", email: "autor@ex.com", turnstileToken: "ok" });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(sentEmails.length, before + 1, "aviso al titular");
  assert.deepEqual(sentEmails.at(-1).to, ["admin@ex.com"]);

  const cookie = cookieOf(await meCall(env, "POST", ["register"], { email: "oy@ex.com", password: "secreta123", displayName: "Oy", consent: true, turnstileToken: "ok" }));
  const second = await report({ type: "track", id: band.trackId, reason: "offensive" }, { headers: { Cookie: cookie } });
  assert.equal(second.status, 201, "con sesión no hace falta anti-spam");
  const onBand = await report({ type: "band", id: band.bandId, reason: "impersonation", turnstileToken: "ok" });
  assert.equal(onBand.status, 201);

  const ip = "10.9.9.9";
  for (let i = 0; i < 10; i++) await report({ type: "band", id: band.bandId, reason: "spam", turnstileToken: "ok" }, { ip });
  assert.equal((await report({ type: "band", id: band.bandId, reason: "spam", turnstileToken: "ok" }, { ip })).status, 429);

  assert.equal((await call(admin.onRequestGet, env, { params: { path: ["reports"] } })).status, 401);
  const list = await adminCall(env, "GET", ["reports"]);
  const trackReports = list.data.reports.filter((r) => r.target_type === "track");
  assert.equal(trackReports.length, 2);
  assert.equal(trackReports[0].reports_on_target, 2);
  assert.match(trackReports[0].target_name, /Ruido Blanco/);
  assert.ok(trackReports[0].audioUrl.startsWith("/api/audio/"));

  const dismissed = await adminCall(env, "POST", ["reports", String(onBand.data.id)], { action: "dismiss", note: "Es la banda real" });
  assert.equal(dismissed.data.status, "dismissed");
  assert.equal((await call(bandSlug.onRequestGet, env, { params: { slug: "ruido-blanco" } })).status, 200, "descartar no retira nada");

  const hidden = await adminCall(env, "POST", ["reports", String(first.data.id)], { action: "hide" });
  assert.equal(hidden.data.status, "hidden");
  const profile = await call(bandSlug.onRequestGet, env, { params: { slug: "ruido-blanco" } });
  assert.equal(profile.data.tracks.length, 0, "la canción ya no se publica");
  const open = await adminCall(env, "GET", ["reports"]);
  assert.equal(open.data.reports.filter((r) => r.target_type === "track").length, 0, "se cierran todas las denuncias de esa canción");
  const all = await call(admin.onRequestGet, env, { path: "/api/admin/reports?status=all", params: { path: ["reports"] }, headers: { Authorization: `Bearer ${ADMIN}` } });
  assert.equal(all.data.reports.filter((r) => r.status === "hidden").length, 2);
  assert.equal((await report({ type: "track", id: band.trackId, reason: "spam", turnstileToken: "ok" })).status, 404, "ya no se puede denunciar lo retirado");
});

test("copia de seguridad: el panel descarga todas las tablas en JSON", async () => {
  const env = makeEnv();
  await approvedBandWithTrack(env, "Copia Segura", "Jazz");
  assert.equal((await call(admin.onRequestGet, env, { params: { path: ["backup"] } })).status, 401);
  const backup = await adminCall(env, "GET", ["backup"]);
  assert.equal(backup.status, 200);
  assert.match(backup.headers.get("Content-Disposition"), /attachment; filename="groovecave-\d{12}\.json"/);
  assert.equal(backup.data.app, "groovecave");
  assert.equal(backup.data.tables.bands.length, 1);
  assert.equal(backup.data.tables.tracks.length, 1);
  assert.ok("reports" in backup.data.tables && "listeners" in backup.data.tables);
  assert.ok(!("rate_limits" in backup.data.tables), "no copia datos temporales");
});

test("copias automáticas: el workflow exporta D1 a R2 cada día", () => {
  const wf = readFileSync(new URL("../.github/workflows/copia-base-datos.yml", import.meta.url), "utf8");
  assert.match(wf, /cron:/);
  assert.match(wf, /d1 export/);
  assert.match(wf, /r2 object put/);
  assert.match(wf, /CLOUDFLARE_API_TOKEN/);
});

// --- Entradas para conciertos ---------------------------------------------

const inDays = (days, hour = 21) => { const d = new Date(Date.now() + days * 86400_000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
const stripeEvent = async (env, type, object) => {
  const body = JSON.stringify({ type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  return webhook.onRequestPost({ env, params: {}, request: new Request("https://groovecave.test/api/shop/webhook", { method: "POST", body, headers: { "Stripe-Signature": `t=${t},v1=${await hmac("whsec_test", `${t}.${body}`)}` } }) });
};
const page = async (env, path) => {
  const res = await ticketPage.onRequestGet({ env, params: { path: path.split("/") }, request: new Request(`https://groovecave.test/entradas/${path}`, { headers: { "CF-Connecting-IP": `10.1.0.${ipCounter++}` } }) });
  return { status: res.status, html: await res.text(), headers: res.headers };
};

test("entradas: códigos legibles y QR en SVG", () => {
  assert.equal(normalizeCode("abcd-efgh-jkmn"), "ABCDEFGHJKMN");
  assert.equal(normalizeCode("https://groovecave.test/entradas/0O1I-L234-5678"), "001112345678", "O→0 e I/L→1");
  assert.equal(normalizeCode("corto"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKMU"), null, "la U no está en el alfabeto");
  assert.equal(formatCode("ABCDEFGHJKMN"), "ABCD-EFGH-JKMN");
  const svg = qrSvg("https://groovecave.test/entradas/ABCDEFGHJKMN");
  assert.match(svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"/);
  assert.ok(svg.length > 2000);
});

test("entradas: la banda publica un concierto, el fan compra, recibe el QR y se valida en la puerta", async () => {
  sentEmails.length = 0;
  const env = makeEnv({ ...MAIL, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test", COMMISSION_PERCENT: "10" });
  const band = await approvedBandWithTrack(env, "Sala Llena", "Rock");
  const ev = (body) => call(portalEvents.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, ...body } });
  const base = { title: "Gira de invierno", venue: "Sala Sol", city: "Madrid", address: "C/ Jardines 3", startsAt: inDays(20), price: "12,50", capacity: "3" };

  assert.equal((await ev({ action: "create", ...base, price: "0" })).status, 400, "precio mínimo");
  assert.equal((await ev({ action: "create", ...base, startsAt: inDays(-1) })).status, 400, "fecha pasada");
  assert.equal((await ev({ action: "create", ...base, capacity: "0" })).status, 400, "aforo");
  const created = await ev({ action: "create", ...base });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const eventId = created.data.id;

  const list = await call(events.onRequestGet, env, { path: "/api/events?band=sala-llena" });
  assert.equal(list.data.events.length, 1);
  assert.equal(list.data.events[0].remaining, 3);
  assert.equal(list.data.events[0].band, "Sala Llena");
  assert.equal((await call(bandSlug.onRequestGet, env, { params: { slug: "sala-llena" } })).data.events.length, 1, "aparece en el perfil");

  // Compra con cuenta iniciada: reserva, Stripe y comisión del 5 % (la paga la banda), aparte de la de la tienda.
  const cookie = cookieOf(await meCall(env, "POST", ["register"], { email: "fan@ex.com", password: "secreta123", displayName: "Fan", consent: true, turnstileToken: "ok" }));
  assert.equal((await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 7 } })).status, 400, "máximo por pedido");
  assert.equal((await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 4 } })).status, 409, "no caben 4");
  const buy = await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 2 }, headers: { Cookie: cookie } });
  assert.equal(buy.status, 200, JSON.stringify(buy.data));
  const sent = stripeCalls.at(-1);
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "1250");
  assert.equal(sent["line_items[0][quantity]"], "2");
  assert.equal(sent.success_url, "https://groovecave.test/entradas/pedido/{CHECKOUT_SESSION_ID}");
  assert.equal(sent.customer_email, "fan@ex.com");
  assert.equal(sent["metadata[kind]"], "ticket");
  const sessionId = `cs_test_${stripeCalls.length}`;
  const order = env.GROOVECAVE_DB.db.prepare("SELECT * FROM ticket_orders").get();
  assert.equal(order.amount_cents, 2500);
  assert.equal(order.commission_cents, 125);

  // La reserva ocupa plaza: solo queda 1.
  assert.equal((await call(events.onRequestGet, env, {})).data.events[0].remaining, 1);
  assert.equal((await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 2 } })).status, 409);
  assert.match((await page(env, `pedido/${sessionId}`)).html, /Confirmando tu pago/);

  // Stripe confirma el pago (dos veces: no duplica entradas).
  const paidSession = { id: sessionId, metadata: { kind: "ticket" }, payment_status: "paid", payment_intent: "pi_123", customer_details: { email: "fan@ex.com", name: "Ana Fan" } };
  assert.equal((await stripeEvent(env, "checkout.session.completed", paidSession)).status, 200);
  assert.equal((await stripeEvent(env, "checkout.session.completed", paidSession)).status, 200);
  const tickets = env.GROOVECAVE_DB.db.prepare("SELECT * FROM tickets ORDER BY id").all();
  assert.equal(tickets.length, 2);
  assert.notEqual(tickets[0].code, tickets[1].code);
  assert.equal(env.GROOVECAVE_DB.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0, "no toca los pedidos de la tienda");
  const mail = sentEmails.find((m) => /Tus entradas/.test(m.subject));
  assert.deepEqual(mail.to, ["fan@ex.com"]);
  assert.ok(mail.html.includes(`/entradas/${tickets[0].code}`) && mail.html.includes(`/entradas/${tickets[1].code}`));

  // Páginas de las entradas con QR.
  const orderPage = await page(env, `pedido/${sessionId}`);
  assert.equal(orderPage.status, 200);
  assert.equal((orderPage.html.match(/<svg/g) || []).length, 2);
  assert.match(orderPage.html, /Entrada 1 de 2/);
  assert.match(orderPage.headers.get("X-Robots-Tag"), /noindex/);
  const one = await page(env, formatCode(tickets[0].code).toLowerCase());
  assert.equal(one.status, 200, "acepta el código con guiones y en minúsculas");
  assert.match(one.html, /Ana Fan/);
  assert.match(one.html, /Válida/);
  assert.equal((await page(env, "ABCDEFGHJKMN")).status, 404);
  assert.equal((await page(env, "pedido/cs_inventado_123456")).status, 404);

  // Mis entradas en la cuenta.
  const mine = await meCall(env, "GET", ["tickets"], undefined, cookie);
  assert.equal(mine.data.tickets.length, 1);
  assert.equal(mine.data.tickets[0].codes.length, 2);
  assert.equal(mine.data.tickets[0].orderUrl, `/entradas/pedido/${sessionId}`);

  // Portal: ventas, lista de la puerta y control de acceso.
  const portalList = await ev({ action: "list" });
  assert.equal(portalList.data.commissionPercent, 5);
  assert.equal(portalList.data.events[0].paid_tickets, 2);
  assert.equal(portalList.data.events[0].earnings_cents, 2375);
  assert.equal((await ev({ action: "tickets", eventId })).data.tickets[0].buyer_name, "Ana Fan");
  const url = `https://groovecave.test/entradas/${tickets[0].code}`;
  const first = await ev({ action: "checkin", code: url, eventId });
  assert.equal(first.data.ok, true, JSON.stringify(first.data));
  assert.equal(first.data.buyerName, "Ana Fan");
  const again = await ev({ action: "checkin", code: url });
  assert.equal(again.data.result, "used");
  assert.match((await page(env, tickets[0].code)).html, /Ya usada/);
  assert.equal((await ev({ action: "checkin", code: "nada" })).data.result, "invalid");
  const other = await approvedBandWithTrack(env, "Otra Sala", "Rock");
  const foreign = await call(portalEvents.onRequestPost, env, { method: "POST", body: { bandKey: other.bandKey, action: "checkin", code: tickets[1].code } });
  assert.equal(foreign.data.result, "unknown", "otra banda no puede validar entradas ajenas");
  assert.equal((await call(portalEvents.onRequestPost, env, { method: "POST", body: { bandKey: other.bandKey, action: "update", eventId, ...base } })).status, 404);

  // Con entradas vendidas no se cambia el precio ni se baja el aforo por debajo de lo vendido.
  assert.equal((await ev({ action: "update", eventId, ...base, price: "15" })).status, 409);
  assert.equal((await ev({ action: "update", eventId, ...base, capacity: "1" })).status, 409);
  assert.equal((await ev({ action: "update", eventId, ...base, venue: "Sala Sol (sótano)", capacity: "50" })).status, 200);

  // Panel: lo que se debe a la banda (95 %) y pago.
  const adminTickets = await adminCall(env, "GET", ["tickets"]);
  assert.equal(adminTickets.data.owed[0].owed_cents, 2375);
  assert.equal(adminTickets.data.owed[0].commission_cents, 125);
  await adminCall(env, "POST", ["ticket-orders", String(order.id)], { action: "payout" });
  assert.equal((await adminCall(env, "GET", ["tickets"])).data.owed.length, 0);
});

test("entradas: reservas caducadas liberan plaza y la cancelación reembolsa a todos", async () => {
  sentEmails.length = 0;
  const env = makeEnv({ ...MAIL, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test", ADMIN_EMAIL: "admin@ex.com" });
  const band = await approvedBandWithTrack(env, "Gira Corta", "Jazz");
  const ev = (body) => call(portalEvents.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, ...body } });
  const { data: { id: eventId } } = await ev({ action: "create", title: "Única fecha", venue: "Club", city: "Bilbao", startsAt: inDays(5), price: "10", capacity: "2" });

  await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 2 } });
  const expired = `cs_test_${stripeCalls.length}`;
  assert.equal((await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 1 } })).status, 409, "agotadas mientras hay reserva");
  await stripeEvent(env, "checkout.session.expired", { id: expired, metadata: { kind: "ticket" } });
  assert.match((await page(env, `pedido/${expired}`)).html, /no se completó/);
  // Una reserva antigua (más de 31 minutos) tampoco cuenta aunque no llegue el aviso de Stripe.
  await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 1 } });
  env.GROOVECAVE_DB.db.prepare("UPDATE ticket_orders SET created_at = datetime('now', '-40 minutes') WHERE status = 'pending'").run();
  assert.equal((await call(events.onRequestGet, env, {})).data.events[0].remaining, 2);

  const buyers = [];
  for (const [i, pi] of [["1", "pi_ok"], ["2", "pi_falla"]]) {
    await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId, quantity: 1 } });
    const id = `cs_test_${stripeCalls.length}`;
    await stripeEvent(env, "checkout.session.completed", { id, metadata: { kind: "ticket" }, payment_status: "paid", payment_intent: pi, customer_details: { email: `comprador${i}@ex.com`, name: `C${i}` } });
    buyers.push(id);
  }
  assert.equal((await call(events.onRequestGet, env, {})).data.events[0].soldOut, true);

  // La banda cancela: deja de venderse y se avisa al equipo para reembolsar.
  const cancel = await ev({ action: "cancel", eventId });
  assert.equal(cancel.data.paidTickets, 2);
  assert.deepEqual(sentEmails.at(-1).to, ["admin@ex.com"]);
  assert.equal((await call(events.onRequestGet, env, {})).data.events.length, 0);
  assert.equal((await ev({ action: "status", eventId, status: "active" })).status, 409);

  // El panel reembolsa: uno sale bien y otro falla (queda pendiente para reintentar).
  const refund = await adminCall(env, "POST", ["events", String(eventId)], { action: "refund" });
  assert.equal(refund.data.refunded, 1);
  assert.equal(refund.data.failed.length, 1);
  assert.equal(refundCalls.at(-2).payment_intent, "pi_ok");
  assert.ok(sentEmails.some((m) => m.to[0] === "comprador1@ex.com" && /cancelado/.test(m.subject)));
  assert.match((await page(env, `pedido/${buyers[0]}`)).html, /reembolsado/);
  const code = env.GROOVECAVE_DB.db.prepare("SELECT t.code FROM tickets t JOIN ticket_orders o ON o.id = t.order_id WHERE o.payment_intent = 'pi_ok'").get().code;
  assert.equal((await ev({ action: "checkin", code })).data.result, "void");
  assert.match((await page(env, code)).html, /Concierto cancelado/);
});

test("entradas: sin Stripe usa el enlace externo y el admin puede retirar un concierto", async () => {
  const env = makeEnv();
  const band = await approvedBandWithTrack(env, "Puerta Fuera", "Folk");
  const ev = (body) => call(portalEvents.onRequestPost, env, { method: "POST", body: { bandKey: band.bandKey, ...body } });
  const a = await ev({ action: "create", title: "Con enlace", venue: "Bar", city: "Vigo", startsAt: inDays(3), price: "8", capacity: "100", externalUrl: "https://entradas.example.com/x" });
  const b = await ev({ action: "create", title: "Sin enlace", venue: "Bar", city: "Vigo", startsAt: inDays(4), price: "8", capacity: "100" });
  const ext = await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId: a.data.id } });
  assert.equal(ext.data.external, true);
  assert.equal(ext.data.url, "https://entradas.example.com/x");
  assert.equal((await call(eventCheckout.onRequestPost, env, { method: "POST", body: { eventId: b.data.id } })).status, 503);
  assert.equal(env.GROOVECAVE_DB.db.prepare("SELECT COUNT(*) AS n FROM ticket_orders").get().n, 0);

  await adminCall(env, "POST", ["events", String(a.data.id)], { action: "block" });
  assert.equal((await ev({ action: "status", eventId: a.data.id, status: "active" })).status, 403);
  assert.equal((await call(events.onRequestGet, env, {})).data.events.length, 1);
  await ev({ action: "status", eventId: b.data.id, status: "hidden" });
  assert.equal((await call(events.onRequestGet, env, {})).data.events.length, 0);
});
