// Répartition équilibrée des Host d'un serveur entre les codes clients.
import { db } from "./supabase.js";
import { hostList, pickServers } from "./helpers.js";

const LIVE_STATES = ["actif", "pause"];

// Nombre de codes (actifs / en pause) par Host, pour chaque serveur multi-Host.
export async function hostLoad(servers) {
  const multi = (servers || []).filter(s => hostList(s).length > 1);
  const load = {};
  for (const s of multi) load[s.id] = Object.fromEntries(hostList(s).map(h => [h, 0]));
  if (!multi.length) return { load, ok: true };
  const { data, error } = await db.from("configs").select("id,hosts").in("state", LIVE_STATES);
  if (error) return { load, ok: false };            // migration 010 absente
  for (const c of data || []) {
    const hs = c.hosts && typeof c.hosts === "object" ? c.hosts : {};
    for (const sid of Object.keys(load)) { const h = hs[sid]; if (h && h in load[sid]) load[sid][h]++; }
  }
  return { load, ok: true };
}

// Avant de construire des blobs : attribue à chaque config, pour chacun de ses serveurs multi-Host,
// le Host le moins chargé, s'il n'en a pas encore (ou si son Host a été retiré). Modifie cfg.hosts.
export async function ensureHosts(cfgs, servers) {
  const need = [];
  for (const c of cfgs || []) {
    for (const s of pickServers(c, servers)) {
      const list = hostList(s);
      if (list.length > 1 && !list.includes(c.hosts?.[s.id])) need.push([c, s]);
    }
  }
  if (!need.length) return;
  const { load, ok } = await hostLoad(servers);
  if (!ok) return; // sans la colonne : rotation par id (hostFor)
  const changed = new Set();
  for (const [c, s] of need) {
    const L = load[s.id] || {};
    const h = hostList(s).reduce((best, x) => ((L[x] || 0) < (L[best] || 0) ? x : best));
    L[h] = (L[h] || 0) + 1;
    c.hosts = { ...(c.hosts && typeof c.hosts === "object" ? c.hosts : {}), [s.id]: h };
    changed.add(c);
  }
  await Promise.all([...changed].map(c => db.from("configs").update({ hosts: c.hosts }).eq("id", c.id)));
}

// Rééquilibrage manuel : redistribue en rotation tous les codes utilisant ce serveur
// et incrémente leur rev (les apps reçoivent le nouveau Host au prochain sync).
export async function rebalanceServer(serverId, servers) {
  const srv = (servers || []).find(s => String(s.id) === String(serverId));
  if (!srv) return { ok: false, error: "Serveur introuvable" };
  const list = hostList(srv);
  if (list.length < 2) return { ok: false, error: "Ce serveur n'a qu'un seul Host" };
  const { data, error } = await db.from("configs").select("id,hosts,rev,server_id,server_backup,state").in("state", LIVE_STATES).order("id");
  if (error) return { ok: false, error: "Migration 010 à exécuter dans Supabase" };
  const users = (data || []).filter(c => pickServers(c, servers).some(s => s.id === srv.id));
  const dist = Object.fromEntries(list.map(h => [h, 0]));
  let moved = 0;
  await Promise.all(users.map((c, i) => {
    const h = list[i % list.length]; dist[h]++;
    const hs = c.hosts && typeof c.hosts === "object" ? c.hosts : {};
    if (hs[srv.id] === h) return null;
    moved++;
    return db.from("configs").update({ hosts: { ...hs, [srv.id]: h }, rev: Number(c.rev || 1) + 1 }).eq("id", c.id);
  }));
  return { ok: true, total: users.length, moved, distribution: dist };
}
