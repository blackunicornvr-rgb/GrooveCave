// Entradas para conciertos: conciertos que publican las bandas, aforo, códigos de entrada y QR.
// Este archivo no exporta handlers onRequest*, así que no genera ninguna ruta pública.
import { HttpError, optionalUrl, str } from "./lib.js";
import { commissionPercent } from "./shop.js";
import qrcode from "./vendor/qrcode.mjs";

export const MAX_TICKETS_PER_ORDER = 6;
// Una reserva sin pagar ocupa plaza mientras la sesión de Stripe sigue abierta (caduca a los 30 minutos).
export const RESERVATION_MINUTES = 31;

// Comisión de GrooveCave sobre las entradas: la paga la banda (se descuenta de lo que se le transfiere).
// Por defecto 5 %; se cambia con TICKET_COMMISSION_PERCENT sin tocar la de la tienda (COMMISSION_PERCENT).
export const DEFAULT_TICKET_COMMISSION = 5;
export const ticketCommissionPercent = (env) =>
  commissionPercent({ COMMISSION_PERCENT: env.TICKET_COMMISSION_PERCENT ?? DEFAULT_TICKET_COMMISSION });

// Fechas: el navegador envía la hora en ISO (UTC) y se guarda como 'AAAA-MM-DD HH:MM:SS' en UTC.
export const toSqlUtc = (value, field = "la fecha") => {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `Revisa ${field}.`);
  return date.toISOString().slice(0, 19).replace("T", " ");
};
export const nowSql = (offsetMinutes = 0) => new Date(Date.now() + offsetMinutes * 60_000).toISOString().slice(0, 19).replace("T", " ");

export const fmtEventDate = (value, { withYear = true } = {}) => {
  const date = new Date(`${String(value).replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-ES", {
    weekday: "long", day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}),
    hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid"
  });
};

// Valida los campos de un concierto enviados desde el portal de banda.
export const eventFields = (data) => {
  const price = Math.round(Number(String(data.price ?? "").replace(",", ".")) * 100);
  if (!Number.isInteger(price) || price < 100 || price > 50000) throw new HttpError(400, "El precio de la entrada debe estar entre 1 € y 500 €.");
  const capacity = Number(data.capacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 5000) throw new HttpError(400, "El aforo debe estar entre 1 y 5.000 entradas.");
  const startsAt = toSqlUtc(data.startsAt, "la fecha y hora del concierto");
  if (startsAt < nowSql(60)) throw new HttpError(400, "El concierto debe ser al menos dentro de una hora.");
  if (startsAt > nowSql(60 * 24 * 550)) throw new HttpError(400, "Solo se pueden publicar conciertos de los próximos 18 meses.");
  return {
    title: str(data.title, { min: 1, max: 120, field: "el nombre del concierto" }),
    description: str(data.description, { max: 2000, field: "la descripción" }) || null,
    venue: str(data.venue, { min: 1, max: 120, field: "la sala" }),
    city: str(data.city, { min: 1, max: 80, field: "la ciudad" }),
    address: str(data.address, { max: 200, field: "la dirección" }) || null,
    startsAt,
    price,
    capacity,
    externalUrl: optionalUrl(data.externalUrl, "el enlace de venta externo")
  };
};

// Plazas ocupadas: entradas pagadas más reservas que aún pueden pagarse.
export const SOLD_SQL = `COALESCE((SELECT SUM(o.quantity) FROM ticket_orders o WHERE o.event_id = e.id AND (o.status = 'paid'
  OR (o.status = 'pending' AND o.created_at >= datetime('now', '-${RESERVATION_MINUTES} minutes')))), 0)`;

export const publicEvent = (row) => {
  const remaining = Math.max(0, Number(row.capacity) - Number(row.sold || 0));
  return {
    id: row.id, title: row.title, description: row.description, venue: row.venue, city: row.city, address: row.address,
    starts_at: row.starts_at, price_cents: row.price_cents, currency: row.currency, external_url: row.external_url,
    band: row.band, band_slug: row.band_slug, photoUrl: row.photo_key ? `/api/images/${row.photo_key.replace(/^images\//, "")}` : null,
    remaining, soldOut: remaining === 0, lowStock: remaining > 0 && remaining <= 10
  };
};

// Próximos conciertos visibles (de todas las bandas o de una). Se muestran hasta 6 horas después de empezar.
export const upcomingEvents = async (env, { bandSlug, bandId, limit = 100 } = {}) => {
  const filters = [];
  const binds = [];
  if (bandSlug) { filters.push("b.slug = ?"); binds.push(String(bandSlug).slice(0, 80)); }
  if (bandId) { filters.push("b.id = ?"); binds.push(bandId); }
  const { results } = await env.GROOVECAVE_DB.prepare(`
    SELECT e.*, b.name AS band, b.slug AS band_slug, b.photo_key, ${SOLD_SQL} AS sold
    FROM events e JOIN bands b ON b.id = e.band_id
    WHERE e.status = 'active' AND b.status = 'approved' AND e.starts_at >= datetime('now', '-6 hours')
    ${filters.map((f) => `AND ${f}`).join(" ")}
    ORDER BY e.starts_at LIMIT ${Number(limit) || 100}
  `).bind(...binds).all();
  return results.map(publicEvent);
};

// --- Códigos de entrada -------------------------------------------------------
// 12 caracteres en base32 de Crockford (sin I, L, O, U): ~60 bits, fáciles de dictar o teclear en la puerta.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const newTicketCode = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => ALPHABET[b % 32]).join("");
export const normalizeCode = (value) => {
  const raw = String(value || "").trim();
  // Acepta la URL completa del QR o el código escrito a mano (con o sin guiones).
  const fromUrl = raw.match(/\/entradas\/([A-Za-z0-9-]+)/);
  const code = (fromUrl ? fromUrl[1] : raw).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code) ? code : null;
};
export const formatCode = (code) => String(code).replace(/(.{4})(?=.)/g, "$1-");
export const ticketUrl = (origin, code) => `${origin}/entradas/${code}`;

// QR en SVG (sin JavaScript en el navegador). Nivel M: se lee bien en pantallas con brillo bajo.
export const qrSvg = (text, { cell = 6, margin = 4 } = {}) => {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + margin * 2) * cell;
  let path = "";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) path += `M${(c + margin) * cell} ${(r + margin) * cell}h${cell}v${cell}h-${cell}z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Código QR de la entrada" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
};

// Crea las entradas de un pedido pagado (idempotente: si ya existen, no crea más).
export const issueTickets = async (env, order) => {
  const db = env.GROOVECAVE_DB;
  const existing = await db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE order_id = ?").bind(order.id).first();
  const missing = order.quantity - Number(existing?.n || 0);
  for (let i = 0; i < missing; i++) {
    // Reintenta si, por casualidad, el código ya existe.
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await db.prepare("INSERT OR IGNORE INTO tickets (order_id, event_id, code) VALUES (?, ?, ?)")
        .bind(order.id, order.event_id, newTicketCode()).run();
      if (result.meta?.changes) break;
    }
  }
  const { results } = await db.prepare("SELECT * FROM tickets WHERE order_id = ? ORDER BY id").bind(order.id).all();
  return results;
};

export const TICKET_STATUS_TEXT = { valid: "Válida", used: "Ya usada", void: "Anulada" };
