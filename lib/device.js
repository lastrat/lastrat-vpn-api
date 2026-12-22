// Accès partagés par /api/hello et /api/sync.
import { db } from "./supabase.js";
import { json } from "./helpers.js";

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
