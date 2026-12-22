import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const hwid = new URL(req.url).searchParams.get("hwid");
  if (!hwid) return bad("hwid requis");
  const { data } = await db.from("orders").select("*").eq("hwid", hwid).order("created_at", { ascending: false }).limit(30);
  return json({ ok: true, orders: (data || []).map(o => ({ id: o.id, plan_name: o.plan_name, amount: o.amount ? o.amount.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g," ") + " FCFA" : "", payment_method: o.payment_method, status: o.status, admin_note: o.admin_note || "", created: new Date(o.created_at).toLocaleString("fr-FR") })) });
}
