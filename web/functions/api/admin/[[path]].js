import {
  GENRES, HttpError, entryResults, genre as validGenre, spotifyArtistId, handle, intId, json, optionalUrl, pickWinners,
  randomToken, readJsonBody, requireAdmin, sha256, str
} from "../../_shared/lib.js";
import { decide, reverifyBand } from "../../_shared/eligibility.js";
import { emailEnabled, escapeHtml, sendEmail } from "../../_shared/email.js";
import { createResetLink } from "../../_shared/accounts.js";
import { REPORT_REASONS, hideTarget } from "../../_shared/reports.js";
import { SOLD_SQL, ticketCommissionPercent } from "../../_shared/tickets.js";
import { refundEvent } from "../../_shared/ticket-orders.js";

// Panel de administración: todas las rutas exigen `Authorization: Bearer <ADMIN_TOKEN>`.
//
// GET  /api/admin/pending                      → bandas, canciones, canciones IA y ofertas de directo pendientes
// GET  /api/admin/contests                     → todos los concursos
// GET  /api/admin/waitlist                     → últimas solicitudes de la lista de espera
// GET  /api/admin/bands?q=&status=          → bandas (con filtros) y resumen general
// POST /api/admin/bands/:id      { action: approve|reject|new-key|reverify|edit, followers?, name?, genre?, city?, spotifyUrl?, deezerUrl? }
// POST /api/admin/tracks/:id     { action: approve|reject }
// POST /api/admin/ai-songs/:id   { action: approve|reject }
// POST /api/admin/entries/:id    { action: withdraw }
// GET  /api/admin/shop                        → pedidos, lo que se debe a cada banda y productos
// POST /api/admin/orders/:id     { action: payout }   — marca como pagado a la banda
// POST /api/admin/products/:id   { action: block|unblock }
// GET  /api/admin/tickets                     → conciertos, ventas de entradas y lo que se debe a cada banda
// POST /api/admin/ticket-orders/:id { action: payout } — marca como pagado a la banda
// POST /api/admin/events/:id     { action: block|unblock|refund } — refund cancela el concierto y devuelve el dinero a todos
// POST /api/admin/contests       { type, title, genre?, description?, opensAt, closesAt }
// POST /api/admin/contests/:id/close
// POST /api/admin/contests/:id/performance { bandId, eventDate?, venue?, videoUrl?, status? }
// GET  /api/admin/reports?status=open|all          → denuncias (las abiertas primero)
// POST /api/admin/reports/:id    { action: hide|dismiss|reopen, note? } — hide retira el contenido y cierra sus denuncias
// GET  /api/admin/backup                           → copia completa de la base de datos en JSON (descarga)

const DATE_RE = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/;
const toSqlDate = (value, field) => {
  const text = String(value || "").trim().replace("T", " ");
  if (!DATE_RE.test(text)) throw new HttpError(400, `${field}: usa el formato AAAA-MM-DD HH:MM (UTC).`);
  if (text.length === 10) return `${text} 00:00:00`;
  return text.length === 16 ? `${text}:00` : text;
};

const reviewAction = (data, allowed = ["approve", "reject"]) => {
  if (!allowed.includes(data.action)) throw new HttpError(400, "Acción no válida.");
  return data.action;
};

