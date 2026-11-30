import {
  bandFromKey, handle, json, optionalUrl, platformUrl, rateLimit, readJsonBody, str
} from "../../_shared/lib.js";

// POST /api/band-portal/profile — la banda edita su perfil público.
// El nombre, el género y el perfil de Spotify no se editan aquí porque afectan a la verificación de seguidores.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "band_profile", 20, "-10 minutes");
  const data = await readJsonBody(request);
  const band = await bandFromKey(env, data.bandKey);
  const values = [
    str(data.city, { max: 80, field: "la ciudad" }) || null,
    str(data.bio, { max: 1500, field: "la biografía" }) || null,
    platformUrl(data.instagramUrl, ["instagram.com"], "el enlace de Instagram"),
    platformUrl(data.youtubeUrl, ["youtube.com", "youtu.be"], "el enlace de YouTube"),
    platformUrl(data.bandcampUrl, ["bandcamp.com"], "el enlace de Bandcamp"),
    optionalUrl(data.websiteUrl, "la web"),
    optionalUrl(data.otherUrl, "el enlace adicional")
  ];
  await env.GROOVECAVE_DB.prepare(`
    UPDATE bands SET city = ?, bio = ?, instagram_url = ?, youtube_url = ?, bandcamp_url = ?, website_url = ?,
      other_url = COALESCE(?, other_url), updated_at = datetime('now')
    WHERE id = ?
  `).bind(...values, band.id).run();
  return json({ ok: true, profileUrl: `/bandas/${band.slug}` });
});
