// Pedidos de entradas: confirmación del pago (webhook de Stripe), envío de las entradas y reembolsos.
import { escapeHtml, sendEmail } from "./email.js";
import { formatPrice, stripeRequest } from "./shop.js";
import { fmtEventDate, formatCode, issueTickets, ticketUrl } from "./tickets.js";

const orderWithEvent = (env, where, value) => env.GROOVECAVE_DB.prepare(`
  SELECT o.*, e.title AS event_title, e.venue, e.city, e.address, e.starts_at, b.name AS band, b.contact_email AS band_email
  FROM ticket_orders o JOIN events e ON e.id = o.event_id JOIN bands b ON b.id = o.band_id WHERE ${where}
`).bind(value).first();

// Email al comprador con un enlace por entrada (cada enlace muestra el QR).
export const emailTickets = async (env, origin, order, tickets) => {
  if (!order.buyer_email) return false;
  const links = tickets.map((t, i) => `Entrada ${i + 1}: <a style="color:#f0d49a" href="${escapeHtml(ticketUrl(origin, t.code))}">${escapeHtml(formatCode(t.code))}</a>`);
  return sendEmail(env, {
    to: order.buyer_email,
    subject: `Tus entradas: ${order.band} · ${order.event_title}`,
    title: "¡Tienes tus entradas!",
    paragraphs: [
      `<strong>${escapeHtml(order.band)}</strong> · ${escapeHtml(order.event_title)}`,
      `${escapeHtml(fmtEventDate(order.starts_at))} (hora de España) · ${escapeHtml(order.venue)}, ${escapeHtml(order.city)}${order.address ? ` · ${escapeHtml(order.address)}` : ""}`,
      ...links,
      "Abre cada enlace en el móvil y enseña el código QR en la puerta. Cada entrada solo vale para una persona y una vez.",
      `Total pagado: ${escapeHtml(formatPrice(order.amount_cents, order.currency))}.`
    ],
    button: { href: `${origin}/entradas/pedido/${order.stripe_session_id}`, text: "Ver mis entradas" },
    text: `Tus entradas para ${order.band} · ${order.event_title} (${fmtEventDate(order.starts_at)}, ${order.venue}, ${order.city}):\n${tickets.map((t) => ticketUrl(origin, t.code)).join("\n")}`
  });
};

// Devuelve true si la sesión de Stripe era de entradas (y la ha procesado).
export const handleTicketSession = async (env, request, type, session) => {
  const db = env.GROOVECAVE_DB;
  const order = await orderWithEvent(env, "o.stripe_session_id = ?", session.id);
  if (!order) return false;
  if (type === "checkout.session.completed" && session.payment_status === "paid") {
    if (order.status !== "pending") return true; // Stripe puede reenviar el mismo evento.
    const updated = await db.prepare(`UPDATE ticket_orders SET status = 'paid', paid_at = datetime('now'), buyer_email = ?, buyer_name = ?, payment_intent = ?
                       WHERE id = ? AND status = 'pending'`).bind(
      session.customer_details?.email || order.buyer_email || null,
      session.customer_details?.name || null,
      typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || null,
      order.id
    ).run();
    if (!updated.meta?.changes) return true;
    const paid = await orderWithEvent(env, "o.id = ?", order.id);
    const tickets = await issueTickets(env, paid);
    await emailTickets(env, new URL(request.url).origin, paid, tickets);
  } else if (type === "checkout.session.expired") {
    await db.prepare("UPDATE ticket_orders SET status = 'cancelled' WHERE id = ? AND status = 'pending'").bind(order.id).run();
  }
  return true;
};

// Reembolsa todos los pedidos pagados de un concierto (lo usa el panel al cancelar un concierto).
export const refundEvent = async (env, origin, eventId) => {
  const db = env.GROOVECAVE_DB;
  const { results: orders } = await db.prepare(`
    SELECT o.*, e.title AS event_title, e.starts_at, e.venue, e.city, b.name AS band
    FROM ticket_orders o JOIN events e ON e.id = o.event_id JOIN bands b ON b.id = o.band_id
    WHERE o.event_id = ? AND o.status = 'paid'
  `).bind(eventId).all();
  let refunded = 0;
  const failed = [];
  for (const order of orders) {
    try {
      if (!order.payment_intent) throw new Error("sin payment_intent");
      await stripeRequest(env, "refunds", { payment_intent: order.payment_intent, reason: "requested_by_customer", metadata: { ticket_order_id: order.id } });
    } catch (error) {
      console.error("refund failed", order.id, error?.message);
      failed.push(order.id);
      continue;
    }
    await db.batch([
      db.prepare("UPDATE ticket_orders SET status = 'refunded', refunded_at = datetime('now') WHERE id = ?").bind(order.id),
      db.prepare("UPDATE tickets SET status = 'void' WHERE order_id = ?").bind(order.id)
    ]);
    refunded++;
    await sendEmail(env, {
      to: order.buyer_email,
      subject: `Concierto cancelado: ${order.band} · ${order.event_title}`,
      title: "El concierto se ha cancelado",
      paragraphs: [
        `Sentimos avisarte de que <strong>${escapeHtml(order.band)}</strong> ha cancelado «${escapeHtml(order.event_title)}» (${escapeHtml(fmtEventDate(order.starts_at))}, ${escapeHtml(order.venue)}).`,
        `Te hemos devuelto ${escapeHtml(formatPrice(order.amount_cents, order.currency))} a la misma tarjeta. Según tu banco, puede tardar entre 5 y 10 días en aparecer.`,
        "Tus entradas ya no son válidas."
      ],
      button: { href: `${origin}/conciertos`, text: "Ver otros conciertos" },
      text: `${order.band} ha cancelado «${order.event_title}». Te hemos devuelto ${formatPrice(order.amount_cents, order.currency)} a tu tarjeta.`
    });
  }
  return { refunded, failed };
};
