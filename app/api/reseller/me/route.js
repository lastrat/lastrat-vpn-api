// Tableau de bord du revendeur : crédit, ventes, clients connectés, alertes, ventes par jour.
import { db } from "../../../../lib/supabase.js";
import { json, MO_PER_GB } from "../../../../lib/helpers.js";
import { resellerCtx } from "../../../../lib/reseller-ctx.js";
import { liveConnections } from "../../../../lib/device.js";
import { npvStats } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";
const GB = 1073741824;

// GET ?tz=<secondes à l'est d'UTC>
export async function GET(req) {
  const { r, err } = await resellerCtx(req); if (err) return err;
  const tz = Math.max(-50400, Math.min(50400, parseInt(new URL(req.url).searchParams.get("tz")) || 3600));
  const [{ data: cfgs }, vRes, live, { data: srv }, npv] = await Promise.all([
    db.from("configs").select("id,gb,used_bytes,state,expires_at,created_at,client_name,code").eq("reseller_id", r.id),
    db.from("data_codes").select("mo,used,created_at").eq("reseller_id", r.id),
    liveConnections(),
    db.from("servers").select("id,name").eq("state", "actif").order("id"),
    npvStats({ reseller_id: r.id }), // clients iPhone (3x-ui), null si non configuré
  ]);
  const N = npv && !npv.error ? npv : null;
  const list = cfgs || [], vouchers = vRes.error ? [] : (vRes.data || []);
  const now = Date.now();
  const ids = new Set(list.map(c => c.id));
  const online = live.filter(d => ids.has(Number(d.active_cid))).length;
  const exp = (c) => c.expires_at ? new Date(c.expires_at).getTime() : 0;
  const state = (c) => c.state === "actif" && exp(c) && exp(c) <= now ? "expire" : c.state;
  const byState = { actif: 0, pause: 0, expire: 0, revoque: 0 };
  for (const c of list) byState[state(c)] = (byState[state(c)] || 0) + 1;
  if (N) { // épuisé / désactivé côté 3x-ui = plus utilisable, compté comme expiré
    byState.actif += N.by_state.actif; byState.pause += N.by_state.pause;
    byState.expire += N.by_state.expire + N.by_state.epuise + N.by_state.desactive;
  }
  const npvRows = npv ? npv.rows : [];
  const soldGb = list.reduce((a, c) => a + Number(c.gb || 0), 0) + npvRows.reduce((a, c) => a + c.gb, 0);
  const vGb = vouchers.reduce((a, v) => a + v.mo / MO_PER_GB, 0);

  // Ventes des 14 derniers jours (Go débités : codes + bons), alignées sur le jour local
  const day = (ts) => Math.floor((ts / 1000 + tz) / 86400);
  const today = day(now), days = [];
  for (let i = 13; i >= 0; i--) days.push({ t: ((today - i) * 86400 - tz) * 1000, codes: 0, gb: 0 });
  const put = (ts, gb, isCode) => { const k = 13 - (today - day(ts)); if (k >= 0 && k < 14) { days[k].gb += gb; if (isCode) days[k].codes++; } };
  for (const c of list) put(new Date(c.created_at).getTime(), Number(c.gb || 0), true);
  for (const c of npvRows) put(new Date(c.created_at).getTime(), c.gb, true);
  for (const v of vouchers) put(new Date(v.created_at).getTime(), v.mo / MO_PER_GB, false);
  days.forEach(d => d.gb = Math.round(d.gb * 1000) / 1000);

  const alerts = [];
  const credit = Number(r.credit_gb);
  if (credit <= 0) alerts.push({ level: "bad", text: "Crédit épuisé : contactez l'administrateur pour recharger" });
  else if (credit < 5) alerts.push({ level: "warn", text: `Crédit faible : ${credit} Go restants` });
  if (r.max_codes > 0 && r.codes_sold >= r.max_codes) alerts.push({ level: "bad", text: `Limite de codes atteinte (${r.codes_sold}/${r.max_codes})` });
  const soon = list.filter(c => state(c) === "actif" && exp(c) && exp(c) - now < 86400e3);
  if (soon.length) alerts.push({ level: "info", text: `${soon.length} client(s) expirent dans moins de 24 h` });
  const full = list.filter(c => state(c) === "actif" && Number(c.gb) > 0 && Number(c.used_bytes || 0) >= Number(c.gb) * GB * 0.9);
  if (full.length) alerts.push({ level: "info", text: `${full.length} client(s) à plus de 90 % de leur quota` });
  if (npv && npv.error) alerts.push({ level: "warn", text: "Clients iPhone : serveur momentanément injoignable, chiffres partiels" });
  if (N && N.exp_soon) alerts.push({ level: "info", text: `${N.exp_soon} client(s) iPhone expirent dans moins de 24 h` });
  if (N && N.near_quota) alerts.push({ level: "info", text: `${N.near_quota} client(s) iPhone à plus de 90 % de leur quota` });
  if (N && N.by_state.epuise) alerts.push({ level: "info", text: `${N.by_state.epuise} client(s) iPhone ont épuisé leur quota` });

  return json({
    ok: true,
    reseller: { id: r.id, name: r.name, username: r.username, credit_gb: credit, max_codes: r.max_codes, codes_sold: r.codes_sold },
    stats: {
      codes: list.length + npvRows.length, by_state: byState, online: online + (N ? N.online : 0), live_tracking: live.tracking,
      sold_gb: Math.round(soldGb * 1000) / 1000, used_bytes: list.reduce((a, c) => a + Number(c.used_bytes || 0), 0) + (N ? N.used_bytes : 0),
      npv: npv ? { clients: npv.clients, online: N ? N.online : 0, used_bytes: N ? N.used_bytes : 0, active: N ? N.by_state.actif : 0, error: npv.error } : null,
      vouchers: vouchers.length, vouchers_used: vouchers.filter(v => v.used).length, vouchers_gb: Math.round(vGb * 1000) / 1000,
    },
    sales: days, alerts,
    recent: list.map(c => ({ name: c.client_name, code: c.code, gb: Number(c.gb || 0), created_at: c.created_at }))
      .concat(npvRows.map(c => ({ name: c.name, code: "iPhone · " + c.email, gb: c.gb, created_at: c.created_at, npv: true })))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 6),
    servers: srv || [],
  });
}
