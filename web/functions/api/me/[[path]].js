import {
  HttpError, email, handle, intId, json, rateLimit, readJsonBody, str, verifyTurnstile
} from "../../_shared/lib.js";
import {
  createResetLink, createSession, hashPassword, readListener, requireListener, sessionCookie, sessionToken, validPassword, verifyPassword
} from "../../_shared/accounts.js";
import { sha256 } from "../../_shared/lib.js";
import { emailEnabled, sendEmail } from "../../_shared/email.js";


// Cuenta de oyente.
// GET  /api/me                      → { listener, favorites:[trackId], follows:[bandId], playlists:[{id,title,tracks:[trackId]}] }
// GET  /api/me/library              → favoritos, bandas seguidas y listas con datos completos para reproducir
// GET  /api/me/tickets              → entradas compradas con la sesión iniciada (no por email: las cuentas no lo verifican)
// POST /api/me/register             { email, password, displayName, consent, turnstileToken }
// POST /api/me/login                { email, password }
// POST /api/me/logout
// POST /api/me/delete               { password }  — borra la cuenta y todos sus datos
// POST /api/me/forgot               { email }     — envía un enlace para restablecer la contraseña
// POST /api/me/reset                { token, password }
// POST /api/me/favorite             { trackId, on }
// POST /api/me/follow               { bandId, on }
// POST /api/me/playlists            { title }
// POST /api/me/playlists/:id        { action: rename|delete|add|remove, title?, trackId? }

const publicTrack = ({ r2_key: key, photo_key: photo, ...track }) => ({
  ...track, audioUrl: `/api/audio/${key}`, photoUrl: photo ? `/api/images/${photo.replace(/^images\//, "")}` : null
});

const summary = async (env, listener) => {
  const db = env.GROOVECAVE_DB;
  const [favorites, follows, playlists, items] = await Promise.all([
    db.prepare("SELECT track_id FROM favorites WHERE listener_id = ?").bind(listener.id).all(),
    db.prepare("SELECT band_id FROM band_follows WHERE listener_id = ?").bind(listener.id).all(),
    db.prepare("SELECT id, title FROM playlists WHERE listener_id = ? ORDER BY updated_at DESC").bind(listener.id).all(),
    db.prepare(`SELECT pt.playlist_id, pt.track_id FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id
                WHERE p.listener_id = ? ORDER BY pt.added_at`).bind(listener.id).all()
  ]);
  return {
    listener: { id: listener.id, email: listener.email, displayName: listener.display_name },
    favorites: favorites.results.map((row) => row.track_id),
    follows: follows.results.map((row) => row.band_id),
    playlists: playlists.results.map((p) => ({ ...p, tracks: items.results.filter((i) => i.playlist_id === p.id).map((i) => i.track_id) }))
  };
};

const TRACK_FIELDS = `t.id, t.title, t.genre, t.r2_key, b.name AS band, b.slug AS band_slug, b.photo_key`;
const VISIBLE = `t.status = 'approved' AND b.status = 'approved'`;

const ownPlaylist = async (env, listener, id) => {
  const playlist = await env.GROOVECAVE_DB.prepare("SELECT * FROM playlists WHERE id = ? AND listener_id = ?").bind(id, listener.id).first();
  if (!playlist) throw new HttpError(404, "Lista no encontrada.");
  return playlist;
};

const visibleTrack = async (env, trackId) => {
  const track = await env.GROOVECAVE_DB.prepare(
    `SELECT t.id, t.band_id FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.id = ? AND ${VISIBLE}`
  ).bind(trackId).first();
  if (!track) throw new HttpError(404, "Canción no encontrada.");
  return track;
};

