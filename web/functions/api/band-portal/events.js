import { HttpError, bandFromKey, handle, intId, json, rateLimit, readJsonBody } from "../../_shared/lib.js";
import { escapeHtml, sendEmail } from "../../_shared/email.js";
import {
  SOLD_SQL, TICKET_STATUS_TEXT, eventFields, fmtEventDate, formatCode, normalizeCode, ticketCommissionPercent
} from "../../_shared/tickets.js";

// POST /api/band-portal/events { bandKey, action, … } — la banda gestiona sus conciertos y controla la entrada.
//   list                                           → conciertos con ventas, comisión y si hay pago online
//   create  { title, description, venue, city, address, startsAt (ISO), price, capacity, externalUrl }
//   update  { eventId, …mismos campos }
//   status  { eventId, status: active|hidden }
//   cancel  { eventId }                            → si hay entradas vendidas, avisa a GrooveCave para reembolsar
//   tickets { eventId }                            → lista de entradas (para la puerta)
//   checkin { code, eventId? }                     → valida una entrada y la marca como usada

const ownEvent = async (db, band, eventId) => {
  const event = await db.prepare(`SELECT e.*, ${SOLD_SQL} AS sold FROM events e WHERE e.id = ? AND e.band_id = ?`)
    .bind(intId(eventId, "El concierto"), band.id).first();
  if (!event) throw new HttpError(404, "Concierto no encontrado.");
  return event;
};
const editable = (event) => {
  if (event.status === "blocked") throw new HttpError(403, "Este concierto ha sido retirado por el equipo de GrooveCave.");
  if (event.status === "cancelled") throw new HttpError(409, "Este concierto está cancelado.");
};

