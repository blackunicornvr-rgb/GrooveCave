// Cuentas de oyente: contraseñas con PBKDF2-SHA256 y sesiones con cookie HttpOnly.
import { HttpError, randomToken, safeEqual, sha256 } from "./lib.js";

export const SESSION_COOKIE = "gc_session";
const SESSION_DAYS = 30;
// Cloudflare Workers admite como máximo 100.000 iteraciones de PBKDF2.
const PBKDF2_ITERATIONS = 100_000;

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const hashPassword = async (password, saltHex = randomToken(16)) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((byte) => parseInt(byte, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return { hash: hex(bits), salt: saltHex };
};

export const verifyPassword = async (password, listener) => {
  const { hash } = await hashPassword(password, listener.password_salt);
  return safeEqual(hash, listener.password_hash);
};

export const validPassword = (password) => {
  if (typeof password !== "string" || password.length < 8 || password.length > 200) {
    throw new HttpError(400, "La contraseña debe tener entre 8 y 200 caracteres.");
  }
  return password;
};

export const sessionCookie = (token, maxAge = SESSION_DAYS * 86_400) =>
  `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

export const createSession = async (env, listenerId) => {
  const token = randomToken(32);
  await env.GROOVECAVE_DB.prepare(
    `INSERT INTO listener_sessions (token_hash, listener_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`
  ).bind(await sha256(token), listenerId).run();
  await env.GROOVECAVE_DB.prepare("UPDATE listeners SET last_login_at = datetime('now') WHERE id = ?").bind(listenerId).run();
  // Limpieza ocasional de sesiones caducadas.
  if (Math.random() < 0.05) await env.GROOVECAVE_DB.prepare("DELETE FROM listener_sessions WHERE expires_at < datetime('now')").run();
  return token;
};

export const sessionToken = (request) => {
  const match = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)gc_session=([a-f0-9]{64})/);
  return match ? match[1] : null;
};

export const readListener = async (env, request) => {
  const token = sessionToken(request);
  if (!token) return null;
  return env.GROOVECAVE_DB.prepare(`
    SELECT l.id, l.email, l.display_name FROM listener_sessions s JOIN listeners l ON l.id = s.listener_id
    WHERE s.token_hash = ? AND s.expires_at > datetime('now')
  `).bind(await sha256(token)).first();
};

export const requireListener = async (env, request) => {
  const listener = await readListener(env, request);
  if (!listener) throw new HttpError(401, "Inicia sesión para continuar.");
  return listener;
};

// Crea un enlace para restablecer la contraseña (válido 1 hora). Lo usan /forgot y el panel de admin.
export const createResetLink = async (env, origin, listenerId) => {
  const token = randomToken(32);
  await env.GROOVECAVE_DB.batch([
    env.GROOVECAVE_DB.prepare("DELETE FROM password_resets WHERE listener_id = ? OR expires_at < datetime('now')").bind(listenerId),
    env.GROOVECAVE_DB.prepare("INSERT INTO password_resets (token_hash, listener_id, expires_at) VALUES (?, ?, datetime('now', '+1 hour'))")
      .bind(await sha256(token), listenerId)
  ]);
  return `${origin}/cuenta.html?reset=${token}`;
};
