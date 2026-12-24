import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { onlineCounts } from "../../../../lib/device.js";
import { npvStats } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";
const FIVE_MIN = 5 * 60 * 1000;
const GB = 1073741824;

// Série de trafic complète (tranches vides = 0) à partir de traffic_series (migration 007).
async function series(fromMs, step, n, off) {
  const start = Math.floor((fromMs / 1000 + off) / step) * step - off; // aligné sur l'heure locale
  const { data, error } = await db.rpc("traffic_series", { p_from: new Date(start * 1000).toISOString(), p_step: step, p_off: off });
  if (error) return null;
  const by = new Map((data || []).map(r => [Number(r.t), Number(r.bytes || 0)]));
  return Array.from({ length: n }, (_, i) => { const t = start + i * step; return { t: t * 1000, bytes: by.get(t) || 0 }; });
}

// GET ?tz=<secondes à l'est d'UTC> (défaut 3600 = Cameroun)
export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const tz = Math.max(-50400, Math.min(50400, parseInt(new URL(req.url).searchParams.get("tz")) || 3600));
  const now = Date.now();
  const since = new Date(now - FIVE_MIN).toISOString();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();

  const count = async (table, cb) => { let q = db.from(table).select("*", { count: "exact", head: true }); if (cb) q = cb(q); const { count: c } = await q; return c || 0; };

  const t0 = Date.now();
  const devices = await count("devices");
  const dbMs = Date.now() - t0; // latence réelle d'une requête Supabase

  // Clients iPhone d'abord : leur relevé de conso alimente traffic_5m avant la lecture des courbes.
  const npv = await npvStats();
  const [appOpen, live, configsActive, serversUp, ordersPending, resellers, lastDev, live60, h24, d7] = await Promise.all([
    count("devices", (q) => q.gte("last_seen", since).eq("banned", false)),
    onlineCounts(),
    count("configs", (q) => q.eq("state", "actif")),
    count("servers", (q) => q.eq("state", "actif")),
    count("orders", (q) => q.eq("status", "pending")),
    count("resellers"),
    db.from("devices").select("last_seen").not("last_seen", "is", null).order("last_seen", { ascending: false }).limit(1).maybeSingle(),
    series(now - 55 * 60e3, 300, 12, tz),          // dernière heure, par 5 min
    series(now - 23 * 3600e3, 3600, 24, tz),       // 24 h, par heure
    series(now - 6 * 86400e3, 86400, 7, tz),       // 7 jours, par jour
  ]);

  // Consommation cumulée (somme des octets appareils)
  const { data: dev } = await db.from("devices").select("total_bytes");
  const usedApp = (dev || []).reduce((a, d) => a + Number(d.total_bytes || 0), 0);
  const npvUsed = npv && !npv.error ? npv.used_bytes + npv.unlinked_used : 0;
  const usedTotal = usedApp + npvUsed;

  // Revenu du mois (commandes approuvées)
  const { data: ord } = await db.from("orders").select("amount,status,created_at").eq("status", "approved").gte("created_at", monthStart);
  const revenueMonth = (ord || []).reduce((a, o) => a + Number(o.amount || 0), 0);

  // Alertes réelles
  const alerts = [];
  const { data: srvAll } = await db.from("servers").select("id,name,state");
  for (const s of srvAll || []) if (s.state !== "actif") alerts.push({ level: "warn", text: `Serveur « ${s.name} » désactivé`, href: "#/servers" });
  if (!(srvAll || []).some(s => s.state === "actif")) alerts.push({ level: "bad", text: "Aucun serveur actif : les apps ne peuvent pas se connecter", href: "#/servers" });
  if (ordersPending) alerts.push({ level: "warn", text: `${ordersPending} commande(s) en attente de validation`, href: "#/orders" });
  const { data: act } = await db.from("configs").select("id,client_name,gb,used_bytes,expires_at").eq("state", "actif").limit(1000);
  let nearQuota = 0, expSoon = 0, expired = 0;
  for (const c of act || []) {
    const exp = c.expires_at ? new Date(c.expires_at).getTime() : 0;
    if (exp && exp <= now) expired++;
    else if (exp && exp - now < 86400e3) expSoon++;
    if (Number(c.gb) > 0 && Number(c.used_bytes || 0) >= Number(c.gb) * GB * 0.9) nearQuota++;
  }
  if (expired) alerts.push({ level: "warn", text: `${expired} code(s) actif(s) dont la date est dépassée`, href: "#/configs" });
  if (expSoon) alerts.push({ level: "info", text: `${expSoon} code(s) expirent dans moins de 24 h`, href: "#/configs" });
  if (nearQuota) alerts.push({ level: "info", text: `${nearQuota} code(s) à plus de 90 % du quota`, href: "#/configs" });

  if (!live.tracking) alerts.unshift({ level: "bad", text: "Compteur de connectés inactif : exécutez migrations/005_device_online.sql dans Supabase", href: "#/servers" });
  if (live.local) alerts.push({ level: "info", text: `${live.local} appareil(s) connecté(s) avec une config importée dans l'app (hors panneau) : non rattaché(s) à un serveur`, href: "#/devices" });

  if (npv) {
    if (npv.error) alerts.push({ level: "warn", text: `Clients iPhone : 3x-ui injoignable (${npv.error})`, href: "#/npv" });
    else {
      if (npv.by_state.epuise) alerts.push({ level: "info", text: `${npv.by_state.epuise} client(s) iPhone ont épuisé leur quota`, href: "#/npv" });
      if (npv.near_quota) alerts.push({ level: "info", text: `${npv.near_quota} client(s) iPhone à plus de 90 % du quota`, href: "#/npv" });
      if (npv.exp_soon) alerts.push({ level: "info", text: `${npv.exp_soon} client(s) iPhone expirent dans moins de 24 h`, href: "#/npv" });
      if (npv.unlinked) alerts.push({ level: "info", text: `${npv.unlinked} client(s) créé(s) directement dans 3x-ui, non importé(s)`, href: "#/npv" });
    }
  }

  // Journal d'audit récent
  const { data: recent } = await db.from("audit_log").select("action,created_at").order("created_at", { ascending: false }).limit(8);

  return json({
    ok: true,
    stats: {
      devices, online: live.total + (npv && !npv.error ? npv.online + npv.unlinked_online : 0), online_app: live.total, online_local: live.local, live_tracking: live.tracking, app_open: appOpen, configs_active: configsActive, used_total: usedTotal, used_app: usedApp,
      servers_up: serversUp, orders_pending: ordersPending, resellers, revenue_month: revenueMonth,
      db_ms: dbMs, last_sync: lastDev.data?.last_seen || null, server_time: new Date(now).toISOString(),
    },
    npv: npv ? { clients: npv.clients, by_state: npv.by_state, online: npv.online + npv.unlinked_online, used_bytes: npvUsed, gb: npv.gb, unlinked: npv.unlinked, error: npv.error } : null,
    traffic: live60 ? { live: live60, h24, d7 } : null, // null = migration 007 non appliquée
    alerts,
    recent: recent || [],
  });
}
