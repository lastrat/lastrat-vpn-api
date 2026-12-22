import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb, addGb } from "../../../../lib/helpers.js";
import { verifyToken, bearer } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";
const rid4 = () => { const c = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"; let r = ""; for (let i = 0; i < 4; i++) r += c[Math.floor(Math.random() * c.length)]; return r; };
const mkcode = () => "BLK-USER-" + rid4() + "-" + rid4() + "-" + rid4();

export async function POST(req) {
  const t = verifyToken(bearer(req)); if (!t) return bad("Non authentifié", 401);
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const { data: r } = await db.from("resellers").select("*").eq("id", t.rid).maybeSingle();
  if (!r || !r.active) return bad("Compte indisponible", 403);

  let gb, days, planName = null, planId = null;
  if (body.plan_id) {
    const { data: p } = await db.from("plans").select("*").eq("id", body.plan_id).maybeSingle();
    if (!p) return bad("Forfait introuvable");
    gb = Number(p.gb) || 0; days = p.duration_days; planName = p.name; planId = p.id;
  } else {
    gb = parseGb(body.gb); days = Math.max(0, parseInt(body.days) || 0); planName = "Revendeur";
  }
  const qty = Math.min(20, Math.max(1, parseInt(body.qty) || 1));
  const name = String(body.name || "Client").slice(0, 60);

  // Contrôles crédit / limite
  const need = Math.round(gb * qty * 1000) / 1000;
  if (Number(r.credit_gb) < need) return bad(`Crédit insuffisant : ${need} Go requis, ${r.credit_gb} Go disponibles`, 402);
  if (r.max_codes > 0 && r.codes_sold + qty > r.max_codes) return bad("Limite de codes atteinte", 402);

  const created = [];
  for (let i = 0; i < qty; i++) {
    const { data: row, error } = await db.from("configs").insert({
      code: mkcode(), client_name: qty > 1 ? `${name} ${i + 1}` : name,
      plan_id: planId, plan_name: planName, gb, used_bytes: 0, quota_mode: "commun",
      state: "actif", rev: 1, reseller_id: r.id,
      // 0 jour = sans expiration (sinon le code serait expiré dès sa création)
      expires_at: days > 0 ? new Date(Date.now() + days * 86400e3).toISOString() : null,
    }).select("id,code,client_name,gb").single();
    if (error || !row) break;
    created.push(row);
  }
  if (!created.length) return bad("Création du code impossible, réessayez", 500);
  // Débit du crédit + compteur : uniquement pour les codes réellement créés.
  const creditLeft = addGb(r.credit_gb, -gb * created.length);
  await db.from("resellers").update({ credit_gb: creditLeft, codes_sold: r.codes_sold + created.length }).eq("id", r.id);
  return json({ ok: true, created, credit_left: creditLeft });
}
