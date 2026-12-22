import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { liveConnections } from "../../../../lib/device.js";
export const dynamic = "force-dynamic";
const FIVE_MIN = 5 * 60 * 1000;

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const now = Date.now();
  const since = new Date(now - FIVE_MIN).toISOString();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();

  const count = async (table, cb) => { let q = db.from(table).select("*", { count: "exact", head: true }); if (cb) q = cb(q); const { count: c } = await q; return c || 0; };

  const [devices, appOpen, live, configsActive, serversUp, ordersPending, resellers] = await Promise.all([
    count("devices"),
    count("devices", (q) => q.gte("last_seen", since).eq("banned", false)),
    liveConnections(),
    count("configs", (q) => q.eq("state", "actif")),
    count("servers", (q) => q.eq("state", "actif")),
    count("orders", (q) => q.eq("status", "pending")),
    count("resellers"),
  ]);

  // Consommation cumulée (somme des octets appareils)
  const { data: dev } = await db.from("devices").select("total_bytes");
  const usedTotal = (dev || []).reduce((a, d) => a + Number(d.total_bytes || 0), 0);

  // Revenu du mois (commandes approuvées)
  const { data: ord } = await db.from("orders").select("amount,status,created_at").eq("status", "approved").gte("created_at", monthStart);
  const revenueMonth = (ord || []).reduce((a, o) => a + Number(o.amount || 0), 0);

  // Journal d'audit récent
  const { data: recent } = await db.from("audit_log").select("action,created_at").order("created_at", { ascending: false }).limit(8);

  return json({ ok: true, stats: { devices, online: live.length, app_open: appOpen, configs_active: configsActive, used_total: usedTotal, servers_up: serversUp, orders_pending: ordersPending, resellers, revenue_month: revenueMonth }, recent: recent || [] });
}
