// Tienda de merchandising: utilidades de Stripe (sin SDK, con fetch) y de productos.
import { HttpError, hmac, safeEqual } from "./lib.js";

export const commissionPercent = (env) => {
  const value = Number(env.COMMISSION_PERCENT ?? 10);
  return Number.isFinite(value) && value >= 0 && value <= 50 ? value : 10;
};

export const SHIPPING_COUNTRIES = ["ES", "PT", "FR", "IT", "DE", "NL", "BE", "IE", "AT", "LU"];

export const formatPrice = (cents, currency = "eur") =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

export const productImageUrl = (key) => (key ? `/api/images/${key.replace(/^images\//, "")}` : null);

export const publicProduct = ({ image_key: key, ...product }) => ({ ...product, imageUrl: productImageUrl(key) });

// Codifica objetos anidados al formato application/x-www-form-urlencoded que usa la API de Stripe.
const encode = (data, prefix = "", out = new URLSearchParams()) => {
  Object.entries(data).forEach(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined || value === null) return;
    if (typeof value === "object") encode(value, name, out);
    else out.append(name, String(value));
  });
  return out;
};

export const stripeRequest = async (env, path, data) => {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: encode(data)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("stripe error", body?.error?.message);
    throw new HttpError(502, "No se pudo iniciar el pago. Inténtalo de nuevo en unos minutos.");
  }
  return body;
};

// Verifica la firma de los webhooks de Stripe (cabecera Stripe-Signature: t=…,v1=…).
export const verifyStripeSignature = async (env, payload, header, toleranceSeconds = 300) => {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, "Webhook no configurado.");
  let timestamp = 0;
  const signatures = [];
  String(header || "").split(",").forEach((part) => {
    const [key, value] = part.trim().split("=");
    if (key === "t") timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  });
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) throw new HttpError(400, "Firma caducada.");
  const expected = await hmac(env.STRIPE_WEBHOOK_SECRET, `${timestamp}.${payload}`);
  const valid = signatures.some((signature) => safeEqual(signature, expected));
  if (!valid) throw new HttpError(400, "Firma no válida.");
};
