import {
  GENRES, MAX_FOLLOWERS, PUBLIC_BAND_FIELDS, HttpError, email, genre, handle, json, optionalUrl, rateLimit,
  publicBand, readJsonBody, slugify, spotifyArtistId, str, verifyTurnstile
} from "../../_shared/lib.js";
import { decide, deezerArtistId, verifyBand } from "../../_shared/eligibility.js";

const NOT_ELIGIBLE = "GrooveCave es para bandas emergentes (menos de 100.000 seguidores) o independientes (sin contrato con Universal, Sony o Warner).";

// GET /api/bands?genre=Funk — bandas aprobadas (datos públicos únicamente).
export const onRequestGet = handle(async ({ request, env }) => {
  const url = new URL(request.url);
  const filter = url.searchParams.get("genre");
  const where = filter && GENRES.includes(filter) ? "AND genre = ?" : "";
  const statement = env.GROOVECAVE_DB.prepare(`
    SELECT ${PUBLIC_BAND_FIELDS}
    FROM bands WHERE status = 'approved' ${where} ORDER BY name LIMIT 500
  `);
  const { results } = await (where ? statement.bind(filter) : statement).all();
  return json({ bands: results.map(publicBand), maxFollowers: MAX_FOLLOWERS, genres: GENRES });
});

// POST /api/bands — solicitud de alta de una banda (queda pendiente de revisión).
// Entra si tiene menos de 100.000 seguidores O si no tiene contrato con una multinacional;
// se verifica automáticamente con Deezer (y Spotify si hay credenciales con acceso).
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "band_signup", 3, "-10 minutes");
  const data = await readJsonBody(request);
  if (typeof data.website === "string" && data.website.trim()) return json({ ok: true }, 201);

  const name = str(data.name, { min: 1, max: 100, field: "el nombre de la banda" });
  const bandGenre = genre(data.genre);
  const city = str(data.city, { max: 80, field: "la ciudad" }) || null;
  const bio = str(data.bio, { max: 1500, field: "la biografía" }) || null;
  const contact = email(data.email);
  const spotifyUrl = optionalUrl(data.spotifyUrl, "el enlace de Spotify");
  const deezerUrl = optionalUrl(data.deezerUrl, "el enlace de Deezer");
  const otherUrl = optionalUrl(data.otherUrl, "el enlace adicional");
  if (data.consent !== true) throw new HttpError(400, "Debes aceptar la información de privacidad y las condiciones.");
  if (spotifyUrl && !spotifyArtistId(spotifyUrl)) throw new HttpError(400, "El enlace de Spotify debe ser el de tu perfil de artista (open.spotify.com/artist/…).");
  if (deezerUrl && !deezerArtistId(deezerUrl)) throw new HttpError(400, "El enlace de Deezer debe ser el de tu perfil de artista (deezer.com/artist/…).");
  if (!spotifyUrl && !deezerUrl && !otherUrl) throw new HttpError(400, "Añade al menos un enlace a tu música.");

  const declared = Number(data.followers);
  if (!Number.isInteger(declared) || declared < 0) throw new HttpError(400, "Indica tu número total de seguidores (suma de plataformas).");
  const labelStatus = data.labelStatus;
  if (!["autogestion", "indie", "multinacional"].includes(labelStatus)) throw new HttpError(400, "Indica vuestra situación discográfica.");
  const labelName = labelStatus === "autogestion" ? null : str(data.labelName, { max: 120, field: "el nombre del sello" }) || null;

  // Rechazo inmediato por lo declarado, antes de gastar la verificación anti-spam.
  const early = decide({ followers: declared, majorLabel: null, declaredStatus: labelStatus, confirmed: true });
  if (!early.eligible) throw new HttpError(403, NOT_ELIGIBLE);

  await verifyTurnstile(env, request, data.turnstileToken);

  const result = await verifyBand(env, {
    name, deezerUrl, spotifyId: spotifyArtistId(spotifyUrl),
    declaredFollowers: declared, declaredStatus: labelStatus, declaredLabel: labelName
  });
  if (!result.eligible && result.autoReject) throw new HttpError(403, `${NOT_ELIGIBLE} Verificación: ${result.reason}`);

  const base = slugify(name);
  let slug = base;
  for (let attempt = 2; await env.GROOVECAVE_DB.prepare("SELECT 1 FROM bands WHERE slug = ?").bind(slug).first(); attempt++) {
    slug = `${base}-${attempt}`;
    if (attempt > 50) throw new HttpError(409, "Ya existe una banda con ese nombre.");
  }

  await env.GROOVECAVE_DB.prepare(`
    INSERT INTO bands (slug, name, genre, city, bio, contact_email, spotify_url, deezer_url, other_url,
      followers_count, followers_declared, followers_source, label_status, label_name, eligibility,
      verification, verified_at, consent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 1)
  `).bind(slug, name, bandGenre, city, bio, contact, spotifyUrl, deezerUrl, otherUrl,
    result.followers, declared, result.source, labelStatus, labelName, result.eligibility,
    JSON.stringify(result.report)).run();

  return json({ ok: true, eligibility: result.eligibility, verifiedWith: result.source }, 201);
});
