import { encryptBlob } from "./crypto.js";
const unix = (iso) => iso ? Math.floor(new Date(iso).getTime() / 1000) : 0;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });
const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

const truthy = (v) => v === true || v === 1 || v === "1" || v === "true";

const XRAY_PROTOS = ["vless", "vmess", "trojan", "shadowsocks", "socks", "http", "wireguard", "hysteria2", "hysteria"];

// Construit UN serveur ("endpoint") au format exact du moteur de l'APK (DevsVpnService) :
// mêmes clés que la config locale créée par l'app (saveLocalConfig) :
//  - racine : protocol, host, port, user, pass, sni, payload, mode, carrier, dns
//  - sous-objet "vless" (pour tous les protocoles Xray) : uuid, security, transport, path, host_hdr,
//    encryption, flow, fp, alpn, allowInsecure, password, pbk, sid, spx…
// Sans ce sous-objet, l'app retombe sur transport=tcp, sans WebSocket, sans Host ni UUID.
// Liste des Host (en-tête WebSocket / HTTP) d'un serveur : conn.host_hdrs (liste ou texte
// séparé par lignes / virgules), sinon conn.host_hdr seul. Sans doublons.
function hostList(srv) {
  const c = (srv && srv.conn && typeof srv.conn === "object") ? srv.conn : {};
  const split = (v) => Array.isArray(v) ? v : String(v || "").split(/[\s,;]+/);
  let raw = split(c.host_hdrs).filter(h => String(h || "").trim());
  if (!raw.length) raw = split(c.host_hdr); // champ texte du formulaire : un Host par ligne
  return [...new Set(raw.map(h => String(h || "").trim()).filter(Boolean))];
}
// Host utilisé par une config sur ce serveur : celui qui lui est attribué (configs.hosts),
// sinon répartition par id (rotation régulière) tant qu'aucune attribution n'est enregistrée.
function hostFor(cfg, srv) {
  const list = hostList(srv);
  if (list.length <= 1) return list[0] || "";
  const a = cfg && cfg.hosts && typeof cfg.hosts === "object" ? cfg.hosts[srv.id] : null;
  if (a && list.includes(a)) return a;
  return list[Math.abs(Number(cfg && cfg.id) || 0) % list.length];
}

function serverConn(srv, hostHdr) {
  const c = (srv.conn && typeof srv.conn === "object") ? srv.conn : {};
  const protocol = String(c.protocol || srv.protocol || "vless").toLowerCase();
  const transport = String(c.transport || "ws").toLowerCase();
  const sni = String(c.sni || "").trim();
  const uuid = String(c.uuid || srv.uuid || "").trim();
  const isProxy = protocol === "socks" || protocol === "http";
  const ep = {
    name: srv.name || "", country: c.country || srv.country || "",
    protocol, host: String(c.host || srv.host || "").trim(), port: Number(c.port || srv.port || 443),
    user: String((isProxy || protocol === "ssh" ? c.user : "") || uuid || c.user || "").trim(),
    pass: String(c.pass || "").trim(), sni,
    payload: String(c.payload || "").trim(),
    mode: String(c.mode || (protocol === "ssh" ? "" : "tcp")).trim(),
    carrier: String(c.carrier || srv.carrier || "all").toLowerCase(),
    dns: String(c.dns || "").trim(),
  };
  if (XRAY_PROTOS.includes(protocol)) {
    ep.vless = {
      uuid, alterId: Number(c.alterId || 0),
      security: String(c.security || "tls").toLowerCase(),
      transport: transport === "raw" ? "tcp" : transport,
      path: String(c.path || "/").trim(),
      host_hdr: String(hostHdr || hostList(srv)[0] || "").trim() || sni,
      encryption: String(c.encryption || (protocol === "vmess" ? "auto" : "none")).trim(),
      method: String(c.method || "aes-256-gcm").trim(),
      password: String(c.pass || "").trim(),
      flow: String(c.flow || "").trim(),
      fp: String(c.fp || "chrome").trim(), alpn: String(c.alpn || "").trim(),
      allowInsecure: truthy(c.allowInsecure),
      pinnedSha256: String(c.pinnedSha256 || "").trim(), verifyCertName: String(c.verifyCertName || "").trim(),
      finalmask: String(c.finalmask || "").trim(),
      pbk: String(c.pbk || "").trim(), sid: String(c.sid || "").trim(), spx: String(c.spx || "/").trim(),
      wgPriv: String(c.wgPriv || "").trim(), wgPub: String(c.wgPub || "").trim(), wgAddr: String(c.wgAddr || "10.0.0.2/32").trim(),
      antiDpi: truthy(c.antiDpi), dns: String(c.dns || "").trim(),
    };
  }
  return ep;
}

