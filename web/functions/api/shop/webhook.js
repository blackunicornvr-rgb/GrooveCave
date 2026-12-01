import { handle, json } from "../../_shared/lib.js";
import { verifyStripeSignature } from "../../_shared/shop.js";

// POST /api/shop/webhook — Stripe avisa de pagos completados o sesiones caducadas.
// Configura en Stripe el endpoint https://<tu-dominio>/api/shop/webhook con los eventos
// checkout.session.completed y checkout.session.expired, y guarda su secreto en STRIPE_WEBHOOK_SECRET.
export const onRequestPost = handle(async ({ request, env }) => {
  const payload = await request.text();
  await verifyStripeSignature(env, payload, request.headers.get("Stripe-Signature"));
  const event = JSON.parse(payload);
  const session = event.data?.object || {};
  const db = env.GROOVECAVE_DB;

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
    }
  } else if (event.type === "checkout.session.expired") {
    await db.prepare("UPDATE orders SET status = 'cancelled' WHERE stripe_session_id = ? AND status = 'pending'").bind(session.id).run();
  }
  return json({ received: true });
});
