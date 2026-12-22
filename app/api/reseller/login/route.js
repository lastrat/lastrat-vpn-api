import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { verifyPassword, signToken } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const username = String(body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!username || !password) return bad("Identifiant et mot de passe requis");
  const { data: r } = await db.from("resellers").select("*").eq("username", username).maybeSingle();
  if (!r || !r.active) { await verifyPassword(password, "$2a$10$0000000000000000000000000000000000000000000000000000"); return bad("Identifiants invalides", 401); }
  const ok = await verifyPassword(password, r.password_hash);
  if (!ok) return bad("Identifiants invalides", 401);
  const token = signToken({ rid: r.id, name: r.name });
  return json({ ok: true, token, reseller: { id: r.id, name: r.name } });
}
