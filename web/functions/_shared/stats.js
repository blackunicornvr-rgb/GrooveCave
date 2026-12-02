// Estadísticas agregadas por día con deduplicación por persona (IP + navegador), sin guardar datos personales.
import { clientIp, sha256 } from "./lib.js";

const today = () => new Date().toISOString().slice(0, 10);

export const recordStat = async (env, request, { bandId, trackId = 0, kind }) => {
  const day = today();
  const salt = env.VOTE_SECRET || "groovecave";
  const who = `${clientIp(request)}|${request.headers.get("User-Agent") || ""}`;
  const hash = await sha256(`${salt}|${kind}|${bandId}|${trackId}|${day}|${who}`);
  const seen = await env.GROOVECAVE_DB.prepare(
    "INSERT INTO stat_seen (hash, day) VALUES (?, ?) ON CONFLICT (hash) DO NOTHING"
  ).bind(hash, day).run();
  if (!seen.meta?.changes) return false;
  await env.GROOVECAVE_DB.prepare(`
    INSERT INTO stat_daily (day, band_id, track_id, kind, count) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (day, band_id, track_id, kind) DO UPDATE SET count = count + 1
  `).bind(day, bandId, trackId, kind).run();
  if (Math.random() < 0.02) await env.GROOVECAVE_DB.prepare("DELETE FROM stat_seen WHERE day < date('now', '-2 days')").run();
  return true;
};

export const bandStats = async (env, bandId) => {
  const db = env.GROOVECAVE_DB;
  const [daily, tracks, totals, follows, sales] = await Promise.all([
    db.prepare(`SELECT day, kind, SUM(count) AS count FROM stat_daily
                WHERE band_id = ? AND day >= date('now', '-29 days') GROUP BY day, kind ORDER BY day`).bind(bandId).all(),
    db.prepare(`SELECT t.id, t.title, t.status,
                  COALESCE((SELECT SUM(count) FROM stat_daily s WHERE s.track_id = t.id AND s.kind = 'play'), 0) AS plays_total,
                  COALESCE((SELECT SUM(count) FROM stat_daily s WHERE s.track_id = t.id AND s.kind = 'play' AND s.day >= date('now', '-29 days')), 0) AS plays_30d,
                  (SELECT COUNT(*) FROM favorites f WHERE f.track_id = t.id) AS favorites
                FROM tracks t WHERE t.band_id = ? ORDER BY plays_total DESC, t.id DESC`).bind(bandId).all(),
    db.prepare(`SELECT
                  COALESCE(SUM(CASE WHEN kind = 'play' THEN count END), 0) AS plays_total,
                  COALESCE(SUM(CASE WHEN kind = 'view' THEN count END), 0) AS views_total,
                  COALESCE(SUM(CASE WHEN kind = 'play' AND day >= date('now', '-29 days') THEN count END), 0) AS plays_30d,
                  COALESCE(SUM(CASE WHEN kind = 'view' AND day >= date('now', '-29 days') THEN count END), 0) AS views_30d
                FROM stat_daily WHERE band_id = ?`).bind(bandId).first(),
    db.prepare("SELECT COUNT(*) AS n FROM band_follows WHERE band_id = ?").bind(bandId).first(),
    db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(quantity), 0) AS units,
                  COALESCE(SUM(amount_cents - commission_cents), 0) AS earnings_cents
                FROM orders WHERE band_id = ? AND status IN ('paid', 'shipped')`).bind(bandId).first()
  ]);
  // Serie completa de 30 días (con ceros) para pintar la gráfica.
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    const pick = (kind) => Number(daily.results.find((row) => row.day === day && row.kind === kind)?.count || 0);
    series.push({ day, plays: pick("play"), views: pick("view") });
  }
  return {
    totals: {
      playsTotal: Number(totals?.plays_total || 0), plays30d: Number(totals?.plays_30d || 0),
      viewsTotal: Number(totals?.views_total || 0), views30d: Number(totals?.views_30d || 0),
      followers: Number(follows?.n || 0)
    },
    series,
    tracks: tracks.results.map((row) => ({ ...row, plays_total: Number(row.plays_total), plays_30d: Number(row.plays_30d), favorites: Number(row.favorites) })),
    sales: { orders: Number(sales?.orders || 0), units: Number(sales?.units || 0), earningsCents: Number(sales?.earnings_cents || 0) }
  };
};
