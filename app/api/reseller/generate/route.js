// Création de codes BLK-USER par un revendeur, avec les mêmes options que l'admin
// (HWID, durée j/h/min/s, mode de quota, appareils, débits, serveurs). Le quota est débité de son crédit.
import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb, addGb, mkcode, durationSecs, expiryIso } from "../../../../lib/helpers.js";
import { resellerCtx } from "../../../../lib/reseller-ctx.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }

  let gb = parseGb(b.gb), secs = durationSecs(b), planName = "Revendeur", planId = null;
  if (b.plan_id) {
    const { data: p } = await db.from("plans").select("*").eq("id", b.plan_id).maybeSingle();
    if (!p) return bad("Forfait introuvable");
    planName = p.name; planId = p.id;
    if (b.gb === undefined) gb = Number(p.gb) || 0;
    if (b.duration_s === undefined && b.days === undefined) secs = (p.duration_days || 0) * 86400 + (p.duration_hours || 0) * 3600 + (p.duration_minutes || 0) * 60;
  }
  // Un code sans quota (illimité) ne débiterait rien : interdit pour un revendeur.
  if (!(gb > 0)) return bad("Quota requis (en Go, ex. 0.2 pour 200 Mo) : le crédit est débité du quota");
  const qty = Math.min(20, Math.max(1, parseInt(b.qty) || 1));
  const name = String(b.name || "Client").slice(0, 60);
  const hwid = b.hwid ? String(b.hwid).trim().slice(0, 80) : null;
  if (hwid && qty > 1) return bad("Un HWID ne peut être lié qu'à un seul code : quantité 1");
  const mode = ["commun", "individuel", "diviser"].includes(b.mode) ? b.mode : "commun";

  // Serveurs : uniquement des serveurs actifs existants (sinon automatique)
  const { data: srv } = await db.from("servers").select("id").eq("state", "actif");
  const okSrv = (id) => (srv || []).some(s => String(s.id) === String(id)) ? Number(id) : null;

  const need = Math.round(gb * qty * 1000) / 1000;
  if (Number(r.credit_gb) < need) return bad(`Crédit insuffisant : ${need} Go requis, ${Number(r.credit_gb)} Go disponibles`, 402);
  if (r.max_codes > 0 && r.codes_sold + qty > r.max_codes) return bad(`Limite de codes atteinte (${r.codes_sold}/${r.max_codes})`, 402);

  const created = [];
  for (let i = 0; i < qty; i++) {
    const { data: row, error } = await db.from("configs").insert({
      code: mkcode(), client_name: qty > 1 ? `${name} ${i + 1}` : name, hwid,
      plan_id: planId, plan_name: planName, gb, used_bytes: 0, quota_mode: mode,
      max_devices: Math.min(10, Math.max(1, parseInt(b.max_devices) || 1)),
      down_mbps: Math.max(0, parseInt(b.down) || 0), up_mbps: Math.max(0, parseInt(b.up) || 0),
      server_id: okSrv(b.server_id), server_backup: okSrv(b.server_backup),
      state: "actif", rev: 1, reseller_id: r.id, is_global: false, expires_at: expiryIso(secs),
    }).select("id,code,client_name,gb,expires_at").single();
    if (error || !row) break;
    created.push(row);
  }
  if (!created.length) return bad("Création du code impossible, réessayez", 500);
  // Débit uniquement pour les codes réellement créés.
  const creditLeft = addGb(r.credit_gb, -gb * created.length);
  await db.from("resellers").update({ credit_gb: creditLeft, codes_sold: r.codes_sold + created.length }).eq("id", r.id);
  return json({ ok: true, created, credit_left: creditLeft, debited_gb: Math.round(gb * created.length * 1000) / 1000 });
}