// Serveurs d'une config : principal + secours (actifs uniquement).
function pickServers(cfg, servers) {
  const act = (servers || []).filter(s => s.state === "actif");
  const main = act.find(s => s.id === cfg.server_id) || act[0];
  const backup = act.find(s => s.id === cfg.server_backup && s !== main)
    || act.find(s => s !== main && (s.conn?.allow_failover !== false));
  return [main, backup].filter(Boolean);
}

// État effectif d'une config (une config active dont la date est passée est "expire").
const isExpired = (cfg) => !!cfg.expires_at && new Date(cfg.expires_at).getTime() <= Date.now();
const effState = (cfg) => (cfg.state === "actif" && isExpired(cfg)) ? "expire" : (cfg.state || "actif");

// Contenu déchiffré du blob d'UNE config : objet à plat, "cid" à la racine (lu par ConfigStore.upsertConfig),
// "servers" = liste d'endpoints (lue par DevsVpnService), "backup" en secours.
// Les champs du serveur principal sont aussi à la racine : la racine est elle-même un endpoint valide.
function configEntry(cfg, servers, hwid) {
  const eps = pickServers(cfg, servers).map(s => serverConn(s, hostFor(cfg, s)));
  const main = eps[0] || {};
  return {
    ...main,
    cid: cfg.id, name: cfg.client_name || "Client", plan: cfg.plan_name || "",
    gb: Number(cfg.gb) || 0, used: Number(cfg.used_bytes || 0), exp: unix(cfg.expires_at),
    down_mbps: cfg.down_mbps || 0, up_mbps: cfg.up_mbps || 0,
    state: effState(cfg), quota_mode: cfg.quota_mode || "commun",
    rev: cfg.rev || 1, max_devices: cfg.max_devices || 1,
    servers: eps, backup: eps[1] || null,
  };
}

function configBlob(cfg, servers, hwid) {
  return encryptBlob(configEntry(cfg, servers, hwid), hwid);
}

// Élément de assigned_configs (hello/sync) : le blob + les "extra" lus par upsertConfig (rev, state, used).
function assignedItem(cfg, servers, hwid) {
  return { cid: cfg.id, rev: cfg.rev || 1, state: effState(cfg), used: Number(cfg.used_bytes || 0), blob: configBlob(cfg, servers, hwid) };
}

// Compat : config lisible + son blob.
function buildConfig(cfg, servers, hwid) {
  const e = configEntry(cfg, servers, hwid);
  return { ...e, blob: encryptBlob(e, hwid) };
}

function cmpVer(a, b) { const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return 1; if ((pa[i] || 0) < (pb[i] || 0)) return -1; } return 0; }
// Code client BLK-USER-XXXX-XXXX-XXXX (lettres/chiffres sans I/O ambigus)
const CODE_CH = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const rid4 = () => Array.from({ length: 4 }, () => CODE_CH[Math.floor(Math.random() * CODE_CH.length)]).join("");
const mkcode = () => "BLK-USER-" + rid4() + "-" + rid4() + "-" + rid4();

// Quota en Go décimal ("0.5", "0,2", 1.25) → nombre >= 0 arrondi au Mo près (3 décimales).
const parseGb = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0; };
const addGb = (a, b) => Math.round((Number(a || 0) + Number(b || 0)) * 1000) / 1000;

// Durée d'un compte en secondes : duration_s, ou days/hours/minutes/seconds (d/h/m/s). 0 = sans expiration.
const durationSecs = (b = {}) => {
  if (b.duration_s !== undefined) return Math.max(0, parseInt(b.duration_s) || 0);
  const n = (v) => Math.max(0, parseInt(v) || 0);
  return n(b.days ?? b.d) * 86400 + n(b.hours ?? b.h) * 3600 + n(b.minutes ?? b.m) * 60 + n(b.seconds ?? b.s);
};
const expiryIso = (secs) => secs > 0 ? new Date(Date.now() + secs * 1000).toISOString() : null;
const MO_PER_GB = 1024; // conversion des bons DATA (Mo) en Go, identique à /api/redeem

export { hostList, hostFor, durationSecs, expiryIso, MO_PER_GB, parseGb, addGb, mkcode, unix, json, bad, serverConn, pickServers, buildConfig, configEntry, configBlob, assignedItem, cmpVer, isExpired, effState, truthy };