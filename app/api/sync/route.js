import { db } from "../../../lib/supabase.js";
import { json, bad, assignedItem, configBlob, effState } from "../../../lib/helpers.js";
import { visibleConfigs, blockedResponse, deviceQuota } from "../../../lib/device.js";
import { ensureHosts } from "../../../lib/hosts.js";
export const dynamic = "force-dynamic";

// Requête de l'app (MainActivity.doSync), toutes les ~30 s :
//   { hwid, platform, version, cid: config active (0 si aucune), cids: [toutes ses configs],
//     revs: { "<cid>": rev }, used: OCTETS CONSOMMÉS DEPUIS LE DERNIER SYNC (delta), connected, device }
// Réponse lue par l'app :
//   force_disconnect / HTTP 403 → coupe le VPN
//   assigned_configs [{cid, rev, state, used, blob}] → nouvelles configs
//   codes { "<cid>": blob } + revs { "<cid>": rev } → configs modifiées (l'app rebascule si c'est l'active)
//   states { "<cid>": état }, quotas { "<cid>": { used_bytes } }, total_bytes, left_bytes, announcement, socials
export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  if (!hwid) return bad("hwid requis");

  const { data: dev } = await db.from("devices").select("*").eq("hwid", hwid).maybeSingle();
  const blocked = blockedResponse(dev); if (blocked) return blocked;

  const activeCid = Number(body.cid) || 0;
  const delta = Math.max(0, Math.floor(Number(body.used) || 0));
  const appCids = new Set((Array.isArray(body.cids) ? body.cids : []).map(Number).filter(Boolean));
  const appRevs = body.revs && typeof body.revs === "object" ? body.revs : {};

  // 1. Conso : ajoutée à la config active si elle appartient à cet appareil.
  if (activeCid && delta > 0) {
    const { data: c } = await db.from("configs").select("id,hwid,used_bytes").eq("id", activeCid).maybeSingle();
    if (c && c.hwid === hwid) await db.from("configs").update({ used_bytes: Number(c.used_bytes || 0) + delta }).eq("id", c.id);
  }
  const devRow = {
    hwid, last_seen: new Date().toISOString(),
    ...(body.device ? { model: String(body.device).slice(0, 80) } : {}),
    total_bytes: Number(dev?.total_bytes || 0) + delta,
  };
  // État en direct (migration 005) : config active + VPN allumé → compteur "connectés" du panneau.
  const live = { active_cid: activeCid || null, vpn_on: body.connected === true };
  const { error: upErr } = await db.from("devices").upsert({ ...devRow, ...live }, { onConflict: "hwid" });
  if (upErr) await db.from("devices").upsert(devRow, { onConflict: "hwid" }); // colonnes absentes : on garde le reste
  // Historique du trafic pour les graphiques (migration 007 ; sans elle, ignoré)
  if (delta > 0) { try { await db.rpc("add_traffic", { p_bytes: delta }); } catch { } }

  // 2. Configs visibles (y compris en pause / expirées / révoquées que l'app possède déjà, pour l'état)
  const visible = await visibleConfigs(hwid);
  const visIds = new Set(visible.map(c => c.id));
  const knownIds = [...appCids].filter(id => !visIds.has(id));
  const { data: known } = knownIds.length ? await db.from("configs").select("*").in("id", knownIds) : { data: [] };
  const { data: servers } = await db.from("servers").select("*").eq("state", "actif");
  const srv = servers || [];
  if (srv.length) await ensureHosts([...visible, ...(known || []).filter(c => c.hwid === hwid)], srv);

  const assigned_configs = [], codes = {}, revs = {}, states = {}, quotas = {};
  for (const c of [...visible, ...(known || [])]) {
    const st = effState(c);
    const owned = visIds.has(c.id) || c.hwid === hwid;
    if (appCids.has(c.id)) {
      states[c.id] = owned ? st : "revoque";
      quotas[c.id] = { used_bytes: Number(c.used_bytes || 0) };
      // Config modifiée côté panneau (rev différente) → nouveau blob
      if (owned && srv.length && Number(appRevs[c.id] || 0) !== Number(c.rev || 1)) { codes[c.id] = configBlob(c, srv, hwid); revs[c.id] = c.rev || 1; }
    } else if (visIds.has(c.id) && srv.length) {
      assigned_configs.push(assignedItem(c, srv, hwid));
    }
  }

  // 3. Déconnexion forcée : uniquement selon la config ACTIVE (une config locale de l'app n'est pas en base).
  let force = false, reason = "";
  const act = [...visible, ...(known || [])].find(c => c.id === activeCid);
  if (act && body.connected !== false) {
    const st = states[act.id] || effState(act);
    const over = Number(act.gb) > 0 && Number(act.used_bytes || 0) + delta >= Number(act.gb) * 1073741824;
    if (st !== "actif") { force = true; reason = st === "expire" ? "Abonnement expiré" : st === "pause" ? "Abonnement en pause" : "Abonnement révoqué"; }
    else if (over) { force = true; reason = "Quota épuisé pour cette configuration"; }
  }
  if (force) return json({ ok: true, force_disconnect: true, error: reason, states, quotas });

  const { data: settings } = await db.from("settings").select("announcement,socials").eq("id", 1).maybeSingle();
  return json({
    ok: true, force_disconnect: false, assigned_configs, codes, revs, states, quotas,
    ...deviceQuota(visible, hwid),
    announcement: settings?.announcement || "", device_message: dev?.note || "",
    socials: settings?.socials || {},
  });
}
