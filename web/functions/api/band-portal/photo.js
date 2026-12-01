import { HttpError, bandFromKey, handle, json, rateLimit, readFormBody, storeImage } from "../../_shared/lib.js";

// POST /api/band-portal/photo (multipart: bandKey, file) — foto de perfil (JPG, PNG o WEBP, máx. 3 MB).
// Se publica directamente porque la banda ya está aprobada; el admin puede retirarla rechazando a la banda.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "band_photo", 10, "-1 hour");
  const form = await readFormBody(request);
  const band = await bandFromKey(env, form.get("bandKey"));
  const file = form.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "Adjunta una imagen.");
  const key = await storeImage(env, `bands/${band.id}`, file);
  await env.GROOVECAVE_DB.prepare("UPDATE bands SET photo_key = ?, updated_at = datetime('now') WHERE id = ?").bind(key, band.id).run();
  if (band.photo_key) await env.GROOVECAVE_AUDIO.delete(band.photo_key).catch(() => {});
  return json({ ok: true, photoUrl: `/api/images/${key.replace(/^images\//, "")}` }, 201);
});
