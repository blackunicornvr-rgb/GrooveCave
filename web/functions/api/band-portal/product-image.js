import { HttpError, bandFromKey, handle, intId, json, rateLimit, readFormBody, storeImage } from "../../_shared/lib.js";
import { productImageUrl } from "../../_shared/shop.js";

// POST /api/band-portal/product-image (multipart: bandKey, productId, file) — foto de un producto (máx. 3 MB).
export const onRequestPost = handle(async ({ request, env }) => {
  await rateLimit(env, request, "product_image", 30, "-1 hour");
  const form = await readFormBody(request);
  const band = await bandFromKey(env, form.get("bandKey"));
  const product = await env.GROOVECAVE_DB.prepare("SELECT * FROM products WHERE id = ? AND band_id = ?")
    .bind(intId(form.get("productId"), "El producto"), band.id).first();
  if (!product) throw new HttpError(404, "Producto no encontrado.");
  const key = await storeImage(env, `products/${product.id}`, form.get("file"));
  await env.GROOVECAVE_DB.prepare("UPDATE products SET image_key = ?, updated_at = datetime('now') WHERE id = ?").bind(key, product.id).run();
  if (product.image_key) await env.GROOVECAVE_AUDIO.delete(product.image_key).catch(() => {});
  return json({ ok: true, imageUrl: productImageUrl(key) }, 201);
});
