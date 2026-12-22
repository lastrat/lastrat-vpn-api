import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { verifyToken, bearer } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const t = verifyToken(bearer(req)); if (!t) return bad("Non authentifié", 401);
  const { data: r } = await db.from("resellers").select("*").eq("id", t.rid).maybeSingle();
  if (!r || !r.active) return bad("Compte indisponible", 403);
  const { data: cfgs } = await db.from("configs").select("gb,used_bytes").eq("reseller_id", r.id);
  const soldGb = (cfgs || []).reduce((a, c) => a + (c.gb || 0), 0);
  const usedBytes = (cfgs || []).reduce((a, c) => a + Number(c.used_bytes || 0), 0);
  return json({ ok: true, reseller: { id: r.id, name: r.name, username: r.username, credit_gb: Number(r.credit_gb), max_codes: r.max_codes, codes_sold: r.codes_sold }, stats: { codes: (cfgs || []).length, sold_gb: soldGb, used_bytes: usedBytes } });
}
