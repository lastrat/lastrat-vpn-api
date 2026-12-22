import { db } from "../../../lib/supabase.js";
import { json, bad } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  const planId = body.plan_id;
  const method = String(body.payment_method || "").toUpperCase();
  if (!hwid || !planId || !["OM", "MOMO"].includes(method)) return bad("Paramètres manquants");
  const { data: plan } = await db.from("plans").select("*").eq("id", planId).maybeSingle();
  if (!plan) return bad("Forfait introuvable");
  const { data, error } = await db.from("orders").insert({
    hwid, plan_id: plan.id, plan_name: plan.name, amount: plan.price,
    payment_method: method, sender_phone: String(body.sender_phone || ""),
    proof_b64: String(body.proof_b64 || ""), status: "pending",
  }).select("id").single();
  if (error) return bad("Enregistrement impossible", 500);
  return json({ ok: true, order_id: data.id });
}
