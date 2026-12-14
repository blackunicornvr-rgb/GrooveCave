import { HttpError, rateLimit } from "../_shared/lib.js";
import { escapeHtml as esc } from "../_shared/email.js";
import { formatPrice } from "../_shared/shop.js";
import { TICKET_STATUS_TEXT, fmtEventDate, formatCode, normalizeCode, qrSvg, ticketUrl } from "../_shared/tickets.js";

// GET /entradas/<código>          → una entrada con su QR (es lo que se enseña en la puerta)
// GET /entradas/pedido/<cs_…>     → todas las entradas de una compra (Stripe vuelve aquí tras pagar)
// Las páginas se generan en el servidor y no llevan JavaScript: se pueden guardar o hacer captura.

const CSP = "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const page = (title, body, { status = 200, refresh } = {}) => new Response(`<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="robots" content="noindex, nofollow" />${refresh ? `<meta http-equiv="refresh" content="${refresh}" />` : ""}
<title>${esc(title)} | GrooveCave</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&family=Inter:wght@400;600;800&display=swap" rel="stylesheet" />
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: radial-gradient(120% 80% at 50% 0%, #2a1d12, #0e0c0a 70%); color: #f4ede2; font: 16px/1.5 Inter, system-ui, sans-serif; }
  main { max-width: 460px; margin: 0 auto; padding: 24px 16px 48px; }
  a { color: #f3c776; }
  .brand { font-weight: 800; text-decoration: none; color: #f4ede2; display: inline-block; margin-bottom: 18px; }
  .ticket { background: linear-gradient(160deg, #2b2017, #1a1410); border: 1px solid rgba(243,199,118,.25); border-radius: 22px; overflow: hidden; margin-bottom: 22px; box-shadow: 0 18px 50px rgba(0,0,0,.45); }
  .ticket-head { padding: 20px 22px 16px; }
  .kicker { text-transform: uppercase; letter-spacing: .12em; font-size: .72rem; font-weight: 800; color: #f3c776; margin: 0 0 6px; }
  h1, h2 { font-family: "Bricolage Grotesque", Inter, sans-serif; margin: 0 0 6px; line-height: 1.1; }
  h1 { font-size: 1.9rem; } h2 { font-size: 1.5rem; }
  .meta { color: #cfc4b4; margin: 2px 0; }
  .stub { border-top: 2px dashed rgba(243,199,118,.3); padding: 18px 22px 22px; text-align: center; }
  .qr svg { width: 100%; max-width: 280px; height: auto; border-radius: 12px; display: block; margin: 0 auto; }
  .code { font: 800 1.35rem/1 ui-monospace, Menlo, monospace; letter-spacing: .08em; margin: 14px 0 4px; }
  .status { display: inline-block; padding: 4px 12px; border-radius: 999px; font-weight: 800; font-size: .85rem; background: #2f5d50; color: #d7f5e6; }
  .status.used { background: #4f4320; color: #f6e7b5; } .status.void { background: #7a2e3a; color: #ffd9df; }
  .void .qr { opacity: .18; filter: grayscale(1); }
  .note { color: #a99f90; font-size: .88rem; }
  .button { display: inline-block; padding: 12px 20px; border-radius: 999px; background: #f3c776; color: #1a130b; font-weight: 800; text-decoration: none; }
</style></head>
<body><main><a class="brand" href="/">🦇 GrooveCave</a>${body}</main></body></html>`, {
  status,
  headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": CSP
  }
});

const notFound = () => page("Entrada no encontrada", `<h1>Entrada no encontrada</h1><p>Revisa el enlace del email. Si el problema sigue, escríbenos indicando el email con el que compraste.</p><p><a class="button" href="/conciertos">Ver conciertos</a></p>`, { status: 404 });

const TICKET_SQL = `SELECT t.code, t.status, t.checked_in_at, o.buyer_name, o.status AS order_status, o.stripe_session_id,
  e.title, e.venue, e.city, e.address, e.starts_at, e.status AS event_status, b.name AS band
  FROM tickets t JOIN ticket_orders o ON o.id = t.order_id JOIN events e ON e.id = t.event_id JOIN bands b ON b.id = e.band_id`;

const ticketCard = (origin, t, index, total) => {
  const status = t.event_status === "cancelled" || t.order_status === "refunded" ? "void" : t.status;
  const label = t.event_status === "cancelled" ? "Concierto cancelado" : status === "used" ? `Ya usada${t.checked_in_at ? ` · ${fmtEventDate(t.checked_in_at, { withYear: false })}` : ""}` : TICKET_STATUS_TEXT[status];
  return `<article class="ticket${status === "void" ? " void" : ""}">
  <div class="ticket-head">
    <p class="kicker">Entrada${total > 1 ? ` ${index + 1} de ${total}` : ""}</p>
    <h2>${esc(t.band)}</h2>
    <p class="meta"><strong>${esc(t.title)}</strong></p>
    <p class="meta">${esc(fmtEventDate(t.starts_at))}</p>
    <p class="meta">${esc(t.venue)} · ${esc(t.city)}${t.address ? ` · ${esc(t.address)}` : ""}</p>
    ${t.buyer_name ? `<p class="meta">A nombre de ${esc(t.buyer_name)}</p>` : ""}
  </div>
  <div class="stub">
    <div class="qr">${qrSvg(ticketUrl(origin, t.code))}</div>
    <p class="code">${esc(formatCode(t.code))}</p>
    <span class="status ${status}">${esc(label)}</span>
    ${total > 1 ? `<p class="note"><a href="/entradas/${esc(t.code)}">Abrir solo esta entrada</a> para enviársela a quien te acompañe.</p>` : ""}
  </div>
</article>`;
};

export const onRequestGet = async ({ request, env, params }) => {
  try {
    if (!env.GROOVECAVE_DB) throw new HttpError(503, "");
    await rateLimit(env, request, "ticket_page", 120, "-10 minutes");
    const origin = new URL(request.url).origin;
    const segments = (Array.isArray(params.path) ? params.path : [params.path]).filter(Boolean);
    const db = env.GROOVECAVE_DB;

    if (segments[0] === "pedido" && segments.length === 2) {
      const sessionId = String(segments[1]);
      if (!/^cs_[A-Za-z0-9_]{4,250}$/.test(sessionId)) return notFound();
      const order = await db.prepare(`SELECT o.*, e.title, b.name AS band FROM ticket_orders o JOIN events e ON e.id = o.event_id
        JOIN bands b ON b.id = o.band_id WHERE o.stripe_session_id = ?`).bind(sessionId).first();
      if (!order) return notFound();
      if (order.status === "pending") {
        return page("Confirmando tu pago", `<h1>Confirmando tu pago…</h1><p>Estamos esperando la confirmación del banco. Esta página se actualiza sola en unos segundos.</p><p class="note">También te enviaremos las entradas por email.</p>`, { refresh: 4 });
      }
      if (order.status === "cancelled") return page("Pago no completado", `<h1>El pago no se completó</h1><p>No se ha cobrado nada y las plazas se han liberado.</p><p><a class="button" href="/conciertos">Volver a los conciertos</a></p>`);
      const { results: tickets } = await db.prepare(`${TICKET_SQL} WHERE t.order_id = ? ORDER BY t.id`).bind(order.id).all();
      const intro = order.status === "refunded"
        ? `<h1>Pedido reembolsado</h1><p>El concierto se canceló y te devolvimos ${esc(formatPrice(order.amount_cents, order.currency))}.</p>`
        : `<p class="kicker">¡Compra completada!</p><h1>Tus entradas</h1><p>${order.buyer_email ? `También te las hemos enviado a <strong>${esc(order.buyer_email)}</strong>. ` : ""}Guarda esta página o haz una captura: en la puerta escanearán el código QR.</p>`;
      return page(`Entradas · ${order.band}`, intro + tickets.map((t, i) => ticketCard(origin, t, i, tickets.length)).join(""));
    }

    if (segments.length !== 1) return notFound();
    const code = normalizeCode(segments[0]);
    if (!code) return notFound();
    const ticket = await db.prepare(`${TICKET_SQL} WHERE t.code = ?`).bind(code).first();
    if (!ticket) return notFound();
    return page(`Entrada · ${ticket.band}`, ticketCard(origin, ticket, 0, 1) + `<p class="note">Enseña este código QR en la puerta. Cada entrada vale para una persona y una sola vez: no la publiques en redes.</p>`);
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) return page("Demasiadas peticiones", "<h1>Demasiadas peticiones</h1><p>Espera unos minutos y vuelve a intentarlo.</p>", { status: 429 });
    console.error("ticket page failed", error);
    return page("Error", "<h1>No se pudo cargar la entrada</h1><p>Inténtalo de nuevo en unos minutos.</p>", { status: 500 });
  }
};
