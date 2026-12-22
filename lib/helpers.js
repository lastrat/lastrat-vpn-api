import { encryptBlob } from "./crypto.js";
const unix = (iso) => iso ? Math.floor(new Date(iso).getTime() / 1000) : 0;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });
const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

const truthy = (v) => v === true || v === 1 || v === "1" || v === "true";

// Construit le bloc de connexion déchiffré par l'app, à partir d'une ligne `servers`.
// Même forme que la config locale créée par l'app (saveLocalConfig) pour que le moteur Xray la lise pareil.
function serverConn(srv) {
  const c = (srv.conn && typeof srv.conn === "object") ? srv.conn : {};
  const transport = String(c.transport || "ws").toLowerCase();
  const sni = String(c.sni || "").trim();
  return {
    // Identité
    name: srv.name || "", protocol: String(c.protocol || srv.protocol || "vless").toLowerCase(),
    carrier: c.carrier || srv.carrier || "all",
    country: c.country || srv.country || "",
    host: String(c.host || srv.host || "").trim(), port: Number(c.port || srv.port || 443),
    // Identifiants
    uuid: String(c.uuid || srv.uuid || "").trim(), alterId: Number(c.alterId || 0),
    user: c.user || "", pass: c.pass || "",
    encryption: c.encryption || "none", flow: c.flow || "",
    method: c.method || "aes-256-gcm",
    // Transport / sécurité (l'app nomme "raw" le transport tcp, et prend le SNI comme Host par défaut)
    transport: transport === "tcp" ? "raw" : transport, security: String(c.security || "tls").toLowerCase(),
    host_hdr: String(c.host_hdr || "").trim() || sni, path: c.path || "/",
    sni, fp: c.fp || "chrome", alpn: c.alpn || "",
    pbk: c.pbk || "", sid: c.sid || "", spx: c.spx || "",
    // TLS avancé
    pinnedSha256: c.pinnedSha256 || "", verifyCertName: c.verifyCertName || "",
    finalmask: c.finalmask || "", allowInsecure: truthy(c.allowInsecure), antiDpi: truthy(c.antiDpi),
    // WireGuard / SSH / divers
    mode: c.mode || "", payload: c.payload || "", dns: c.dns || "",
    wgPriv: c.wgPriv || "", wgPub: c.wgPub || "", wgAddr: c.wgAddr || "10.0.0.2/32",
  };
}

// Serveurs d'une config : principal + secours (actifs uniquement).
function pickServers(cfg, servers) {
  const act = (servers || []).filter(s => s.state === "actif");
  const main = act.find(s => s.id === cfg.server_id) || act[0];
  const backup = act.find(s => s.id === cfg.server_backup && s !== main)
    || act.find(s => s !== main && (s.conn?.allow_failover !== false));
  return [main, backup].filter(Boolean);
}

// Une config en clair, telle que l'app l'affiche (cid, name, gb, used, exp, state…) + ses serveurs.
// Les champs du serveur principal sont aussi recopiés à la racine (même forme qu'une config locale).
function configEntry(cfg, servers, hwid) {
  const eps = pickServers(cfg, servers).map(s => serverConn(s));
  const main = eps[0] || {};
  return {
    ...main,
    cid: cfg.id, name: cfg.client_name || "Client", plan: cfg.plan_name || "",
    gb: cfg.gb || 0, used: Number(cfg.used_bytes || 0), exp: unix(cfg.expires_at),
    down_mbps: cfg.down_mbps || 0, up_mbps: cfg.up_mbps || 0,
    state: cfg.state || "actif", quota_mode: cfg.quota_mode || "commun",
    mode: main.protocol === "ssh" ? (main.mode || "") : (cfg.quota_mode || "commun"),
    rev: cfg.rev || 1, max_devices: cfg.max_devices || 1,
    carrier: main.carrier || "all", sni: main.sni || "",
    server: eps[0] || null, servers: eps, backup: eps[1] || null,
  };
}

// Blob chiffré d'UNE config. Il déchiffre en la config à plat (cid à la racine) ET contient
// aussi "configs": [config] : l'app le lit quel que soit le format qu'elle attend.
function configBlob(cfg, servers, hwid) {
  const e = configEntry(cfg, servers, hwid);
  return encryptBlob({ ...e, configs: [e] }, hwid);
}

// Compat : config lisible + son blob.
function buildConfig(cfg, servers, hwid) {
  const e = configEntry(cfg, servers, hwid);
  return { ...e, blob: configBlob(cfg, servers, hwid) };
}

const isExpired = (cfg) => !!cfg.expires_at && new Date(cfg.expires_at).getTime() <= Date.now();

function cmpVer(a, b) { const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return 1; if ((pa[i] || 0) < (pb[i] || 0)) return -1; } return 0; }
export { unix, json, bad, serverConn, pickServers, buildConfig, configEntry, configBlob, cmpVer, isExpired, truthy };