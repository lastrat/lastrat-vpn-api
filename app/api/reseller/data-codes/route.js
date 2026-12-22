// Bons de recharge DATA créés par un revendeur : le volume est débité de son crédit (Go),
// et remboursé s'il supprime un bon encore inutilisé.
import { db } from "../../../../lib/supabase.js";
import { json, bad, addGb, MO_PER_GB } from "../../../../lib/helpers.js";
import { resellerCtx } from "../../../../lib/reseller-ctx.js";
export const dynamic = "force-dynamic";
const CH = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const rid4 = () => Array.from({ length: 4 }, () => CH[Math.floor(Math.random() * CH.length)]).join("");
const moToGb = (mo) => Math.round(mo / MO_PER_GB * 1000) / 1000;

export async function GET(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  const { data, error } = await db.from("data_codes").select("*").eq("reseller_id", r.id).order("created_at", { ascending: false }).limit(300);
  if (error) return bad("Bons de recharge indisponibles : migration 009 à exécuter dans Supabase", 500);
  return json({ ok: true, items: (data || []).map(d => ({ code: d.code, mo: d.mo, gb: moToGb(d.mo), hwid: d.hwid, note: d.note, used: d.used, used_at: d.used_at, valid_days: d.valid_days, created_at: d.created_at })) });
}

// POST { mo, qty?, hwid?, valid_days?, note? }
export async function POST(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const mo = Math.max(0, parseInt(b.mo) || 0);
  if (mo < 10) return bad("Volume minimum : 10 Mo");
  const qty = Math.min(20, Math.max(1, parseInt(b.qty) || 1));
  const hwid = b.hwid ? String(b.hwid).trim().slice(0, 80) : null;
  const cost = moToGb(mo * qty);
  if (Number(r.credit_gb) < cost) return bad(`Crédit insuffisant : ${cost} Go requis, ${Number(r.credit_gb)} Go disponibles`, 402);
  const created = [];
  for (let i = 0; i < qty; i++) {
    const { data, error } = await db.from("data_codes").insert({
      code: "DATA-" + rid4() + "-" + rid4(), mo, hwid, used: false, reseller_id: r.id,
      valid_days: Math.max(0, parseInt(b.valid_days) || 0), note: b.note ? String(b.note).slice(0, 80) : null,
    }).select("code,mo").single();
    if (error) { if (!created.length) return bad(/reseller_id/.test(error.message) ? "Migration 009 à exécuter dans Supabase" : "Création impossible : " + error.message, 500); break; }
    created.push(data);
  }
  const debited = moToGb(mo * created.length);
  const left = addGb(r.credit_gb, -debited);
  await db.from("resellers").update({ credit_gb: left }).eq("id", r.id);
  return json({ ok: true, created, debited_gb: debited, credit_left: left });
}

// DELETE ?code=  → annule un bon inutilisé et rembourse le crédit
export async function DELETE(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  const code = new URL(req.url).searchParams.get("code"); if (!code) return bad("code requis");
  // Suppression atomique : seulement si le bon est à ce revendeur et toujours inutilisé.
  const { data: del } = await db.from("data_codes").delete().eq("code", code).eq("reseller_id", r.id).eq("used", false).select("mo");
  if (!del || !del.length) return bad("Bon introuvable ou déjà utilisé", 404);
  const refund = moToGb(del[0].mo);
  const { data: fresh } = await db.from("resellers").select("credit_gb").eq("id", r.id).single();
  const left = addGb(fresh?.credit_gb ?? r.credit_gb, refund);
  await db.from("resellers").update({ credit_gb: left }).eq("id", r.id);
  return json({ ok: true, refunded_gb: refund, credit_left: left });
}
