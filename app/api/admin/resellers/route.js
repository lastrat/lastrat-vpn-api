import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { hashPassword } from "../../../../lib/reseller-auth.js";
import { npvStats } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const { data } = await db.from("resellers").select("id,name,username,credit_gb,max_codes,codes_sold,active,note,created_at").order("id");
  // Conso cumulée des clients de chaque revendeur
  const { data: cfgs } = await db.from("configs").select("reseller_id,used_bytes");
  const used = {};
  for (const c of cfgs || []) if (c.reseller_id) used[c.reseller_id] = (used[c.reseller_id] || 0) + Number(c.used_bytes || 0);
  const npv = await npvStats(); // + clients iPhone (3x-ui)
  const npvBy = (npv && npv.by_reseller) || {};
  for (const [id, v] of Object.entries(npvBy)) if (Number(id)) used[id] = (used[id] || 0) + v.used_bytes;
  const items = (data || []).map((r) => ({
    id: r.id, name: r.name, username: r.username, credit: Number(r.credit_gb || 0),
    max: r.max_codes, sold: r.codes_sold, active: r.active, note: r.note || "", used: used[r.id] || 0, npv: (npvBy[r.id] && npvBy[r.id].clients) || 0,
  }));
  return json({ ok: true, items });
}
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const username = String(b.username || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!username) return bad("Identifiant requis");
  if (password.length < 6) return bad("Mot de passe trop court (6 caractères min.)");
  const { data: exists } = await db.from("resellers").select("id").eq("username", username).maybeSingle();
  if (exists) return bad("Identifiant déjà utilisé");
  const password_hash = await hashPassword(password);
  const { data, error } = await db.from("resellers").insert({
    name: b.name || username, username, password_hash,
    credit_gb: Math.max(0, parseFloat(b.credit) || 0), max_codes: Math.max(0, parseInt(b.max) || 0),
    note: b.note || null, active: true,
  }).select("id,name,username,credit_gb,max_codes,codes_sold,active,note").single();
  if (error) return bad(error.message, 500);
  return json({ ok: true, reseller: data });
}
// PATCH { id, action: recharge|suspend|activate|rename|note|resetpw|setmax }
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  if (b.action === "recharge") { const { data: r } = await db.from("resellers").select("credit_gb").eq("id", b.id).single(); await db.from("resellers").update({ credit_gb: Number(r.credit_gb || 0) + (parseFloat(b.gb) || 0) }).eq("id", b.id); }
  else if (b.action === "suspend") await db.from("resellers").update({ active: false }).eq("id", b.id);
  else if (b.action === "activate") await db.from("resellers").update({ active: true }).eq("id", b.id);
  else if (b.action === "rename") await db.from("resellers").update({ name: String(b.name || "") }).eq("id", b.id);
  else if (b.action === "note") await db.from("resellers").update({ note: String(b.note || "") }).eq("id", b.id);
  else if (b.action === "setmax") await db.from("resellers").update({ max_codes: Math.max(0, parseInt(b.max) || 0) }).eq("id", b.id);
  else if (b.action === "resetpw") { if (String(b.password || "").length < 6) return bad("Mot de passe trop court"); await db.from("resellers").update({ password_hash: await hashPassword(String(b.password)) }).eq("id", b.id); }
  else return bad("Action inconnue");
  return json({ ok: true });
}
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const id = new URL(req.url).searchParams.get("id"); if (!id) return bad("id requis");
  await db.from("resellers").delete().eq("id", id);
  return json({ ok: true });
}
