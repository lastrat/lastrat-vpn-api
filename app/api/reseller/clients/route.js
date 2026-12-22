import { db } from "../../../../lib/supabase.js";
import { json } from "../../../../lib/helpers.js";
import { resellerCtx } from "../../../../lib/reseller-ctx.js";
import { liveConnections } from "../../../../lib/device.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  // Isolation : UNIQUEMENT les configs de ce revendeur.
  const [{ data }, live] = await Promise.all([
    db.from("configs").select("*").eq("reseller_id", r.id).order("created_at", { ascending: false }),
    liveConnections(),
  ]);
  const on = {}; for (const d of live) if (d.active_cid) on[d.active_cid] = (on[d.active_cid] || 0) + 1;
  const now = Date.now();
  const rows = (data || []).map(c => ({
    id: c.id, code: c.code, name: c.client_name, hwid: c.hwid, plan: c.plan_name, gb: Number(c.gb || 0),
    used_bytes: Number(c.used_bytes || 0), expires_at: c.expires_at, created_at: c.created_at,
    state: c.state === "actif" && c.expires_at && new Date(c.expires_at).getTime() <= now ? "expire" : c.state,
    mode: c.quota_mode, max_devices: c.max_devices, down: c.down_mbps, up: c.up_mbps, online: on[c.id] || 0,
  }));
  return json({ ok: true, clients: rows });
}
