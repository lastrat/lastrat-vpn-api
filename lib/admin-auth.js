// Authentification de l'administrateur (compte unique défini par variables d'environnement).
// ADMIN_USER + ADMIN_PASSWORD (ou ADMIN_PASSWORD_HASH bcrypt, prioritaire).
import crypto from "crypto";
import bcrypt from "bcryptjs";

const SECRET = process.env.ADMIN_JWT_SECRET || process.env.RESELLER_JWT_SECRET || "dev-secret-change-me";
const b64u = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uJson = (o) => b64u(JSON.stringify(o));
const fromB64u = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Buffer.from(s, "base64"); };

const safeEq = (a, b) => {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  if (ba.length !== bb.length) { crypto.timingSafeEqual(ba, ba); return false; }
  return crypto.timingSafeEqual(ba, bb);
};

// Vérifie le couple identifiant/mot de passe contre l'environnement.
export async function checkAdmin(username, password) {
  const U = process.env.ADMIN_USER;
  const P = process.env.ADMIN_PASSWORD;
  const H = process.env.ADMIN_PASSWORD_HASH;
  if (!U || (!P && !H)) return { ok: false, error: "ADMIN_USER / ADMIN_PASSWORD non configurés sur le serveur" };
  const uOk = safeEq(String(username || "").trim().toLowerCase(), String(U).trim().toLowerCase());
  let pOk;
  if (H) { try { pOk = await bcrypt.compare(String(password || ""), H); } catch { pOk = false; } }
  else { pOk = safeEq(String(password || ""), String(P)); }
  // On évalue toujours les deux pour limiter l'oracle temporel.
  return { ok: uOk && pOk, error: "Identifiants invalides" };
}

export function signAdmin(days = 1) {
  const body = { role: "admin", exp: Math.floor(Date.now() / 1000) + days * 86400 };
  const data = b64uJson({ alg: "HS256", typ: "JWT" }) + "." + b64uJson(body);
  const sig = b64u(crypto.createHmac("sha256", SECRET).update(data).digest());
  return data + "." + sig;
}

export function verifyAdmin(token) {
  try {
    const [h, p, s] = String(token).split(".");
    if (!h || !p || !s) return null;
    const expect = b64u(crypto.createHmac("sha256", SECRET).update(h + "." + p).digest());
    if (!safeEq(s, expect)) return null;
    const body = JSON.parse(fromB64u(p).toString());
    if (body.role !== "admin") return null;
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch { return null; }
}

export function bearer(req) {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

// Garde d'accès : renvoie null si OK, sinon une Response d'erreur.
export function adminGuard(req, bad) {
  const t = verifyAdmin(bearer(req));
  if (!t) return bad("Non authentifié", 401);
  return null;
}
