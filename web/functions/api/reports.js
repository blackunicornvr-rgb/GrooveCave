import { HttpError, email as validEmail, handle, intId, json, rateLimit, readJsonBody, str, verifyTurnstile } from "../_shared/lib.js";
import { readListener } from "../_shared/accounts.js";
import { emailEnabled, escapeHtml, sendEmail } from "../_shared/email.js";
import { REPORT_REASONS, REPORT_TARGETS } from "../_shared/reports.js";

// POST /api/reports { type, id, reason, details?, name?, email?, turnstileToken? }
// Cualquiera puede denunciar una canción, banda, producto o canción IA publicados.
// Con sesión de oyente no hace falta la comprobación anti-spam. Para derechos de autor se exige un email de contacto.
export const onRequestPost = handle(async ({ request, env }) => {
  const data = await readJsonBody(request, 8000);
  const target = REPORT_TARGETS[data.type];
  if (!target) throw new HttpError(400, "Tipo de contenido no válido.");
  const targetId = intId(data.id, "El contenido");
  if (!REPORT_REASONS[data.reason]) throw new HttpError(400, "Elige un motivo.");
  const details = str(data.details, { max: 2000, field: "La explicación" }) || null;
  if (["copyright", "other", "illegal"].includes(data.reason) && (!details || details.length < 10)) {
    throw new HttpError(400, "Explica brevemente el motivo (mínimo 10 caracteres).");
  }
  const name = str(data.name, { max: 100, field: "El nombre" }) || null;
  const rawEmail = typeof data.email === "string" ? data.email.trim() : "";
  if (data.reason === "copyright" && !rawEmail) throw new HttpError(400, "Para denunciar derechos de autor indica un email de contacto.");
  const contact = rawEmail ? validEmail(rawEmail) : null;

  const listener = await readListener(env, request);
  if (!listener) await verifyTurnstile(env, request, data.turnstileToken);
  await rateLimit(env, request, "report", 10, "-1 hour");

  const item = await env.GROOVECAVE_DB.prepare(target.lookup).bind(targetId).first();
  if (!item) throw new HttpError(404, "Ese contenido ya no está publicado.");

  const result = await env.GROOVECAVE_DB.prepare(
    "INSERT INTO reports (target_type, target_id, reason, details, reporter_name, reporter_email, listener_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(data.type, targetId, data.reason, details, name, contact || listener?.email || null, listener?.id ?? null).run();

  // Aviso al titular (opcional): ADMIN_EMAIL + Resend configurado.
  if (env.ADMIN_EMAIL && emailEnabled(env)) {
    const origin = new URL(request.url).origin;
    await sendEmail(env, {
      to: env.ADMIN_EMAIL,
      subject: `Nueva denuncia: ${target.label.toLowerCase()} «${item.name}»`,
      title: "Nueva denuncia en GrooveCave",
      paragraphs: [
        `<strong>${escapeHtml(target.label)}:</strong> ${escapeHtml(item.name)}${item.band && item.band !== item.name ? ` · ${escapeHtml(item.band)}` : ""}`,
        `<strong>Motivo:</strong> ${escapeHtml(REPORT_REASONS[data.reason])}`,
        details ? escapeHtml(details) : "",
        "Revísala en el panel de administración, apartado «Denuncias»."
      ].filter(Boolean),
      button: { href: `${origin}/admin.html`, text: "Abrir el panel" },
      text: `Nueva denuncia (${REPORT_REASONS[data.reason]}) sobre ${target.label.toLowerCase()} «${item.name}». Revísala en ${origin}/admin.html`
    });
  }
  return json({ ok: true, id: result.meta?.last_row_id }, 201);
});
