// Authentification des revendeurs : mot de passe haché (bcrypt) + jeton HMAC signé.
import crypto from "crypto";
import bcrypt from "bcryptjs";

const SECRET = process.env.RESELLER_JWT_SECRET || "dev-secret-change-me";
const b64u = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uJson = (o) => b64u(JSON.stringify(o));
const fromB64u = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Buffer.from(s, "base64"); };

export async function hashPassword(pw) { return bcrypt.hash(String(pw), 10); }
export async function verifyPassword(pw, hash) { if (!hash) return false; try { return await bcrypt.compare(String(pw), hash); } catch { return false; } }

export function signToken(payload, days = 7) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + days * 86400 };
  const head = b64uJson({ alg: "HS256", typ: "JWT" });
  const data = head + "." + b64uJson(body);
  const sig = b64u(crypto.createHmac("sha256", SECRET).update(data).digest());
  return data + "." + sig;
}
export function verifyToken(token) {
  try {
    const [h, p, s] = String(token).split(".");
    if (!h || !p || !s) return null;
    const expect = b64u(crypto.createHmac("sha256", SECRET).update(h + "." + p).digest());
    if (!crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expect))) return null;
    const body = JSON.parse(fromB64u(p).toString());
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch { return null; }
}
export function bearer(req) {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}
