import { HttpError, handle, intId, json, rateLimit, readJsonBody } from "../../_shared/lib.js";
import { readListener } from "../../_shared/accounts.js";
import { stripeRequest } from "../../_shared/shop.js";
import { MAX_TICKETS_PER_ORDER, RESERVATION_MINUTES, SOLD_SQL, fmtEventDate, ticketCommissionPercent } from "../../_shared/tickets.js";

// POST /api/events/checkout { eventId, quantity } → { url }
// Reserva las plazas y crea una sesión de Stripe Checkout. GrooveCave cobra y luego paga a la banda
// descontando la comisión. Sin Stripe, devuelve el enlace de venta externo de la banda, si lo tiene.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "ticket_checkout", 10, "-10 minutes");
  const data = await readJsonBody(request, 2000);
  const eventId = intId(data.eventId, "El concierto");
  const quantity = Number(data.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_TICKETS_PER_ORDER) {
    throw new HttpError(400, `Puedes comprar de 1 a ${MAX_TICKETS_PER_ORDER} entradas por pedido.`);
  }
  const db = env.GROOVECAVE_DB;
  const event = await db.prepare(`
    SELECT e.*, b.name AS band, ${SOLD_SQL} AS sold FROM events e JOIN bands b ON b.id = e.band_id
    WHERE e.id = ? AND e.status = 'active' AND b.status = 'approved' AND e.starts_at > datetime('now')
  `).bind(eventId).first();
  if (!event) throw new HttpError(404, "Este concierto ya no tiene entradas a la venta.");

  if (!env.STRIPE_SECRET_KEY) {
    if (event.external_url) return json({ url: event.external_url, external: true });
    throw new HttpError(503, "La venta de entradas online se activará muy pronto.");
  }

  const listener = await readListener(env, request);
  const amount = event.price_cents * quantity;
  const commission = Math.round(amount * ticketCommissionPercent(env) / 100);
  // Reserva atómica: solo se inserta si caben las entradas pedidas.
  const reserved = await db.prepare(`
    INSERT INTO ticket_orders (event_id, band_id, listener_id, quantity, amount_cents, commission_cents, currency, buyer_email)
    SELECT e.id, e.band_id, ?, ?, ?, ?, e.currency, ? FROM events e
    WHERE e.id = ? AND ${SOLD_SQL} + ? <= e.capacity
  `).bind(listener?.id ?? null, quantity, amount, commission, listener?.email ?? null, event.id, quantity).run();
  if (!reserved.meta?.changes) {
    const left = Math.max(0, event.capacity - Number(event.sold));
    throw new HttpError(409, left ? `Solo quedan ${left} entradas.` : "Entradas agotadas.");
  }
  const orderId = reserved.meta.last_row_id;

  const origin = new URL(request.url).origin;
  let session;
  try {
    session = await stripeRequest(env, "checkout/sessions", {
      mode: "payment",
      success_url: `${origin}/entradas/pedido/{CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/conciertos?compra=cancelada`,
      customer_email: listener?.email,
      expires_at: Math.floor(Date.now() / 1000) + (RESERVATION_MINUTES - 1) * 60,
      line_items: [{
        quantity,
        price_data: {
          currency: event.currency,
          unit_amount: event.price_cents,
          product_data: {
            name: `Entrada · ${event.band} · ${event.title}`.slice(0, 250),
            description: `${fmtEventDate(event.starts_at)} · ${event.venue}, ${event.city}`.slice(0, 500)
          }
        }
      }],
      payment_intent_data: { metadata: { kind: "ticket", ticket_order_id: orderId } },
      metadata: { kind: "ticket", ticket_order_id: orderId, event_id: event.id, band_id: event.band_id, quantity }
    });
  } catch (error) {
    await db.prepare("DELETE FROM ticket_orders WHERE id = ? AND status = 'pending'").bind(orderId).run();
    throw error;
  }
  await db.prepare("UPDATE ticket_orders SET stripe_session_id = ? WHERE id = ?").bind(session.id, orderId).run();
  return json({ url: session.url });
});
