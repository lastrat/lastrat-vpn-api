import { db } from "../../../../lib/supabase.js";
import { json, bad, mkcode } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

const COLS = "id,hwid,device_label,plan_id,plan_name,amount,payment_method,sender_phone,status,admin_note,created_at";

// GET ?status=  → liste (avec le code activé) ; GET ?proof=<id> → capture de paiement
export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const u = new URL(req.url);
  const proofId = u.searchParams.get("proof");
  if (proofId) {
    const { data } = await db.from("orders").select("id,proof_b64").eq("id", proofId).maybeSingle();
    return data ? json({ ok: true, proof: data.proof_b64 || "" }) : bad("Commande introuvable", 404);
  }
  const status = u.searchParams.get("status");
  const list = async (cols) => {
    let q = db.from("orders").select(cols).order("created_at", { ascending: false }).limit(200);
    if (status) q = q.eq("status", status);
    return q;
  };
  let r = await list(COLS + ",config_id");
  if (r.error) r = await list(COLS); // migration 006 pas encore appliquée
  const items = r.data || [];
  const ids = [...new Set(items.map(o => o.config_id).filter(Boolean))];
  const { data: cfgs } = ids.length ? await db.from("configs").select("id,code,state,expires_at").in("id", ids) : { data: [] };
  const byId = Object.fromEntries((cfgs || []).map(c => [c.id, c]));
  return json({ ok: true, items: items.map(o => ({ ...o, config: byId[o.config_id] || null })) });
}

// Crée la config du forfait, liée à l'appareil qui a passé la commande.
// L'app la reçoit automatiquement au sync suivant (elle force un sync dès qu'une commande passe "Validée").
async function activate(order) {
  let plan = null;
  if (order.plan_id) ({ data: plan } = await db.from("plans").select("*").eq("id", order.plan_id).maybeSingle());
  if (!plan && order.plan_name) ({ data: plan } = await db.from("plans").select("*").eq("name", order.plan_name).limit(1).maybeSingle());
  if (!plan) throw new Error("Forfait de la commande introuvable (supprimé ?)");
  if (!order.hwid) throw new Error("Commande sans identifiant d'appareil");
  const secs = (plan.duration_days || 0) * 86400 + (plan.duration_hours || 0) * 3600 + (plan.duration_minutes || 0) * 60;
  const { data, error } = await db.from("configs").insert({
    code: mkcode(), client_name: "Commande #" + order.id, hwid: order.hwid,
    plan_id: plan.id, plan_name: plan.name, gb: plan.gb || 0, used_bytes: 0,
    quota_mode: "commun", max_devices: Math.max(1, plan.max_devices || 1),
    down_mbps: plan.down_mbps || 0, up_mbps: plan.up_mbps || 0,
    is_global: false, state: "actif", rev: 1,
    expires_at: secs > 0 ? new Date(Date.now() + secs * 1000).toISOString() : null,
  }).select("id,code").single();
  if (error) throw new Error("Création de la config impossible : " + error.message);
  return data;
}

// PATCH { id, action: approve|reject, note? }
// approve sur une commande déjà validée mais sans config → crée la config (rattrapage).
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  if (b.action === "reject") {
    await db.from("orders").update({ status: "rejected", admin_note: b.note || null }).eq("id", b.id);
    return json({ ok: true, status: "rejected" });
  }
  if (b.action !== "approve") return bad("Action inconnue");

  let r = await db.from("orders").select(COLS + ",config_id").eq("id", b.id).maybeSingle();
  const hasCol = !r.error;
  if (!hasCol) r = await db.from("orders").select(COLS).eq("id", b.id).maybeSingle();
  const order = r.data;
  if (!order) return bad("Commande introuvable", 404);

  if (order.config_id) { // déjà activée : on renvoie le même code
    const { data: c } = await db.from("configs").select("id,code").eq("id", order.config_id).maybeSingle();
    if (c) {
      if (order.status !== "approved") await db.from("orders").update({ status: "approved" }).eq("id", order.id);
      return json({ ok: true, status: "approved", code: c.code, config_id: c.id, already: true });
    }
  }
  let cfg; try { cfg = await activate(order); } catch (e) { return bad(e.message, 400); }
  const patch = { status: "approved", admin_note: b.note || ("Forfait activé. Code : " + cfg.code) };
  if (hasCol) patch.config_id = cfg.id;
  await db.from("orders").update(patch).eq("id", order.id);
  return json({ ok: true, status: "approved", code: cfg.code, config_id: cfg.id });
}
