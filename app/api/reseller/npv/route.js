// Clients iPhone / NPV d'un revendeur : liste, création (débite le crédit), actions.
import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb, addGb, durationSecs } from "../../../../lib/helpers.js";
import { resellerCtx } from "../../../../lib/reseller-ctx.js";
import { xuiConfigured } from "../../../../lib/xui.js";
import { listNpv, createNpv, actNpv } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";

const off = () => bad("Clients iPhone indisponibles : l'administrateur doit d'abord relier le panneau 3x-ui", 503);

export async function GET(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  if (!xuiConfigured()) return json({ ok: true, configured: false, items: [] });
  const d = await listNpv({ reseller_id: r.id });
  if (d.error) return bad(d.error, 500);
  return json({ ok: true, configured: true, items: d.items, xui_error: d.xui_error, servers: d.servers });
}

export async function POST(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  if (!xuiConfigured()) return off();
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  let gb = parseGb(b.gb), secs = durationSecs(b);
  if (b.plan_id) {
    const { data: p } = await db.from("plans").select("*").eq("id", b.plan_id).maybeSingle();
    if (!p) return bad("Forfait introuvable");
    if (b.gb === undefined) gb = Number(p.gb) || 0;
    if (b.duration_s === undefined && b.days === undefined) secs = (p.duration_days || 0) * 86400 + (p.duration_hours || 0) * 3600 + (p.duration_minutes || 0) * 60;
  }
  if (!(gb > 0)) return bad("Quota requis (en Go, ex. 0.2 pour 200 Mo) : le crédit est débité du quota");
  if (Number(r.credit_gb) < gb) return bad(`Crédit insuffisant : ${gb} Go requis, ${Number(r.credit_gb)} Go disponibles`, 402);
  if (r.max_codes > 0 && r.codes_sold + 1 > r.max_codes) return bad(`Limite de codes atteinte (${r.codes_sold}/${r.max_codes})`, 402);
  let row;
  try {
    row = await createNpv({ name: b.name || "Client", gb, secs, limitIp: parseInt(b.limit_ip) || 0, resellerId: r.id, serverId: b.server_id, note: b.note });
  } catch (e) { return bad(e.message, 502); }
  const creditLeft = addGb(r.credit_gb, -gb);
  await db.from("resellers").update({ credit_gb: creditLeft, codes_sold: r.codes_sold + 1 }).eq("id", r.id);
  return json({ ok: true, client: { id: row.id, name: row.name, email: row.email, gb: row.gb, expires_at: row.expires_at, link: row.link, status_path: row.status_path }, debited_gb: gb, credit_left: creditLeft });
}

const ACTIONS = ["addgo", "extend", "pause", "resume", "rename", "delete"];
export async function PATCH(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  if (!xuiConfigured()) return off();
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!ACTIONS.includes(b.action)) return bad("Action inconnue");
  const { data: row } = await db.from("npv_clients").select("*").eq("id", b.id).eq("reseller_id", r.id).maybeSingle();
  if (!row) return bad("Client introuvable", 404);
  if (b.action === "addgo") {
    const need = parseGb(b.gb);
    if (!(need > 0)) return bad("Quantité de Go invalide");
    if (Number(r.credit_gb) < need) return bad(`Crédit insuffisant : ${need} Go requis, ${Number(r.credit_gb)} Go disponibles`, 402);
    b.gb = need;
  }
  let out;
  try { out = await actNpv(row, b.action, b); } catch (e) { return bad(e.message, 502); }
  let creditLeft = Number(r.credit_gb);
  if (out.gb_added > 0) {
    creditLeft = addGb(r.credit_gb, -out.gb_added);
    await db.from("resellers").update({ credit_gb: creditLeft }).eq("id", r.id);
  }
  return json({ ok: true, credit_left: creditLeft });
}