export const onRequestPost = handle(async ({ request, env }) => {
  const data = await readJsonBody(request);
  await rateLimit(env, request, data.action === "checkin" ? "band_checkin" : "band_events", data.action === "checkin" ? 600 : 60, "-10 minutes");
  const band = await bandFromKey(env, data.bandKey);
  const db = env.GROOVECAVE_DB;

  switch (data.action) {
    case "list": {
      const { results } = await db.prepare(`
        SELECT e.*, ${SOLD_SQL} AS sold,
          (SELECT COALESCE(SUM(o.quantity), 0) FROM ticket_orders o WHERE o.event_id = e.id AND o.status = 'paid') AS paid_tickets,
          (SELECT COALESCE(SUM(o.amount_cents - o.commission_cents), 0) FROM ticket_orders o WHERE o.event_id = e.id AND o.status = 'paid') AS earnings_cents,
          (SELECT COALESCE(SUM(o.amount_cents - o.commission_cents), 0) FROM ticket_orders o WHERE o.event_id = e.id AND o.status = 'paid' AND o.payout_status = 'paid') AS paid_out_cents,
          (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'used') AS checked_in
        FROM events e WHERE e.band_id = ? ORDER BY e.starts_at DESC LIMIT 100
      `).bind(band.id).all();
      return json({
        events: results.map((e) => ({ ...e, upcoming: e.starts_at >= new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 19).replace("T", " ") })),
        commissionPercent: ticketCommissionPercent(env),
        checkout: Boolean(env.STRIPE_SECRET_KEY)
      });
    }
    case "create": {
      const count = await db.prepare("SELECT COUNT(*) AS n FROM events WHERE band_id = ? AND status IN ('active', 'hidden') AND starts_at >= datetime('now')").bind(band.id).first();
      if (Number(count.n) >= 20) throw new HttpError(409, "Máximo 20 conciertos próximos por banda.");
      const f = eventFields(data);
      const result = await db.prepare(`INSERT INTO events (band_id, title, description, venue, city, address, starts_at, price_cents, capacity, external_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(band.id, f.title, f.description, f.venue, f.city, f.address, f.startsAt, f.price, f.capacity, f.externalUrl).run();
      return json({ ok: true, id: result.meta.last_row_id }, 201);
    }
    case "update": {
      const event = await ownEvent(db, band, data.eventId);
      editable(event);
      const f = eventFields(data);
      if (f.capacity < Number(event.sold)) throw new HttpError(409, `Ya hay ${event.sold} entradas vendidas o reservadas: el aforo no puede ser menor.`);
      const paid = await db.prepare("SELECT COUNT(*) AS n FROM ticket_orders WHERE event_id = ? AND status = 'paid'").bind(event.id).first();
      if (Number(paid.n) && (f.startsAt !== event.starts_at || f.price !== event.price_cents)) {
        throw new HttpError(409, "Ya hay entradas vendidas: para cambiar la fecha o el precio, escribe al equipo de GrooveCave (hay que avisar a los compradores).");
      }
      await db.prepare(`UPDATE events SET title = ?, description = ?, venue = ?, city = ?, address = ?, starts_at = ?, price_cents = ?, capacity = ?,
        external_url = ?, updated_at = datetime('now') WHERE id = ?`).bind(f.title, f.description, f.venue, f.city, f.address, f.startsAt, f.price, f.capacity, f.externalUrl, event.id).run();
      return json({ ok: true });
    }
    case "status": {
      const event = await ownEvent(db, band, data.eventId);
      editable(event);
      if (!["active", "hidden"].includes(data.status)) throw new HttpError(400, "Estado no válido.");
      await db.prepare("UPDATE events SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(data.status, event.id).run();
      return json({ ok: true });
    }
    case "cancel": {
      const event = await ownEvent(db, band, data.eventId);
      editable(event);
      await db.prepare("UPDATE events SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").bind(event.id).run();
      const paid = await db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(quantity), 0) AS tickets FROM ticket_orders WHERE event_id = ? AND status = 'paid'").bind(event.id).first();
      if (Number(paid.orders)) {
        await sendEmail(env, {
          to: env.ADMIN_EMAIL,
          subject: `Reembolsar entradas: ${band.name} ha cancelado un concierto`,
          title: "Concierto cancelado con entradas vendidas",
          paragraphs: [
            `<strong>${escapeHtml(band.name)}</strong> ha cancelado «${escapeHtml(event.title)}» (${escapeHtml(fmtEventDate(event.starts_at))}, ${escapeHtml(event.venue)}).`,
            `Hay ${paid.tickets} entradas pagadas en ${paid.orders} pedidos. Entra en el panel y pulsa «Reembolsar a todos» en ese concierto.`
          ],
          button: { href: `${new URL(request.url).origin}/admin.html`, text: "Abrir el panel" },
          text: `${band.name} ha cancelado «${event.title}». Reembolsa las ${paid.tickets} entradas desde el panel.`
        });
      }
      return json({ ok: true, paidTickets: Number(paid.tickets) });
    }
    case "tickets": {
      const event = await ownEvent(db, band, data.eventId);
      const { results } = await db.prepare(`SELECT t.code, t.status, t.checked_in_at, o.buyer_name, o.buyer_email, o.paid_at
        FROM tickets t JOIN ticket_orders o ON o.id = t.order_id WHERE t.event_id = ? AND o.status = 'paid' ORDER BY o.buyer_name, t.id`).bind(event.id).all();
      return json({ tickets: results.map((t) => ({ ...t, code: formatCode(t.code) })) });
    }
    case "checkin": {
      const code = normalizeCode(data.code);
      if (!code) return json({ ok: false, result: "invalid", message: "Código no válido." });
      const ticket = await db.prepare(`SELECT t.*, o.buyer_name, o.status AS order_status, e.title, e.band_id, e.status AS event_status, e.starts_at
        FROM tickets t JOIN ticket_orders o ON o.id = t.order_id JOIN events e ON e.id = t.event_id WHERE t.code = ?`).bind(code).first();
      if (!ticket || ticket.band_id !== band.id) return json({ ok: false, result: "unknown", message: "Esta entrada no es de ninguno de vuestros conciertos." });
      const info = { code: formatCode(code), buyerName: ticket.buyer_name, event: ticket.title };
      if (data.eventId && Number(data.eventId) !== ticket.event_id) return json({ ok: false, result: "other_event", message: `Es de otro concierto: «${ticket.title}».`, ...info });
      if (ticket.event_status === "cancelled" || ticket.order_status !== "paid" || ticket.status === "void") return json({ ok: false, result: "void", message: "Entrada anulada.", ...info });
      if (ticket.status === "used") return json({ ok: false, result: "used", message: `Ya se usó (${fmtEventDate(ticket.checked_in_at, { withYear: false })}).`, ...info });
      const marked = await db.prepare("UPDATE tickets SET status = 'used', checked_in_at = datetime('now') WHERE id = ? AND status = 'valid'").bind(ticket.id).run();
      if (!marked.meta?.changes) return json({ ok: false, result: "used", message: "Ya se usó hace un momento.", ...info });
      return json({ ok: true, result: "valid", message: `${TICKET_STATUS_TEXT.valid}. ¡Adelante!`, ...info });
    }
    default:
      throw new HttpError(400, "Acción no válida.");
  }
});
