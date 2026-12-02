import { bandFromKey, handle, json, rateLimit, readJsonBody } from "../../_shared/lib.js";
import { bandStats } from "../../_shared/stats.js";

// POST /api/band-portal/stats { bandKey } — estadísticas privadas de la banda.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "band_stats", 30, "-10 minutes");
  const data = await readJsonBody(request);
  const band = await bandFromKey(env, data.bandKey);
  return json(await bandStats(env, band.id));
});
