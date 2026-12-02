// Envío de emails con Resend (https://resend.com). Es opcional: si no están RESEND_API_KEY y MAIL_FROM,
// emailEnabled() es false y la app sigue funcionando (el panel muestra la información para enviarla a mano).

export const emailEnabled = (env) => Boolean(env.RESEND_API_KEY && env.MAIL_FROM);

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Plantilla sencilla y legible en cualquier cliente de correo.
const layout = (title, paragraphs, button) => `<!DOCTYPE html><html lang="es"><body style="margin:0;background:#0b0d10;font-family:Arial,Helvetica,sans-serif;color:#f2efe8">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<p style="font-size:20px;font-weight:bold;margin:0 0 24px">🦇 GrooveCave</p>
<h1 style="font-size:22px;margin:0 0 16px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.6;margin:0 0 14px">${p}</p>`).join("")}
${button ? `<p style="margin:24px 0"><a href="${esc(button.href)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#d9b26d;color:#17130d;font-weight:bold;text-decoration:none">${esc(button.text)}</a></p>` : ""}
<p style="font-size:12px;color:#9a968e;margin-top:32px">Recibes este email por tu actividad en GrooveCave. Si no esperabas este mensaje, puedes ignorarlo.</p>
</div></body></html>`;

// Devuelve true si se envió. Nunca lanza: un fallo de email no debe romper la acción principal.
export const sendEmail = async (env, { to, subject, title, paragraphs, button, text }) => {
  if (!emailEnabled(env) || !to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html: layout(title, paragraphs, button), text }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) console.error("email failed", response.status, await response.text().catch(() => ""));
    return response.ok;
  } catch (error) {
    console.error("email failed", error);
    return false;
  }
};

export { esc as escapeHtml };
