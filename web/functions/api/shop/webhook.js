import { handle, json } from "../../_shared/lib.js";
import { formatPrice, verifyStripeSignature } from "../../_shared/shop.js";
import { escapeHtml, sendEmail } from "../../_shared/email.js";
import { handleTicketSession } from "../../_shared/ticket-orders.js";

// POST /api/shop/webhook — Stripe avisa de pagos completados o sesiones caducadas.
// Configura en Stripe el endpoint https://<tu-dominio>/api/shop/webhook con los eventos
// checkout.session.completed y checkout.session.expired, y guarda su secreto en STRIPE_WEBHOOK_SECRET.
// El mismo endpoint sirve para la tienda y para las entradas de conciertos.
export const onRequestPost = handle(async ({ request, env }) => {
  const payload = await request.text();
  await verifyStripeSignature(env, payload, request.headers.get("Stripe-Signature"));
  const event = JSON.parse(payload);
  const session = event.data?.object || {};
  const db = env.GROOVECAVE_DB;

  // Las sesiones de entradas llevan metadata.kind = "ticket" (ver /api/events/checkout).
  if (session.metadata?.kind === "ticket" && await handleTicketSession(env, request, event.type, session)) return json({ received: true });

  if (event.type === "checkout.session.completed" && session.payment_status === "paid") {
    const order = await db.prepare("SELECT * FROM orders WHERE stripe_session_id = ?").bind(session.id).first();
    if (order && order.status === "pending") {
      const shipping = session.collected_information?.shipping_details || session.shipping_details || null;
      await db.batch([
        db.prepare(`UPDATE orders SET status = 'paid', paid_at = datetime('now'), buyer_email = ?, buyer_name = ?, shipping_address = ?
                    WHERE id = ?`).bind(
          session.customer_details?.email || null,
          shipping?.name || session.customer_details?.name || null,
          JSON.stringify({ ...(shipping?.address || {}), phone: session.customer_details?.phone || null }),
          order.id
        ),
        db.prepare("UPDATE products SET stock = MAX(stock - ?, 0), updated_at = datetime('now') WHERE id = ? AND stock IS NOT NULL")
          .bind(order.quantity, order.product_id)
      ]);
      // Aviso a la banda para que prepare el envío.
      const info = await db.prepare(
        "SELECT b.contact_email, b.name, p.title FROM bands b JOIN products p ON p.id = ? WHERE b.id = ?"
      ).bind(order.product_id, order.band_id).first();
      if (info) {
        const origin = new URL(request.url).origin;
        await sendEmail(env, {
          to: info.contact_email,
          subject: `Nuevo pedido en GrooveCave: ${info.title}`,
          title: "¡Tenéis un pedido nuevo!",
          paragraphs: [
            `${order.quantity} × <strong>${escapeHtml(info.title)}</strong> · para la banda: <strong>${escapeHtml(formatPrice(order.amount_cents - order.commission_cents, order.currency))}</strong>`,
            "En vuestro portal tenéis la dirección de envío. Recordad marcarlo como enviado cuando salga (y añadir el seguimiento si lo hay)."
          ],
          button: { href: `${origin}/banda.html`, text: "Ver el pedido" },
          text: `Nuevo pedido: ${order.quantity} x ${info.title}. Detalles en ${origin}/banda.html`
        });
      }
    }
  } else if (event.type === "checkout.session.expired") {
    await db.prepare("UPDATE orders SET status = 'cancelled' WHERE stripe_session_id = ? AND status = 'pending'").bind(session.id).run();
  }
  return json({ received: true });
});
