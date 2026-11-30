import { HttpError, handle } from "../../_shared/lib.js";

// GET /api/images/<clave> — foto de perfil de una banda aprobada.
export const onRequestGet = handle(async ({ params, env }) => {
  if (!env.GROOVECAVE_AUDIO) throw new HttpError(503, "El almacenamiento no está configurado todavía.");
  const key = `images/${(Array.isArray(params.path) ? params.path : [params.path]).join("/")}`;
  if (!/^images\/bands\/\d+\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(key)) throw new HttpError(404, "Imagen no encontrada.");
  const owner = await env.GROOVECAVE_DB.prepare(
    "SELECT 1 FROM bands WHERE photo_key = ? AND status = 'approved'"
  ).bind(key).first();
  if (!owner) throw new HttpError(404, "Imagen no encontrada.");
  const object = await env.GROOVECAVE_AUDIO.get(key);
  if (!object) throw new HttpError(404, "Imagen no encontrada.");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=86400, immutable");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'");
  return new Response(object.body, { headers });
});
