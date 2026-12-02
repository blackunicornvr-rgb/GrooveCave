import { HttpError, handle, intId, json, rateLimit, readJsonBody } from "../../_shared/lib.js";
import { recordStat } from "../../_shared/stats.js";

// POST /api/stats/play { trackId } — el reproductor la envía tras 30 s de escucha (o al acabar una canción corta).
// Cada persona cuenta una vez por canción y día.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "stat_play", 120, "-10 minutes");
  const data = await readJsonBody(request, 1000);
  const trackId = intId(data.trackId, "La canción");
  const track = await env.GROOVECAVE_DB.prepare(
    "SELECT t.band_id FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.id = ? AND t.status = 'approved' AND b.status = 'approved'"
  ).bind(trackId).first();
  if (!track) throw new HttpError(404, "Canción no encontrada.");
  const counted = await recordStat(env, request, { bandId: track.band_id, trackId, kind: "play" });
  return json({ ok: true, counted });
});
