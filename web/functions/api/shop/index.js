import { handle, json } from "../../_shared/lib.js";
import { publicProduct } from "../../_shared/shop.js";

// GET /api/shop?band=<slug> — productos a la venta (de todas las bandas o de una).
export const onRequestGet = handle(async ({ request, env }) => {
  const slug = new URL(request.url).searchParams.get("band");
  const statement = env.GROOVECAVE_DB.prepare(`
    SELECT p.id, p.title, p.description, p.price_cents, p.currency, p.image_key, p.stock, p.external_url,
           b.name AS band, b.slug AS band_slug
    FROM products p JOIN bands b ON b.id = p.band_id
    WHERE p.status = 'active' AND b.status = 'approved' ${slug ? "AND b.slug = ?" : ""}
    ORDER BY p.created_at DESC LIMIT 200
  `);
  const { results } = await (slug ? statement.bind(slug.slice(0, 80)) : statement).all();
  return json({
    products: results.map((row) => ({ ...publicProduct(row), soldOut: row.stock === 0 })),
    checkout: Boolean(env.STRIPE_SECRET_KEY)
  });
});
