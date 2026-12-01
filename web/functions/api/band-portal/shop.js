import {
  HttpError, bandFromKey, handle, intId, json, optionalUrl, rateLimit, readJsonBody, str
} from "../../_shared/lib.js";
import { commissionPercent, publicProduct } from "../../_shared/shop.js";

// POST /api/band-portal/shop { bandKey, action, … } — la banda gestiona su merchandising y sus pedidos.
//   list                                         → productos, pedidos y comisión
//   create  { title, description, price, stock, externalUrl }
//   update  { productId, title, description, price, stock, externalUrl }
//   status  { productId, status: active|hidden }
//   ship    { orderId, tracking }

const productFields = (data) => {
  const price = Math.round(Number(String(data.price ?? "").replace(",", ".")) * 100);
  if (!Number.isInteger(price) || price < 100 || price > 100000) throw new HttpError(400, "El precio debe estar entre 1 € y 1.000 €.");
  const stock = data.stock === "" || data.stock === null || data.stock === undefined ? null : Number(data.stock);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 100000)) throw new HttpError(400, "Stock no válido (déjalo vacío si es ilimitado).");
  return [
    str(data.title, { min: 1, max: 100, field: "el nombre del producto" }),
    str(data.description, { max: 1000, field: "la descripción" }) || null,
    price,
    stock,
    optionalUrl(data.externalUrl, "el enlace de compra")
  ];
};

export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "band_shop", 60, "-10 minutes");
  const data = await readJsonBody(request);
  const band = await bandFromKey(env, data.bandKey);
  const db = env.GROOVECAVE_DB;
  const own = async (productId) => {
    const product = await db.prepare("SELECT * FROM products WHERE id = ? AND band_id = ?").bind(intId(productId, "El producto"), band.id).first();
    if (!product) throw new HttpError(404, "Producto no encontrado.");
    return product;
  };

  switch (data.action) {
    case "list": {
      const [products, orders] = await Promise.all([
        db.prepare("SELECT * FROM products WHERE band_id = ? ORDER BY created_at DESC").bind(band.id).all(),
        db.prepare(`SELECT o.id, o.quantity, o.amount_cents, o.commission_cents, o.currency, o.status, o.payout_status,
                      o.buyer_name, o.buyer_email, o.shipping_address, o.tracking, o.paid_at, o.shipped_at, p.title AS product
                    FROM orders o JOIN products p ON p.id = o.product_id
                    WHERE o.band_id = ? AND o.status IN ('paid', 'shipped') ORDER BY o.paid_at DESC LIMIT 200`).bind(band.id).all()
      ]);
      return json({
        products: products.results.map(publicProduct),
        orders: orders.results.map((order) => ({ ...order, shipping_address: JSON.parse(order.shipping_address || "null") })),
        commissionPercent: commissionPercent(env),
        checkout: Boolean(env.STRIPE_SECRET_KEY)
      });
    }
    case "create": {
      const count = await db.prepare("SELECT COUNT(*) AS n FROM products WHERE band_id = ?").bind(band.id).first();
      if (Number(count.n) >= 30) throw new HttpError(409, "Máximo 30 productos por banda.");
      const result = await db.prepare(
        "INSERT INTO products (band_id, title, description, price_cents, stock, external_url) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(band.id, ...productFields(data)).run();
      return json({ ok: true, id: result.meta.last_row_id }, 201);
    }
    case "update": {
      const product = await own(data.productId);
      if (product.status === "blocked") throw new HttpError(403, "Este producto ha sido retirado por el equipo de GrooveCave.");
      await db.prepare(
        "UPDATE products SET title = ?, description = ?, price_cents = ?, stock = ?, external_url = ?, updated_at = datetime('now') WHERE id = ?"
      ).bind(...productFields(data), product.id).run();
      return json({ ok: true });
    }
    case "status": {
      const product = await own(data.productId);
      if (!["active", "hidden"].includes(data.status)) throw new HttpError(400, "Estado no válido.");
      if (product.status === "blocked") throw new HttpError(403, "Este producto ha sido retirado por el equipo de GrooveCave.");
      await db.prepare("UPDATE products SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(data.status, product.id).run();
      return json({ ok: true });
    }
    case "ship": {
      const orderId = intId(data.orderId, "El pedido");
      const tracking = str(data.tracking, { max: 200, field: "el seguimiento" }) || null;
      const result = await db.prepare(
        "UPDATE orders SET status = 'shipped', shipped_at = datetime('now'), tracking = ? WHERE id = ? AND band_id = ? AND status IN ('paid', 'shipped')"
      ).bind(tracking, orderId, band.id).run();
      if (!result.meta?.changes) throw new HttpError(404, "Pedido no encontrado.");
      return json({ ok: true });
    }
    default:
      throw new HttpError(400, "Acción no válida.");
  }
});
