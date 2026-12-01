import { HttpError, handle, intId, json, rateLimit, readJsonBody } from "../../_shared/lib.js";
import { readListener } from "../../_shared/accounts.js";
import { SHIPPING_COUNTRIES, commissionPercent, stripeRequest } from "../../_shared/shop.js";

// POST /api/shop/checkout { productId, quantity } → { url }
// Con Stripe configurado crea una sesión de Stripe Checkout (GrooveCave cobra y luego paga a la banda
// descontando la comisión). Sin Stripe, devuelve el enlace de compra externo de la banda, si lo tiene.
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "checkout", 10, "-10 minutes");
  const data = await readJsonBody(request, 2000);
  const productId = intId(data.productId, "El producto");
  const quantity = Number(data.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new HttpError(400, "Cantidad no válida (1 a 10).");

  const product = await env.GROOVECAVE_DB.prepare(`
    SELECT p.*, b.name AS band FROM products p JOIN bands b ON b.id = p.band_id
    WHERE p.id = ? AND p.status = 'active' AND b.status = 'approved'
  `).bind(productId).first();
  if (!product) throw new HttpError(404, "Producto no disponible.");
  if (product.stock !== null && product.stock < quantity) throw new HttpError(409, product.stock === 0 ? "Agotado." : `Solo quedan ${product.stock}.`);

  if (!env.STRIPE_SECRET_KEY) {
    if (product.external_url) return json({ url: product.external_url, external: true });
    throw new HttpError(503, "La compra online se activará muy pronto.");
  }

  const origin = new URL(request.url).origin;
  const listener = await readListener(env, request);
  const amount = product.price_cents * quantity;
  const commission = Math.round(amount * commissionPercent(env) / 100);
  const session = await stripeRequest(env, "checkout/sessions", {
    mode: "payment",
    success_url: `${origin}/tienda.html?pedido=ok`,
    cancel_url: `${origin}/tienda.html?pedido=cancelado`,
    customer_email: listener?.email,
    shipping_address_collection: { allowed_countries: SHIPPING_COUNTRIES },
    phone_number_collection: { enabled: true },
    expires_at: Math.floor(Date.now() / 1000) + 1800,
    line_items: [{
      quantity,
      price_data: {
        currency: product.currency,
        unit_amount: product.price_cents,
        product_data: { name: `${product.title} · ${product.band}`, description: product.description || undefined }
      }
    }],
    metadata: { product_id: product.id, band_id: product.band_id, quantity }
  });
  await env.GROOVECAVE_DB.prepare(`
    INSERT INTO orders (product_id, band_id, listener_id, quantity, amount_cents, commission_cents, currency, stripe_session_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(product.id, product.band_id, listener?.id ?? null, quantity, amount, commission, product.currency, session.id).run();
  return json({ url: session.url });
});
