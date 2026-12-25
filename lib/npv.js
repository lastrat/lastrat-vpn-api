// Clients iPhone / NPV Tunnel : un client 3x-ui (1 UUID) par client, quota et expiration
// appliqués par 3x-ui sur le VPS. Partagé par les routes admin et revendeur.
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { db } from "./supabase.js";
import { serverConn, hostList } from "./helpers.js";
import { xui, GO, XuiError, xuiConfigured } from "./xui.js";

export { XuiError };
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// ---------- Lien de suivi public (/conso?c=…) envoyé au client ----------
// Jeton = id + signature HMAC : impossible à deviner, aucune colonne à ajouter, ne révèle ni email ni UUID.
const LINK_SECRET = () => process.env.NPV_LINK_SECRET || process.env.RESELLER_JWT_SECRET || "dev-secret-change-me";
const sig = (id) => createHmac("sha256", LINK_SECRET()).update("npv-status:" + id).digest("base64url").slice(0, 22);
export const statusToken = (id) => id + "-" + sig(id);
export const statusPath = (id) => "/conso?c=" + statusToken(id);
export function checkStatusToken(t) {
  const m = /^(\d{1,15})-([A-Za-z0-9_-]{22})$/.exec(String(t || "").trim());
  if (!m) return null;
  const a = Buffer.from(m[2]), b = Buffer.from(sig(m[1]));
  return a.length === b.length && timingSafeEqual(a, b) ? Number(m[1]) : null;
}

// Serveur utilisé pour fabriquer le lien fronté : celui de la fiche, sinon NPV_SERVER_ID, sinon
// le premier serveur VLESS actif. Le lien reprend sa connexion (adresse, SNI, Host, path, TLS)
// avec l'UUID du client à la place de celui du serveur.
export function linkServer(servers, id) {
  const act = (servers || []).filter(s => s.state === "actif" && String((s.conn && s.conn.protocol) || s.protocol || "vless").toLowerCase() === "vless");
  return act.find(s => id && String(s.id) === String(id))
    || act.find(s => String(s.id) === String(process.env.NPV_SERVER_ID || ""))
    || act[0] || null;
}

// Host le moins utilisé par les clients NPV de ce serveur.
export function pickHost(srv, rows) {
  const list = hostList(srv);
  if (list.length <= 1) return list[0] || null;
  const load = Object.fromEntries(list.map(h => [h, 0]));
  for (const r of rows || []) if (r.server_id === srv.id && r.host_hdr in load) load[r.host_hdr]++;
  return list.reduce((a, h) => (load[h] < load[a] ? h : a), list[0]);
}

