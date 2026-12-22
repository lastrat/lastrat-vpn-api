// Accès partagés par /api/hello et /api/sync.
import { db } from "./supabase.js";
import { json, pickServers } from "./helpers.js";

// Configs visibles par un appareil : les siennes, les globales, celles de ses groupes.
// Requêtes paramétrées (le HWID n'est jamais injecté dans un filtre texte).
export async function visibleConfigs(hwid, states = ["actif", "pause"]) {
  const { data: gm } = await db.from("group_members").select("group_id").eq("hwid", hwid);
  const groupIds = (gm || []).map(g => g.group_id);
  const qs = [
    db.from("configs").select("*").in("state", states).eq("hwid", hwid),
    db.from("configs").select("*").in("state", states).eq("is_global", true),
  ];
  if (groupIds.length) qs.push(db.from("configs").select("*").in("state", states).in("group_id", groupIds));
  const seen = new Set(), out = [];
  for (const r of await Promise.all(qs)) for (const c of r.data || []) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  return out;
}

// Appareil banni / suspendu → HTTP 403 (l'app coupe le VPN et affiche le blocage).
export function blockedResponse(dev) {
  if (dev?.banned) return json({ ok: false, blocked: true, banned: true, error: "Appareil banni", device_message: dev.note || "Contactez le support." }, 403);
  if (dev?.suspended) return json({ ok: false, blocked: true, suspended: true, error: "Appareil suspendu", device_message: dev.note || "Contactez le support." }, 403);
  return null;
}

// Quota de l'appareil (somme de ses propres configs).
export function deviceQuota(cfgs, hwid) {
  const mine = cfgs.filter(c => c.hwid === hwid && Number(c.gb) > 0);
  const total = mine.reduce((a, c) => a + Number(c.gb) * 1073741824, 0);
  const used = mine.reduce((a, c) => a + Number(c.used_bytes || 0), 0);
  return { total_bytes: total, left_bytes: Math.max(0, total - used) };
}

// ---------- Connexions en direct ----------
// L'app envoie à chaque /api/sync (toutes les 2 min, tant que l'app est ouverte) : cid = config active,
// connected = VPN allumé. Un appareil compte comme "connecté" si son dernier sync dit VPN allumé
// et date de moins de ONLINE_MS (2 syncs manqués = hors ligne).
export const ONLINE_MS = 5 * 60 * 1000;

// Appareils actuellement connectés au VPN : [{ hwid, active_cid }].
// tracking = false si la migration 005 (colonnes active_cid / vpn_on) n'est pas appliquée.
export async function liveConnections() {
  const since = new Date(Date.now() - ONLINE_MS).toISOString();
  const { data, error } = await db.from("devices").select("hwid,active_cid")
    .eq("vpn_on", true).eq("banned", false).gte("last_seen", since);
  const rows = error ? [] : (data || []);
  rows.tracking = !error;
  return rows;
}

// Nombre de connectés par config et par serveur (serveur principal choisi comme dans le blob).
// local = connectés avec une config importée directement dans l'app (absente du panneau) :
// l'app n'envoie pas l'hôte, impossible de les rattacher à un serveur.
export async function onlineCounts() {
  const live = await liveConnections();
  const byConfig = {}, byServer = {};
  let local = 0;
  for (const d of live) if (d.active_cid) byConfig[d.active_cid] = (byConfig[d.active_cid] || 0) + 1;
  const cids = Object.keys(byConfig).map(Number);
  if (cids.length) {
    const [{ data: cfgs }, { data: servers }] = await Promise.all([
      db.from("configs").select("id,server_id,server_backup").in("id", cids),
      db.from("servers").select("id,state,conn").eq("state", "actif").order("id"),
    ]);
    const known = new Set();
    for (const c of cfgs || []) {
      known.add(c.id);
      const main = pickServers(c, servers || [])[0];
      if (main) byServer[main.id] = (byServer[main.id] || 0) + byConfig[c.id];
    }
    for (const cid of cids) if (!known.has(cid)) local += byConfig[cid];
  }
  local += live.filter(d => !d.active_cid).length;
  return { total: live.length, byConfig, byServer, local, tracking: live.tracking };
}
