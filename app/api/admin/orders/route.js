import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const status = new URL(req.url).searchParams.get("status");
  let q = db.from("orders").select("id,hwid,device_label,plan_name,amount,payment_method,sender_phone,status,admin_note,created_at").order("created_at", { ascending: false }).limit(200);
  if (status) q = q.eq("status", status);
  const { data } = await q;
  return json({ ok: true, items: data || [] });
}
// PATCH { id, action: approve|reject, note? }
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  const status = b.action === "approve" ? "approved" : b.action === "reject" ? "rejected" : null;
  if (!status) return bad("Action inconnue");
  await db.from("orders").update({ status, admin_note: b.note || null }).eq("id", b.id);
  return json({ ok: true, status });
}