export function npvLink(row, servers) {
  if (!row || !row.uuid) return "";
  const srv = linkServer(servers, row.server_id);
  if (!srv) return "";
  const host = row.host_hdr && hostList(srv).includes(row.host_hdr) ? row.host_hdr : hostList(srv)[0];
  const ep = serverConn(srv, host), v = ep.vless || {};
  const q = new URLSearchParams();
  q.set("encryption", v.encryption || "none");
  q.set("security", v.security || "tls");
  if (v.security !== "none" && (ep.sni || ep.host)) q.set("sni", ep.sni || ep.host);
  if (v.allowInsecure) q.set("allowInsecure", "1");
  if (v.alpn) q.set("alpn", v.alpn);
  const tr = v.transport || "tcp";
  q.set("type", tr);
  if (["ws", "httpupgrade", "xhttp", "splithttp"].includes(tr)) {
    if (v.host_hdr) q.set("host", v.host_hdr);
    if (v.path) q.set("path", v.path);
  } else if (tr === "grpc" && v.path) q.set("serviceName", v.path.replace(/^\//, ""));
  // Pas de fp : le fingerprint chrome forçait h2 et cassait l'upgrade WebSocket via le relais.
  const label = String(row.name || "Client").replace(/\s+/g, "-");
  return `vless://${row.uuid}@${ep.host}:${ep.port}?${q.toString()}#${encodeURIComponent("LS-" + label)}`;
}

// État affiché : 3x-ui fait foi pour conso / quota / expiration / activation.
export function effState(row, x, now = Date.now()) {
  if (!x) return "absent";
  if (row.state === "pause") return "pause";
  if (x.expiry > 0 && x.expiry <= now) return "expire";
  if (x.total > 0 && x.up + x.down >= x.total) return "epuise";
  if (!x.enable) return "desactive";
  return "actif";
}

function view(row, x, servers, online, now) {
  return {
    id: row.id, name: row.name, email: row.email, uuid: row.uuid, reseller_id: row.reseller_id,
    gb: x ? r3(x.total / GO) : Number(row.gb) || 0,
    used_bytes: x ? x.up + x.down : 0,
    expires_at: x ? (x.expiry > 0 ? new Date(x.expiry).toISOString() : null) : row.expires_at,
    limit_ip: row.limit_ip, server_id: row.server_id, host_hdr: row.host_hdr, note: row.note,
    state: effState(row, x, now), online: !!(online && online.has(row.email)),
    link: npvLink(row, servers), status_path: statusPath(row.id), created_at: row.created_at,
  };
}

// ---------- Données en direct de 3x-ui (liste + connectés), mises en cache quelques secondes ----------
// Le tableau de bord, la page Serveurs et les listes les demandent en même temps : un seul appel 3x-ui.
let cache = { at: 0, p: null };
const CACHE_MS = 10000, ERR_MS = 30000;
export function dropNpvCache() { cache = { at: 0, p: null }; }
export function npvLive(ms) {
  if (!xuiConfigured()) return Promise.resolve({ live: [], online: null, error: null, off: true });
  const age = Date.now() - cache.at;
  if (cache.p && age < (cache.err ? ERR_MS : CACHE_MS)) return cache.p;
  const at = Date.now();
  const p = Promise.all([xui.list(ms), xui.onlines(ms)])
    .then(([live, online]) => ({ live, online, error: null }))
    .catch(e => ({ live: [], online: null, error: e.message }));
  cache = { at, p, err: false };
  p.then(r => { if (cache.p === p) cache.err = !!r.error; });
  return p;
}

// Courbes de trafic : 3x-ui ne garde pas d'historique, on relève la conso de chaque client
// (colonne npv_clients.used_bytes, migration 012) et on ajoute l'écart à traffic_5m.
// Mise à jour conditionnelle (ancienne valeur) : deux relevés simultanés ne comptent pas deux fois.
export async function recordNpvTraffic(rows, byEmail) {
  let delta = 0;
  const jobs = [];
  for (const r of rows || []) {
    if (!("used_bytes" in r)) return 0; // migration 012 non appliquée
    const x = byEmail.get(r.email);
    if (!x) continue;
    const cur = x.up + x.down, prev = r.used_bytes == null ? null : Number(r.used_bytes);
    if (prev === cur) continue;
    const d = prev == null ? 0 : (cur >= prev ? cur - prev : cur); // null = premier relevé ; baisse = remise à zéro
    let q = db.from("npv_clients").update({ used_bytes: cur }).eq("id", r.id);
    q = prev == null ? q.is("used_bytes", null) : q.eq("used_bytes", prev);
    jobs.push(q.select("id").then(({ data }) => { if (data && data.length) delta += d; }, () => {}));
  }
  await Promise.all(jobs);
  if (delta > 0) { try { await db.rpc("add_traffic", { p_bytes: delta }); } catch { } }
  return delta;
}

// Résumé des clients iPhone pour les tableaux de bord (admin : tous ; revendeur : les siens).
// null si 3x-ui n'est pas configuré ou si la table manque.
export async function npvStats(filter = {}, now = Date.now()) {
  if (!xuiConfigured()) return null;
  let q = db.from("npv_clients").select("*");
  if (filter.reseller_id !== undefined) q = q.eq("reseller_id", filter.reseller_id);
  const [{ data: rows, error }, L] = await Promise.all([q, npvLive(6000)]);
  if (error) return null;
  const list = rows || [];
  const byEmail = new Map(L.live.map(x => [x.email, x]));
  if (!L.error) await recordNpvTraffic(list, byEmail);
  const out = {
    clients: list.length, error: L.error, by_state: { actif: 0, pause: 0, expire: 0, epuise: 0, desactive: 0, absent: 0 },
    online: 0, used_bytes: 0, gb: 0, near_quota: 0, exp_soon: 0, by_server: {}, by_reseller: {},
    unlinked: 0, unlinked_used: 0, unlinked_online: 0,
    rows: list.map(r => ({ id: r.id, name: r.name, email: r.email, reseller_id: r.reseller_id, gb: Number(r.gb) || 0, created_at: r.created_at })),
  };
  for (const r of list) {
    const x = byEmail.get(r.email);
    const rs = (out.by_reseller[r.reseller_id || 0] ||= { clients: 0, used_bytes: 0, online: 0 });
    rs.clients++;
    if (L.error) continue;
    const st = effState(r, x, now);
    out.by_state[st] = (out.by_state[st] || 0) + 1;
    if (!x) continue;
    const used = x.up + x.down, on = !!(L.online && L.online.has(r.email));
    out.used_bytes += used; rs.used_bytes += used;
    if (x.total > 0) out.gb += x.total / GO;
    if (on) { out.online++; rs.online++; if (r.server_id) out.by_server[r.server_id] = (out.by_server[r.server_id] || 0) + 1; }
    if (st === "actif") {
      if (x.total > 0 && used >= x.total * 0.9) out.near_quota++;
      if (x.expiry > 0 && x.expiry - now < 86400e3) out.exp_soon++;
    }
  }
  // Clients créés directement dans 3x-ui (pas encore importés) : comptés dans la conso admin
  if (filter.reseller_id === undefined && !L.error) {
    const known = new Set(list.map(r => r.email));
    for (const x of L.live) if (!known.has(x.email)) {
      out.unlinked++; out.unlinked_used += x.up + x.down;
      if (L.online && L.online.has(x.email)) out.unlinked_online++;
    }
  }
  out.gb = r3(out.gb);
  return out;
}

// Liste fusionnée (base + données en direct de 3x-ui). En cas de panne 3x-ui, renvoie la base seule.
export async function listNpv(filter = {}) {
  let q = db.from("npv_clients").select("*").order("created_at", { ascending: false });
  if (filter.reseller_id !== undefined) q = q.eq("reseller_id", filter.reseller_id);
  dropNpvCache(); // la page Clients iPhone veut des chiffres frais
  const [{ data: rows, error }, { data: servers }, L] = await Promise.all([q, db.from("servers").select("*"), npvLive()]);
  if (error) return { error: "Table npv_clients absente : exécutez migrations/011_npv_clients.sql dans Supabase", items: [] };
  const live = L.live, online = L.online, xuiError = L.error;
  const byEmail = new Map(live.map(x => [x.email, x]));
  if (!xuiError) await recordNpvTraffic(rows, byEmail);
  const now = Date.now();
  const items = (rows || []).map(r => xuiError ? { ...view(r, null, servers, null, now), state: "inconnu" } : view(r, byEmail.get(r.email), servers, online, now));
  const known = new Set((rows || []).map(r => r.email));
  const unlinked = xuiError ? [] : live.filter(x => !known.has(x.email)).map(x => ({ email: x.email, uuid: x.uuid, gb: r3(x.total / GO), used_bytes: x.up + x.down, expires_at: x.expiry > 0 ? new Date(x.expiry).toISOString() : null, enable: x.enable, online: !!(online && online.has(x.email)) }));
  return { items, unlinked, xui_error: xuiError, servers: (servers || []).filter(s => s.state === "actif").map(s => ({ id: s.id, name: s.name })) };
}

const slug = (s) => String(s || "client").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "client";

// Crée la fiche puis le client 3x-ui ; annule la fiche si 3x-ui refuse.
export async function createNpv({ name, gb, secs, limitIp, resellerId, serverId, note }) {
  const { data: servers } = await db.from("servers").select("*");
  const srv = linkServer(servers, serverId);
  if (!srv) throw new XuiError("Aucun serveur VLESS actif pour fabriquer le lien (onglet Serveurs)");
  const { data: same } = await db.from("npv_clients").select("server_id,host_hdr").eq("server_id", srv.id);
  const email = `ls-${slug(name)}-${randomBytes(3).toString("hex")}`;
  const uuid = randomUUID();
  const expires = secs > 0 ? new Date(Date.now() + secs * 1000) : null;
  const { data: row, error } = await db.from("npv_clients").insert({
    email, uuid, name: String(name || "Client").slice(0, 60), reseller_id: resellerId || null,
    gb: r3(gb), expires_at: expires ? expires.toISOString() : null, limit_ip: Math.max(0, limitIp | 0),
    server_id: srv.id, host_hdr: pickHost(srv, same), state: "actif", note: note ? String(note).slice(0, 200) : null,
  }).select("*").single();
  if (error || !row) throw new XuiError(error && /npv_clients/.test(error.message || "") ? "Table npv_clients absente : exécutez migrations/011_npv_clients.sql" : "Enregistrement impossible, réessayez");
  dropNpvCache();
  try {
    await xui.add({ email, uuid, totalBytes: gb * GO, expiryMs: expires ? expires.getTime() : 0, limitIp: row.limit_ip, comment: row.name });
  } catch (e) {
    await db.from("npv_clients").delete().eq("id", row.id);
    throw e;
  }
  // 3x-ui peut générer son propre UUID s'il ignore le nôtre : on relit celui qui fait foi.
  try {
    const x = await xui.get(email);
    if (x && x.uuid && x.uuid !== uuid) { row.uuid = x.uuid; await db.from("npv_clients").update({ uuid: x.uuid }).eq("id", row.id); }
  } catch { /* lecture facultative */ }
  return { ...row, link: npvLink(row, servers), status_path: statusPath(row.id) };
}

// Actions sur un client. Renvoie { gb_added } pour le débit éventuel côté revendeur.
export async function actNpv(row, action, b = {}) {
  dropNpvCache();
  const touch = (patch) => db.from("npv_clients").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", row.id);
  if (action === "rename") {
    const name = String(b.name || "").trim().slice(0, 60);
    if (!name) throw new XuiError("Nom requis");
    await touch({ name });
    xui.update(row.email, { comment: name }).catch(() => {});
    return {};
  }
  if (action === "delete") {
    try { await xui.del(row.email); }
    catch (e) { if (!/not found|introuvable|no such|record not found/i.test(e.message)) throw e; }
    await db.from("npv_clients").delete().eq("id", row.id);
    return {};
  }
  const x = await xui.get(row.email);
  if (!x) throw new XuiError("Client absent de 3x-ui (supprimé directement dans le panneau ?)");
  const paused = row.state === "pause";
  if (action === "addgo") {
    const add = r3(String(b.gb ?? "").replace(",", "."));
    if (!(add > 0)) throw new XuiError("Quantité de Go invalide");
    if (!(x.total > 0)) throw new XuiError("Ce client a un quota illimité");
    const total = x.total + Math.round(add * GO);
    await xui.update(row.email, { totalGB: total, enable: !paused });
    await touch({ gb: r3(total / GO) });
    return { gb_added: add };
  }
  if (action === "extend") {
    const secs = Math.max(0, parseInt(b.duration_s) || 0);
    if (!secs) throw new XuiError("Durée invalide");
    if (!(x.expiry > 0)) throw new XuiError("Ce client n'a pas de date d'expiration");
    const exp = Math.max(Date.now(), x.expiry) + secs * 1000;
    await xui.update(row.email, { expiryTime: exp, enable: !paused });
    await touch({ expires_at: new Date(exp).toISOString() });
    return {};
  }
  if (action === "pause" || action === "resume") {
    await xui.update(row.email, { enable: action === "resume" });
    await touch({ state: action === "pause" ? "pause" : "actif" });
    return {};
  }
  if (action === "reset") { // admin : remet la conso à zéro
    await xui.resetTraffic(row.email);
    return {};
  }
  throw new XuiError("Action inconnue");
}
