import { db } from "../../../lib/supabase.js";
import { json, bad } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  if (!hwid) return bad("hwid requis");

  // Enregistre la consommation remontée par l'app, par config.
  const quotas = Array.isArray(body.quotas) ? body.quotas : [];
  for (const q of quotas) {
    if (q && q.cid != null && q.used != null) {
      await db.from("configs").update({ used_bytes: Number(q.used) }).eq("id", q.cid);
    }
  }
  if (body.device) await db.from("devices").update({ model: String(body.device), last_seen: new Date().toISOString(), total_bytes: Number(body.used_bytes || 0) }).eq("hwid", hwid);

  // Contrôle serveur : états à jour + déconnexion forcée si une config active est coupée.
  const cids = Array.isArray(body.cids) ? body.cids : [];
  const { data: rows } = cids.length ? await db.from("configs").select("id,state,rev,used_bytes,gb").in("id", cids) : { data: [] };
  const states = {}, quotasOut = {}, revs = {};
  let force = false;
  for (const r of rows || []) {
    states[r.id] = r.state; revs[r.id] = r.rev; quotasOut[r.id] = Number(r.used_bytes || 0);
    const over = r.gb > 0 && Number(r.used_bytes || 0) >= r.gb * 1073741824;
    if (r.state !== "actif" || over) force = true;
  }
  return json({ ok: true, force_disconnect: force, states, quotas: quotasOut, revs });
}
