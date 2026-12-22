// Création / mise à jour d'un revendeur par l'admin. Protégé par un secret d'en-tête (x-admin-key).
import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { hashPassword } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  const key = req.headers.get("x-admin-key") || "";
  if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) return bad("Non autorisé", 401);
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const username = String(body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  const name = String(body.name || username);
  if (!username || password.length < 6) return bad("Identifiant requis et mot de passe d'au moins 6 caractères");
  const password_hash = await hashPassword(password);
  const patch = { name, credit_gb: Number(body.credit_gb || 0), max_codes: parseInt(body.max_codes) || 0, active: true, password_hash };
  const { data: existing } = await db.from("resellers").select("id").eq("username", username).maybeSingle();
  if (existing) { await db.from("resellers").update(patch).eq("id", existing.id); return json({ ok: true, id: existing.id, updated: true }); }
  const { data: row } = await db.from("resellers").insert({ username, ...patch }).select("id").single();
  return json({ ok: true, id: row.id, created: true });
}