const routes = {
  "GET pending": async (env) => {
    const db = env.GROOVECAVE_DB;
    const [bands, tracks, aiSongs, applications] = await Promise.all([
      db.prepare(`SELECT id, name, genre, city, bio, contact_email, spotify_url, deezer_url, other_url, followers_count, followers_declared,
                         followers_source, label_status, label_name, eligibility, verification, verified_at, created_at
                  FROM bands WHERE status = 'pending' ORDER BY created_at`).all(),
      db.prepare("SELECT t.id, t.title, t.genre, t.r2_key, t.created_at, b.name AS band FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.status = 'pending' ORDER BY t.created_at").all(),
      db.prepare("SELECT s.id, s.title, s.creator_name, s.creator_email, s.ai_tool, s.notes, s.r2_key, s.created_at, c.title AS contest, c.genre FROM ai_songs s JOIN contests c ON c.id = s.contest_id WHERE s.status = 'pending' ORDER BY s.created_at").all(),
      db.prepare(`SELECT a.id, a.contest_id, a.message, a.created_at, b.id AS band_id, b.name AS band, b.genre, c.title AS contest
                  FROM performance_applications a JOIN bands b ON b.id = a.band_id JOIN contests c ON c.id = a.contest_id
                  WHERE NOT EXISTS (SELECT 1 FROM performances p WHERE p.contest_id = a.contest_id AND p.status != 'cancelled')
                  ORDER BY a.created_at`).all()
    ]);
    const withAudio = (rows) => rows.map(({ r2_key: key, ...row }) => ({ ...row, audioUrl: `/api/audio/${key}` }));
    return json({ bands: bands.results, tracks: withAudio(tracks.results), aiSongs: withAudio(aiSongs.results), applications: applications.results });
  },

  "GET bands": async (env, _data, _id, request) => {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const status = url.searchParams.get("status");
    const filters = [];
    const values = [];
    if (["pending", "approved", "rejected"].includes(status)) { filters.push("b.status = ?"); values.push(status); }
    if (q) { filters.push("(b.name LIKE ? OR b.contact_email LIKE ? OR b.city LIKE ?)"); values.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const statement = env.GROOVECAVE_DB.prepare(`
      SELECT b.id, b.slug, b.name, b.genre, b.city, b.contact_email, b.spotify_url, b.deezer_url, b.status, b.eligibility,
             b.followers_count, b.followers_source, b.label_status, b.label_name, b.verified_at, b.created_at,
             (SELECT COUNT(*) FROM tracks t WHERE t.band_id = b.id AND t.status = 'approved') AS tracks,
             (SELECT COUNT(*) FROM band_follows f WHERE f.band_id = b.id) AS followers_gc
      FROM bands b ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
      ORDER BY b.created_at DESC LIMIT 200
    `);
    const [bands, overview] = await Promise.all([
      (values.length ? statement.bind(...values) : statement).all(),
      env.GROOVECAVE_DB.prepare(`SELECT
          (SELECT COUNT(*) FROM bands WHERE status = 'approved') AS bands_approved,
          (SELECT COUNT(*) FROM bands WHERE status = 'pending') AS bands_pending,
          (SELECT COUNT(*) FROM tracks WHERE status = 'approved') AS tracks,
          (SELECT COUNT(*) FROM listeners) AS listeners,
          (SELECT COUNT(*) FROM orders WHERE status IN ('paid', 'shipped')) AS orders,
          (SELECT COALESCE(SUM(count), 0) FROM stat_daily WHERE kind = 'play' AND day >= date('now', '-29 days')) AS plays_30d`).first()
    ]);
    return json({ bands: bands.results, overview, emailEnabled: emailEnabled(env) });
  },

  "GET contests": async (env) => {
    const { results } = await env.GROOVECAVE_DB.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM contest_entries e WHERE e.contest_id = c.id AND e.status = 'active') AS entries
      FROM contests c ORDER BY c.created_at DESC LIMIT 200
    `).all();
    return json({ contests: results });
  },

  "GET waitlist": async (env) => {
    const { results } = await env.GROOVECAVE_DB.prepare(
      "SELECT id, name, email, role, message, created_at FROM waitlist ORDER BY created_at DESC LIMIT 200"
    ).all();
    return json({ waitlist: results });
  },

  "POST bands/:id": async (env, data, id, request) => {
    const origin = new URL(request.url).origin;
    const action = reviewAction(data, ["approve", "reject", "new-key", "reverify", "edit"]);
    let band = await env.GROOVECAVE_DB.prepare("SELECT * FROM bands WHERE id = ?").bind(id).first();
    if (!band) throw new HttpError(404, "Banda no encontrada.");

    // Edición de los datos que la banda no puede cambiar sola (afectan a la verificación).
    if (action === "edit") {
      const name = str(data.name, { min: 1, max: 100, field: "el nombre" });
      const spotifyUrl = optionalUrl(data.spotifyUrl, "el enlace de Spotify");
      const deezerUrl = optionalUrl(data.deezerUrl, "el enlace de Deezer");
      if (spotifyUrl && !spotifyArtistId(spotifyUrl)) throw new HttpError(400, "El enlace de Spotify debe ser de un perfil de artista.");
      await env.GROOVECAVE_DB.prepare(
        "UPDATE bands SET name = ?, genre = ?, city = ?, spotify_url = ?, deezer_url = ?, updated_at = datetime('now') WHERE id = ?"
      ).bind(name, validGenre(data.genre), str(data.city, { max: 80, field: "la ciudad" }) || null, spotifyUrl, deezerUrl, id).run();
      // Si cambian los enlaces, se vuelve a verificar al momento.
      if (spotifyUrl !== band.spotify_url || deezerUrl !== band.deezer_url) {
        const updated = await env.GROOVECAVE_DB.prepare("SELECT * FROM bands WHERE id = ?").bind(id).first();
        const result = await reverifyBand(env, updated);
        return json({ ok: true, reason: `Datos guardados y verificados: ${result.reason}` });
      }
      return json({ ok: true });
    }

    if (action === "reverify") {
      const result = await reverifyBand(env, band);
      return json({ ok: true, eligibility: result.eligibility, followers: result.followers, reason: result.reason, report: result.report });
    }

    // Corrección manual de seguidores: recalcula la elegibilidad con el sello que se detectó.
    if (data.followers !== undefined && data.followers !== null && data.followers !== "" && Number(data.followers) !== band.followers_count) {
      const followers = Number(data.followers);
      if (!Number.isInteger(followers) || followers < 0) throw new HttpError(400, "Seguidores no válidos.");
      let majorLabel = null;
      try { majorLabel = JSON.parse(band.verification || "{}").majorLabel || null; } catch { /* informe antiguo */ }
      const decision = decide({ followers, majorLabel, declaredStatus: band.label_status, confirmed: true });
      await env.GROOVECAVE_DB.prepare(
        "UPDATE bands SET followers_count = ?, followers_source = 'admin', eligibility = ?, followers_checked_at = datetime('now') WHERE id = ?"
      ).bind(followers, decision.eligibility, id).run();
      band = { ...band, followers_count: followers, eligibility: decision.eligibility };
    }

    if (action === "reject" || (action === "approve" && band.eligibility === "no_elegible")) {
      await env.GROOVECAVE_DB.prepare("UPDATE bands SET status = 'rejected', key_hash = NULL, reviewed_at = datetime('now') WHERE id = ?").bind(id).run();
      return json({ ok: true, status: "rejected", reason: action === "approve" ? "No cumple el criterio: más de 100.000 seguidores y contrato con una multinacional." : undefined });
    }
    if (action === "new-key" && band.status !== "approved") throw new HttpError(409, "Solo las bandas aprobadas tienen clave.");

    // La clave se muestra una sola vez: envíala a la banda por un canal privado.
    const bandKey = `gc_${randomToken(24)}`;
    await env.GROOVECAVE_DB.prepare(
      "UPDATE bands SET status = 'approved', key_hash = ?, reviewed_at = COALESCE(reviewed_at, datetime('now')) WHERE id = ?"
    ).bind(await sha256(bandKey), id).run();
    const portal = `${origin}/banda.html`;
    const emailed = await sendEmail(env, {
      to: band.contact_email,
      subject: action === "new-key" ? "Tu nueva clave de banda en GrooveCave" : `¡${band.name} ya está en GrooveCave!`,
      title: action === "new-key" ? "Nueva clave de banda" : `¡Bienvenidos, ${band.name}!`,
      paragraphs: [
        action === "new-key" ? "Hemos generado una nueva clave para vuestro portal. La anterior ya no funciona." : "Hemos aprobado vuestra banda. Ya tenéis perfil público y podéis subir canciones, vender merchandising y participar en los concursos.",
        `Vuestra clave de banda (guardadla bien, no la compartáis): <br><strong style="font-family:monospace;font-size:16px">${escapeHtml(bandKey)}</strong>`,
        `Perfil público: <a style="color:#f0d49a" href="${escapeHtml(`${origin}/bandas/${band.slug}`)}">${escapeHtml(`${origin}/bandas/${band.slug}`)}</a>`
      ],
      button: { href: portal, text: "Entrar en el portal de banda" },
      text: `Clave de banda de ${band.name} en GrooveCave: ${bandKey}\nPortal: ${portal}`
    });
    return json({ ok: true, status: "approved", bandKey, contactEmail: band.contact_email, emailed });
  },

  "GET shop": async (env) => {
    const db = env.GROOVECAVE_DB;
    const [orders, owed, products] = await Promise.all([
      db.prepare(`SELECT o.id, o.quantity, o.amount_cents, o.commission_cents, o.currency, o.status, o.payout_status,
                    o.buyer_name, o.buyer_email, o.paid_at, o.shipped_at, o.tracking, p.title AS product, b.name AS band
                  FROM orders o JOIN products p ON p.id = o.product_id JOIN bands b ON b.id = o.band_id
                  WHERE o.status IN ('paid', 'shipped') ORDER BY o.paid_at DESC LIMIT 300`).all(),
      db.prepare(`SELECT b.id, b.name, b.contact_email, COUNT(*) AS orders, SUM(o.amount_cents - o.commission_cents) AS owed_cents,
                    SUM(o.commission_cents) AS commission_cents
                  FROM orders o JOIN bands b ON b.id = o.band_id
                  WHERE o.status IN ('paid', 'shipped') AND o.payout_status = 'pending' GROUP BY b.id ORDER BY owed_cents DESC`).all(),
      db.prepare(`SELECT p.id, p.title, p.price_cents, p.status, p.stock, p.image_key, b.name AS band
                  FROM products p JOIN bands b ON b.id = p.band_id ORDER BY p.created_at DESC LIMIT 300`).all()
    ]);
    return json({
      orders: orders.results,
      owed: owed.results,
      products: products.results.map(({ image_key: key, ...p }) => ({ ...p, imageUrl: key ? `/api/images/${key.replace(/^images\//, "")}` : null })),
      checkout: Boolean(env.STRIPE_SECRET_KEY)
    });
  },

  "POST orders/:id": async (env, data, id) => {
    reviewAction(data, ["payout"]);
    const result = await env.GROOVECAVE_DB.prepare(
      "UPDATE orders SET payout_status = 'paid', paid_out_at = datetime('now') WHERE id = ? AND status IN ('paid', 'shipped')"
    ).bind(id).run();
    if (!result.meta?.changes) throw new HttpError(404, "Pedido no encontrado o sin pagar.");
    return json({ ok: true });
  },

  "POST products/:id": async (env, data, id) => {
    const action = reviewAction(data, ["block", "unblock"]);
    const result = await env.GROOVECAVE_DB.prepare("UPDATE products SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(action === "block" ? "blocked" : "hidden", id).run();
    if (!result.meta?.changes) throw new HttpError(404, "Producto no encontrado.");
    return json({ ok: true });
  },

  "GET tickets": async (env) => {
    const db = env.GROOVECAVE_DB;
    const [events, owed, orders] = await Promise.all([
      db.prepare(`SELECT e.id, e.title, e.venue, e.city, e.starts_at, e.price_cents, e.capacity, e.status, b.name AS band, ${SOLD_SQL} AS sold,
                    (SELECT COUNT(*) FROM ticket_orders o WHERE o.event_id = e.id AND o.status = 'paid') AS paid_orders,
                    (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'used') AS checked_in
                  FROM events e JOIN bands b ON b.id = e.band_id ORDER BY e.starts_at DESC LIMIT 300`).all(),
      db.prepare(`SELECT b.id, b.name, b.contact_email, COUNT(*) AS orders, SUM(o.amount_cents - o.commission_cents) AS owed_cents,
                    SUM(o.commission_cents) AS commission_cents
                  FROM ticket_orders o JOIN bands b ON b.id = o.band_id JOIN events e ON e.id = o.event_id
                  WHERE o.status = 'paid' AND o.payout_status = 'pending' AND e.status != 'cancelled' GROUP BY b.id ORDER BY owed_cents DESC`).all(),
      db.prepare(`SELECT o.id, o.quantity, o.amount_cents, o.commission_cents, o.status, o.payout_status, o.buyer_name, o.buyer_email, o.paid_at,
                    e.title AS event, e.starts_at, e.status AS event_status, b.name AS band
                  FROM ticket_orders o JOIN events e ON e.id = o.event_id JOIN bands b ON b.id = o.band_id
                  WHERE o.status IN ('paid', 'refunded') ORDER BY o.paid_at DESC LIMIT 300`).all()
    ]);
    return json({ events: events.results, owed: owed.results, orders: orders.results, commissionPercent: ticketCommissionPercent(env), checkout: Boolean(env.STRIPE_SECRET_KEY) });
  },

  "POST ticket-orders/:id": async (env, data, id) => {
    reviewAction(data, ["payout"]);
    const result = await env.GROOVECAVE_DB.prepare(
      "UPDATE ticket_orders SET payout_status = 'paid', paid_out_at = datetime('now') WHERE id = ? AND status = 'paid'"
    ).bind(id).run();
    if (!result.meta?.changes) throw new HttpError(404, "Pedido no encontrado o sin pagar.");
    return json({ ok: true });
  },

  "POST events/:id": async (env, data, id, request) => {
    const action = reviewAction(data, ["block", "unblock", "refund"]);
    const db = env.GROOVECAVE_DB;
    const event = await db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
    if (!event) throw new HttpError(404, "Concierto no encontrado.");
    if (action === "refund") {
      const paidOut = await db.prepare("SELECT COUNT(*) AS n FROM ticket_orders WHERE event_id = ? AND status = 'paid' AND payout_status = 'paid'").bind(id).first();
      if (Number(paidOut.n) && data.confirmPaidOut !== true) throw new HttpError(409, "Ya pagaste a la banda parte de estas entradas: recupera ese dinero antes de reembolsar (o confirma igualmente).");
      await db.prepare("UPDATE events SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").bind(id).run();
      const result = await refundEvent(env, new URL(request.url).origin, id);
      return json({ ok: true, ...result });
    }
    if (event.status === "cancelled") throw new HttpError(409, "El concierto está cancelado.");
    await db.prepare("UPDATE events SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(action === "block" ? "blocked" : "hidden", id).run();
    return json({ ok: true });
  },

  // Soporte: genera un enlace para que un oyente restablezca su contraseña (por si no hay email configurado).
  "POST listeners/reset-link": async (env, data, _id, request) => {
    const mail = String(data.email || "").trim().toLowerCase();
    const listener = await env.GROOVECAVE_DB.prepare("SELECT id FROM listeners WHERE email = ?").bind(mail).first();
    if (!listener) throw new HttpError(404, "No hay ninguna cuenta con ese email.");
    return json({ ok: true, link: await createResetLink(env, new URL(request.url).origin, listener.id), emailEnabled: emailEnabled(env) });
  },

  "POST tracks/:id": async (env, data, id) => {
    const action = reviewAction(data);
    const status = action === "approve" ? "approved" : "rejected";
    const result = await env.GROOVECAVE_DB.prepare(
      "UPDATE tracks SET status = ?, reviewed_at = datetime('now') WHERE id = ?"
    ).bind(status, id).run();
    if (!result.meta?.changes) throw new HttpError(404, "Canción no encontrada.");
    return json({ ok: true, status });
  },

  "POST ai-songs/:id": async (env, data, id) => {
    const action = reviewAction(data);
    const song = await env.GROOVECAVE_DB.prepare(
      "SELECT s.*, c.genre AS contest_genre, c.status AS contest_status FROM ai_songs s JOIN contests c ON c.id = s.contest_id WHERE s.id = ?"
    ).bind(id).first();
    if (!song) throw new HttpError(404, "Canción IA no encontrada.");
    if (action === "approve") {
      if (song.contest_status === "closed") throw new HttpError(409, "El concurso ya está cerrado.");
      await env.GROOVECAVE_DB.batch([
        env.GROOVECAVE_DB.prepare("UPDATE ai_songs SET status = 'approved', reviewed_at = datetime('now') WHERE id = ?").bind(id),
        env.GROOVECAVE_DB.prepare(`
          INSERT INTO contest_entries (contest_id, genre, ai_song_id) VALUES (?, ?, ?)
          ON CONFLICT (contest_id, ai_song_id) DO UPDATE SET status = 'active'
        `).bind(song.contest_id, song.contest_genre, id)
      ]);
      return json({ ok: true, status: "approved" });
    }
    await env.GROOVECAVE_DB.batch([
      env.GROOVECAVE_DB.prepare("UPDATE ai_songs SET status = 'rejected', reviewed_at = datetime('now') WHERE id = ?").bind(id),
      env.GROOVECAVE_DB.prepare("UPDATE contest_entries SET status = 'withdrawn' WHERE ai_song_id = ?").bind(id)
    ]);
    return json({ ok: true, status: "rejected" });
  },

  "POST entries/:id": async (env, data, id) => {
    reviewAction(data, ["withdraw"]);
    const result = await env.GROOVECAVE_DB.prepare("UPDATE contest_entries SET status = 'withdrawn' WHERE id = ?").bind(id).run();
    if (!result.meta?.changes) throw new HttpError(404, "Entrada no encontrada.");
    return json({ ok: true });
  },

  "POST contests": async (env, data) => {
    const type = data.type;
    if (!["band_month", "ai_song"].includes(type)) throw new HttpError(400, "Tipo de concurso no válido.");
    const title = str(data.title, { min: 1, max: 120, field: "el título" });
    const description = str(data.description, { max: 2000, field: "la descripción" }) || null;
    let genre = data.genre || null;
    if (type === "ai_song" && !GENRES.includes(genre)) throw new HttpError(400, "Los concursos de canciones IA necesitan un género.");
    if (type === "band_month") genre = null;
    const opensAt = toSqlDate(data.opensAt, "Apertura");
    const closesAt = toSqlDate(data.closesAt, "Cierre");
    if (closesAt <= opensAt) throw new HttpError(400, "El cierre debe ser posterior a la apertura.");
    const result = await env.GROOVECAVE_DB.prepare(
      "INSERT INTO contests (type, title, genre, description, opens_at, closes_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(type, title, genre, description, opensAt, closesAt).run();
    return json({ ok: true, id: result.meta?.last_row_id }, 201);
  },

  "POST contests/:id/close": async (env, _data, id) => {
    const contest = await env.GROOVECAVE_DB.prepare("SELECT * FROM contests WHERE id = ?").bind(id).first();
    if (!contest) throw new HttpError(404, "Concurso no encontrado.");
    if (contest.status === "closed") throw new HttpError(409, "El concurso ya está cerrado.");
    const entries = await entryResults(env, id);
    const { byGenre, overall } = pickWinners(entries);
    await env.GROOVECAVE_DB.prepare(
      "UPDATE contests SET status = 'closed', winner_entry_id = ?, closed_at = datetime('now') WHERE id = ?"
    ).bind(overall?.id ?? null, id).run();
    return json({ ok: true, overall, byGenre });
  },

  "GET reports": async (env, _data, _id, request) => {
    const all = new URL(request.url).searchParams.get("status") === "all";
    const { results } = await env.GROOVECAVE_DB.prepare(`
      SELECT r.*,
        CASE r.target_type
          WHEN 'track' THEN (SELECT t.title || ' · ' || b.name FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.id = r.target_id)
          WHEN 'band' THEN (SELECT name FROM bands WHERE id = r.target_id)
          WHEN 'product' THEN (SELECT p.title || ' · ' || b.name FROM products p JOIN bands b ON b.id = p.band_id WHERE p.id = r.target_id)
          WHEN 'ai_song' THEN (SELECT title || ' · ' || creator_name FROM ai_songs WHERE id = r.target_id)
        END AS target_name,
        CASE r.target_type
          WHEN 'track' THEN (SELECT b.slug FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.id = r.target_id)
          WHEN 'band' THEN (SELECT slug FROM bands WHERE id = r.target_id)
          WHEN 'product' THEN (SELECT b.slug FROM products p JOIN bands b ON b.id = p.band_id WHERE p.id = r.target_id)
        END AS band_slug,
        CASE r.target_type
          WHEN 'track' THEN (SELECT r2_key FROM tracks WHERE id = r.target_id)
          WHEN 'ai_song' THEN (SELECT r2_key FROM ai_songs WHERE id = r.target_id)
        END AS r2_key,
        (SELECT COUNT(*) FROM reports x WHERE x.target_type = r.target_type AND x.target_id = r.target_id) AS reports_on_target
      FROM reports r ${all ? "" : "WHERE r.status = 'open'"}
      ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 300
    `).all();
    return json({
      reports: results.map(({ r2_key: key, ...r }) => ({ ...r, reasonText: REPORT_REASONS[r.reason] || r.reason, audioUrl: key ? `/api/audio/${key}` : null })),
      adminEmail: Boolean(env.ADMIN_EMAIL && emailEnabled(env))
    });
  },

  "POST reports/:id": async (env, data, id) => {
    const action = reviewAction(data, ["hide", "dismiss", "reopen"]);
    const report = await env.GROOVECAVE_DB.prepare("SELECT * FROM reports WHERE id = ?").bind(id).first();
    if (!report) throw new HttpError(404, "Denuncia no encontrada.");
    const note = str(data.note, { max: 500, field: "La nota" }) || null;
    if (action === "reopen") {
      await env.GROOVECAVE_DB.prepare("UPDATE reports SET status = 'open', resolved_at = NULL WHERE id = ?").bind(id).run();
      return json({ ok: true, status: "open" });
    }
    if (action === "dismiss") {
      await env.GROOVECAVE_DB.prepare("UPDATE reports SET status = 'dismissed', resolution_note = ?, resolved_at = datetime('now') WHERE id = ?").bind(note, id).run();
      return json({ ok: true, status: "dismissed" });
    }
    await hideTarget(env, report.target_type, report.target_id);
    // Al retirar el contenido se cierran todas sus denuncias abiertas.
    await env.GROOVECAVE_DB.prepare(
      "UPDATE reports SET status = 'hidden', resolution_note = COALESCE(?, resolution_note), resolved_at = datetime('now') WHERE target_type = ? AND target_id = ? AND status = 'open'"
    ).bind(note, report.target_type, report.target_id).run();
    return json({ ok: true, status: "hidden" });
  },

  // Copia completa: todas las tablas con todas sus filas. Para restaurar, ver web/README.md.
  "GET backup": async (env) => {
    const { results: tables } = await env.GROOVECAVE_DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'legacy_%' AND name NOT IN ('rate_limits', 'stat_seen') ORDER BY name"
    ).all();
    const dump = { app: "groovecave", format: 1, createdAt: new Date().toISOString(), tables: {} };
    for (const { name } of tables) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(name)) continue;
      dump.tables[name] = (await env.GROOVECAVE_DB.prepare(`SELECT * FROM "${name}"`).all()).results;
    }
    const stamp = dump.createdAt.slice(0, 16).replace(/[-:T]/g, "");
    return json(dump, 200, { "Content-Disposition": `attachment; filename="groovecave-${stamp}.json"` });
  },

  "POST contests/:id/performance": async (env, data, id) => {
    const contest = await env.GROOVECAVE_DB.prepare("SELECT * FROM contests WHERE id = ?").bind(id).first();
    if (!contest || contest.type !== "ai_song") throw new HttpError(404, "Concurso de canciones IA no encontrado.");
    if (contest.status !== "closed" || !contest.winner_entry_id) throw new HttpError(409, "Cierra el concurso con una ganadora antes de asignar banda.");
    const bandId = intId(data.bandId, "La banda");
    const band = await env.GROOVECAVE_DB.prepare("SELECT id FROM bands WHERE id = ? AND status = 'approved'").bind(bandId).first();
    if (!band) throw new HttpError(400, "La banda debe estar aprobada.");
    const eventDate = data.eventDate ? toSqlDate(data.eventDate, "Fecha del directo") : null;
    const venue = str(data.venue, { max: 160, field: "el lugar" }) || null;
    const videoUrl = optionalUrl(data.videoUrl, "el vídeo");
    const status = ["assigned", "done", "cancelled"].includes(data.status) ? data.status : "assigned";
    await env.GROOVECAVE_DB.prepare(`
      INSERT INTO performances (contest_id, band_id, event_date, venue, video_url, status) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (contest_id) DO UPDATE SET band_id = excluded.band_id, event_date = excluded.event_date,
        venue = excluded.venue, video_url = excluded.video_url, status = excluded.status
    `).bind(id, bandId, eventDate, venue, videoUrl, status).run();
    return json({ ok: true });
  }
};

const dispatch = async ({ request, params, env }) => {
  requireAdmin(env, request);
  const segments = (Array.isArray(params.path) ? params.path : [params.path]).filter(Boolean);
  let id;
  const pattern = segments.map((segment) => {
    if (/^\d+$/.test(segment)) { id = intId(segment); return ":id"; }
    return segment;
  }).join("/");
  const route = routes[`${request.method} ${pattern}`];
  if (!route) throw new HttpError(404, "Ruta de administración no encontrada.");
  const data = request.method === "POST" && (request.headers.get("content-type") || "").includes("application/json")
    ? await readJsonBody(request)
    : {};
  return route(env, data, id, request);
};

export const onRequestGet = handle(dispatch);
export const onRequestPost = handle(dispatch);