const routes = {
  "GET ": async (env, request) => {
    const listener = await readListener(env, request);
    return json(listener ? await summary(env, listener) : { listener: null });
  },

  "GET library": async (env, request) => {
    const listener = await requireListener(env, request);
    const db = env.GROOVECAVE_DB;
    const [favorites, follows, playlistTracks, playlists] = await Promise.all([
      db.prepare(`SELECT ${TRACK_FIELDS} FROM favorites f JOIN tracks t ON t.id = f.track_id JOIN bands b ON b.id = t.band_id
                  WHERE f.listener_id = ? AND ${VISIBLE} ORDER BY f.created_at DESC`).bind(listener.id).all(),
      db.prepare(`SELECT b.id, b.slug, b.name, b.genre, b.city, b.photo_key FROM band_follows f JOIN bands b ON b.id = f.band_id
                  WHERE f.listener_id = ? AND b.status = 'approved' ORDER BY b.name`).bind(listener.id).all(),
      db.prepare(`SELECT pt.playlist_id, ${TRACK_FIELDS} FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id
                  JOIN tracks t ON t.id = pt.track_id JOIN bands b ON b.id = t.band_id
                  WHERE p.listener_id = ? AND ${VISIBLE} ORDER BY pt.added_at`).bind(listener.id).all(),
      db.prepare("SELECT id, title FROM playlists WHERE listener_id = ? ORDER BY updated_at DESC").bind(listener.id).all()
    ]);
    return json({
      listener: { displayName: listener.display_name, email: listener.email },
      favorites: favorites.results.map(publicTrack),
      follows: follows.results.map(({ photo_key: key, ...band }) => ({ ...band, photoUrl: key ? `/api/images/${key.replace(/^images\//, "")}` : null })),
      playlists: playlists.results.map((p) => ({
        ...p,
        tracks: playlistTracks.results.filter((t) => t.playlist_id === p.id).map(({ playlist_id: _, ...t }) => publicTrack(t))
      }))
    });
  },

  "GET tickets": async (env, request) => {
    const listener = await requireListener(env, request);
    const { results } = await env.GROOVECAVE_DB.prepare(`
      SELECT o.id AS order_id, o.quantity, o.status, o.stripe_session_id, o.paid_at, e.title, e.venue, e.city, e.starts_at,
             e.status AS event_status, b.name AS band, b.slug AS band_slug,
             (SELECT group_concat(t.code) FROM tickets t WHERE t.order_id = o.id) AS codes
      FROM ticket_orders o JOIN events e ON e.id = o.event_id JOIN bands b ON b.id = o.band_id
      WHERE o.listener_id = ? AND o.status IN ('paid', 'refunded')
      ORDER BY e.starts_at DESC LIMIT 100
    `).bind(listener.id).all();
    return json({
      tickets: results.map(({ codes, stripe_session_id: session, ...row }) => ({
        ...row, orderUrl: session ? `/entradas/pedido/${session}` : null, codes: codes ? codes.split(",") : []
      }))
    });
  },

  "POST register": async (env, request, data) => {
    await rateLimit(env, request, "account_register", 5, "-1 hour");
    const mail = email(data.email);
    const displayName = str(data.displayName, { min: 1, max: 60, field: "tu nombre" });
    const password = validPassword(data.password);
    if (data.consent !== true) throw new HttpError(400, "Debes aceptar la información de privacidad.");
    await verifyTurnstile(env, request, data.turnstileToken);
    const exists = await env.GROOVECAVE_DB.prepare("SELECT 1 FROM listeners WHERE email = ?").bind(mail).first();
    if (exists) throw new HttpError(409, "Ya existe una cuenta con ese email. Inicia sesión.");
    const { hash, salt } = await hashPassword(password);
    const result = await env.GROOVECAVE_DB.prepare(
      "INSERT INTO listeners (email, display_name, password_hash, password_salt) VALUES (?, ?, ?, ?)"
    ).bind(mail, displayName, hash, salt).run();
    const token = await createSession(env, result.meta.last_row_id);
    return json({ ok: true }, 201, { "Set-Cookie": sessionCookie(token) });
  },

  "POST login": async (env, request, data) => {
    await rateLimit(env, request, "account_login", 10, "-10 minutes");
    const mail = email(data.email);
    const password = typeof data.password === "string" ? data.password : "";
    const listener = await env.GROOVECAVE_DB.prepare("SELECT * FROM listeners WHERE email = ?").bind(mail).first();
    // Mismo mensaje y mismo coste tanto si el email existe como si no.
    const valid = listener ? await verifyPassword(password, listener) : (await hashPassword(password), false);
    if (!valid) throw new HttpError(401, "Email o contraseña incorrectos.");
    const token = await createSession(env, listener.id);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token) });
  },

  "POST logout": async (env, request) => {
    const token = sessionToken(request);
    if (token) await env.GROOVECAVE_DB.prepare("DELETE FROM listener_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  },

  "POST forgot": async (env, request, data) => {
    await rateLimit(env, request, "account_forgot", 3, "-1 hour");
    const mail = email(data.email);
    if (!emailEnabled(env)) return json({ ok: true, emailEnabled: false });
    const listener = await env.GROOVECAVE_DB.prepare("SELECT id, display_name FROM listeners WHERE email = ?").bind(mail).first();
    // Misma respuesta exista o no la cuenta, para no revelar qué emails están registrados.
    if (listener) {
      const link = await createResetLink(env, new URL(request.url).origin, listener.id);
      await sendEmail(env, {
        to: mail,
        subject: "Restablece tu contraseña de GrooveCave",
        title: `Hola, ${listener.display_name}`,
        paragraphs: ["Has pedido restablecer tu contraseña. El enlace funciona durante 1 hora y solo una vez.", "Si no lo has pedido tú, ignora este email: tu contraseña no cambiará."],
        button: { href: link, text: "Elegir nueva contraseña" },
        text: `Restablece tu contraseña de GrooveCave (válido 1 hora): ${link}`
      });
    }
    return json({ ok: true, emailEnabled: true });
  },

  "POST reset": async (env, request, data) => {
    await rateLimit(env, request, "account_reset", 10, "-1 hour");
    const token = typeof data.token === "string" && /^[a-f0-9]{64}$/.test(data.token) ? data.token : "";
    const password = validPassword(data.password);
    const reset = token && await env.GROOVECAVE_DB.prepare(
      "SELECT listener_id FROM password_resets WHERE token_hash = ? AND expires_at > datetime('now')"
    ).bind(await sha256(token)).first();
    if (!reset) throw new HttpError(400, "El enlace ha caducado o ya se usó. Pide uno nuevo.");
    const { hash, salt } = await hashPassword(password);
    // Cambia la contraseña, invalida el enlace y cierra todas las sesiones abiertas.
    await env.GROOVECAVE_DB.batch([
      env.GROOVECAVE_DB.prepare("UPDATE listeners SET password_hash = ?, password_salt = ? WHERE id = ?").bind(hash, salt, reset.listener_id),
      env.GROOVECAVE_DB.prepare("DELETE FROM password_resets WHERE listener_id = ?").bind(reset.listener_id),
      env.GROOVECAVE_DB.prepare("DELETE FROM listener_sessions WHERE listener_id = ?").bind(reset.listener_id)
    ]);
    const session = await createSession(env, reset.listener_id);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(session) });
  },

  "POST delete": async (env, request, data) => {
    const session = await requireListener(env, request);
    const listener = await env.GROOVECAVE_DB.prepare("SELECT * FROM listeners WHERE id = ?").bind(session.id).first();
    if (!(await verifyPassword(String(data.password || ""), listener))) throw new HttpError(401, "Contraseña incorrecta.");
    await env.GROOVECAVE_DB.batch([
      env.GROOVECAVE_DB.prepare("UPDATE orders SET listener_id = NULL WHERE listener_id = ?").bind(listener.id),
      env.GROOVECAVE_DB.prepare("DELETE FROM listeners WHERE id = ?").bind(listener.id)
    ]);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  },

  "POST favorite": async (env, request, data) => {
    const listener = await requireListener(env, request);
    const trackId = intId(data.trackId, "La canción");
    if (data.on) {
      await visibleTrack(env, trackId);
      await env.GROOVECAVE_DB.prepare("INSERT INTO favorites (listener_id, track_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(listener.id, trackId).run();
    } else {
      await env.GROOVECAVE_DB.prepare("DELETE FROM favorites WHERE listener_id = ? AND track_id = ?").bind(listener.id, trackId).run();
    }
    return json({ ok: true, on: Boolean(data.on) });
  },

  "POST follow": async (env, request, data) => {
    const listener = await requireListener(env, request);
    const bandId = intId(data.bandId, "La banda");
    if (data.on) {
      const band = await env.GROOVECAVE_DB.prepare("SELECT 1 FROM bands WHERE id = ? AND status = 'approved'").bind(bandId).first();
      if (!band) throw new HttpError(404, "Banda no encontrada.");
      await env.GROOVECAVE_DB.prepare("INSERT INTO band_follows (listener_id, band_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(listener.id, bandId).run();
    } else {
      await env.GROOVECAVE_DB.prepare("DELETE FROM band_follows WHERE listener_id = ? AND band_id = ?").bind(listener.id, bandId).run();
    }
    const count = await env.GROOVECAVE_DB.prepare("SELECT COUNT(*) AS n FROM band_follows WHERE band_id = ?").bind(bandId).first();
    return json({ ok: true, on: Boolean(data.on), followers: Number(count.n) });
  },

  "POST playlists": async (env, request, data) => {
    const listener = await requireListener(env, request);
    const title = str(data.title, { min: 1, max: 80, field: "el nombre de la lista" });
    const count = await env.GROOVECAVE_DB.prepare("SELECT COUNT(*) AS n FROM playlists WHERE listener_id = ?").bind(listener.id).first();
    if (Number(count.n) >= 50) throw new HttpError(409, "Has llegado al máximo de 50 listas.");
    const result = await env.GROOVECAVE_DB.prepare("INSERT INTO playlists (listener_id, title) VALUES (?, ?)").bind(listener.id, title).run();
    if (data.trackId) {
      await visibleTrack(env, intId(data.trackId));
      await env.GROOVECAVE_DB.prepare("INSERT INTO playlist_tracks (playlist_id, track_id) VALUES (?, ?)").bind(result.meta.last_row_id, intId(data.trackId)).run();
    }
    return json({ ok: true, id: result.meta.last_row_id }, 201);
  },

  "POST playlists/:id": async (env, request, data, id) => {
    const listener = await requireListener(env, request);
    const playlist = await ownPlaylist(env, listener, id);
    const db = env.GROOVECAVE_DB;
    const touch = db.prepare("UPDATE playlists SET updated_at = datetime('now') WHERE id = ?").bind(playlist.id);
    switch (data.action) {
      case "rename":
        await db.batch([db.prepare("UPDATE playlists SET title = ? WHERE id = ?").bind(str(data.title, { min: 1, max: 80, field: "el nombre de la lista" }), playlist.id), touch]);
        break;
      case "delete":
        await db.prepare("DELETE FROM playlists WHERE id = ?").bind(playlist.id).run();
        break;
      case "add": {
        const trackId = intId(data.trackId, "La canción");
        await visibleTrack(env, trackId);
        const size = await db.prepare("SELECT COUNT(*) AS n FROM playlist_tracks WHERE playlist_id = ?").bind(playlist.id).first();
        if (Number(size.n) >= 500) throw new HttpError(409, "La lista ya tiene 500 canciones.");
        await db.batch([db.prepare("INSERT INTO playlist_tracks (playlist_id, track_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(playlist.id, trackId), touch]);
        break;
      }
      case "remove":
        await db.batch([db.prepare("DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?").bind(playlist.id, intId(data.trackId, "La canción")), touch]);
        break;
      default:
        throw new HttpError(400, "Acción no válida.");
    }
    return json({ ok: true });
  }
};

const dispatch = async ({ request, params, env }) => {
  const segments = (Array.isArray(params.path) ? params.path : [params.path]).filter(Boolean);
  let id;
  const pattern = segments.map((segment) => {
    if (/^\d+$/.test(segment)) { id = intId(segment); return ":id"; }
    return segment;
  }).join("/");
  const route = routes[`${request.method} ${pattern}`];
  if (!route) throw new HttpError(404, "Ruta no encontrada.");
  const data = request.method === "POST" ? await readJsonBody(request).catch((error) => {
    if (error.status === 415 && ["logout"].includes(pattern)) return {};
    throw error;
  }) : {};
  return route(env, request, data, id);
};

export const onRequestGet = handle(dispatch);
export const onRequestPost = handle(dispatch);
