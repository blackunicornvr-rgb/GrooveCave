// GET /sitemap.xml — portada, tienda, páginas legales y el perfil de cada banda aprobada.
const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]);

export const onRequestGet = async ({ request, env }) => {
  const origin = new URL(request.url).origin;
  const urls = [
    { loc: "/", priority: "1.0", changefreq: "daily" },
    { loc: "/buscar", priority: "0.6", changefreq: "daily" },
    { loc: "/concursos", priority: "0.7", changefreq: "daily" },
    { loc: "/para-bandas", priority: "0.7", changefreq: "monthly" },
    { loc: "/tienda", priority: "0.8", changefreq: "daily" },
    ...["aviso-legal", "privacidad", "cookies", "condiciones-venta", "bases-concursos"].map((page) => ({ loc: `/legal/${page}.html`, priority: "0.2", changefreq: "yearly" }))
  ];
  if (env.GROOVECAVE_DB) {
    try {
      const { results } = await env.GROOVECAVE_DB.prepare(
        "SELECT slug, COALESCE(updated_at, reviewed_at, created_at) AS updated FROM bands WHERE status = 'approved' ORDER BY id LIMIT 45000"
      ).all();
      results.forEach((band) => urls.push({ loc: `/bandas/${encodeURIComponent(band.slug)}`, lastmod: String(band.updated || "").slice(0, 10), priority: "0.7", changefreq: "weekly" }));
    } catch (error) {
      console.error("sitemap bands failed", error);
    }
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(origin + u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ""}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
};
