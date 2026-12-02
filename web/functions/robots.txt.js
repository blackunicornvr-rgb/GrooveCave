// GET /robots.txt — se genera aquí para poder indicar la URL absoluta del sitemap.
export const onRequestGet = ({ request }) => {
  const origin = new URL(request.url).origin;
  return new Response(`User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin.html
Disallow: /banda.html
Disallow: /cuenta.html

Sitemap: ${origin}/sitemap.xml
`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
};
