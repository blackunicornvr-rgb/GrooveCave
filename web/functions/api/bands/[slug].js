import { HttpError, handle, json, loadBandProfile } from "../../_shared/lib.js";

// GET /api/bands/:slug — perfil público de una banda aprobada con sus canciones e historial.
export const onRequestGet = handle(async ({ params, env }) => {
  const profile = await loadBandProfile(env, params.slug);
  if (!profile) throw new HttpError(404, "Banda no encontrada.");
  return json(profile);
});
