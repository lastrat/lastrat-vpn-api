import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { verifyToken, bearer } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const t = verifyToken(bearer(req)); if (!t) return bad("Non authentifié", 401);
  // Isolation : UNIQUEMENT les configs de ce revendeur.
  const { data } = await db.from("configs").select("*").eq("reseller_id", t.rid).order("created_at", { ascending: false });
  const rows = (data || []).map(c => ({ id: c.id, code: c.code, name: c.client_name, hwid: c.hwid, plan: c.plan_name, gb: c.gb, used_bytes: Number(c.used_bytes || 0), state: c.state, expires_at: c.expires_at }));
  return json({ ok: true, clients: rows });
}
