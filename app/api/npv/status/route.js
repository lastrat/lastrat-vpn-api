// Public : conso d'un client iPhone via son lien de suivi (/conso?c=<jeton>).
// Ne renvoie ni email 3x-ui ni UUID : seulement ce que le client doit voir.
import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { xui, xuiConfigured, GO } from "../../../../lib/xui.js";
import { checkStatusToken, effState } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const id = checkStatusToken(new URL(req.url).searchParams.get("c"));
  if (!id) return bad("Lien invalide", 404);
  const { data: row } = await db.from("npv_clients").select("id,email,name,gb,expires_at,state").eq("id", id).maybeSingle();
  if (!row) return bad("Ce forfait n'existe plus", 404);
  const base = { ok: true, name: row.name, server_time: new Date().toISOString() };
  if (!xuiConfigured()) return json({ ...base, live: false, state: row.state, gb: Number(row.gb) || 0, used_bytes: null, expires_at: row.expires_at });
  let x;
  try { x = await xui.get(row.email); }
  catch { return json({ ...base, live: false, state: row.state === "pause" ? "pause" : "inconnu", gb: Number(row.gb) || 0, used_bytes: null, expires_at: row.expires_at }); }
  const state = effState(row, x);
  if (!x) return json({ ...base, live: true, state, gb: Number(row.gb) || 0, used_bytes: 0, expires_at: row.expires_at });
  const used = x.up + x.down;
  return json({
    ...base, live: true, state,
    gb: Math.round(x.total / GO * 1000) / 1000, // 0 = illimité
    used_bytes: used, left_bytes: x.total > 0 ? Math.max(0, x.total - used) : null,
    expires_at: x.expiry > 0 ? new Date(x.expiry).toISOString() : null,
  });
}
