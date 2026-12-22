import { encryptBlob } from "./crypto.js";
const unix = (iso) => iso ? Math.floor(new Date(iso).getTime() / 1000) : 0;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });
const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

// Construit le bloc de connexion déchiffré par l'app, à partir d'une ligne `servers`.
function serverConn(srv) {
  const c = (srv.conn && typeof srv.conn === "object") ? srv.conn : {};
  return {
    // Identité
    protocol: c.protocol || srv.protocol?.toLowerCase() || "vless",
    carrier: c.carrier || srv.carrier || "all",
    country: c.country || srv.country || "",
    host: c.host || srv.host, port: Number(c.port || srv.port || 443),
    // Identifiants
    uuid: c.uuid || srv.uuid || "", user: c.user || "", pass: c.pass || "",
    encryption: c.encryption || "none", flow: c.flow || "",
    method: c.method || "aes-256-gcm",
    // Transport / sécurité
    transport: c.transport || "ws", security: c.security || "tls",
    host_hdr: c.host_hdr || "", path: c.path || "/",
    sni: c.sni || "", fp: c.fp || "chrome", alpn: c.alpn || "",
    pbk: c.pbk || "", sid: c.sid || "", spx: c.spx || "",
    // TLS avancé
    pinnedSha256: c.pinnedSha256 || "", verifyCertName: c.verifyCertName || "",
    finalmask: c.finalmask || "", allowInsecure: !!c.allowInsecure, antiDpi: !!c.antiDpi,
    // WireGuard / SSH / divers
    mode: c.mode || "", payload: c.payload || "", dns: c.dns || "",
    wgPriv: c.wgPriv || "", wgPub: c.wgPub || "", wgAddr: c.wgAddr || "10.0.0.2/32",
  };
}

// Une config en clair (entrée du tableau "configs" DANS le blob déchiffré).
// Chaque config porte ses propres serveurs ("servers" + "backup").
function configEntry(cfg, servers, hwid) {
  const main = servers.find(s => s.id === cfg.server_id) || servers.find(s => s.state === "actif") || servers[0];
  const backup = servers.find(s => s.id === cfg.server_backup) || servers.find(s => s !== main && s.state === "actif" && (s.conn?.allow_failover !== false));
  const eps = [main, backup].filter(Boolean).map(s => serverConn(s));
  return {
    cid: cfg.id, name: cfg.client_name || "Client", plan: cfg.plan_name || "",
    gb: cfg.gb || 0, used: Number(cfg.used_bytes || 0), exp: unix(cfg.expires_at),
    down_mbps: cfg.down_mbps || 0, up_mbps: cfg.up_mbps || 0,
    state: cfg.state || "actif", mode: cfg.quota_mode || "commun", rev: cfg.rev || 1,
    carrier: eps[0]?.carrier || "all", sni: eps[0]?.sni || "",
    servers: eps, backup: eps[1] || null,
  };
}

// Paquet chiffré attendu par l'app : { blob } où blob déchiffre en { configs: [ ... ] }.
function buildBundle(cfgs, servers, hwid) {
  const configs = (cfgs || []).map(c => configEntry(c, servers, hwid));
  return { blob: encryptBlob({ configs }, hwid), configs };
}

// Compat : ancienne fonction, renvoie une config avec son propre blob paquet.
function buildConfig(cfg, servers, hwid) {
  const e = configEntry(cfg, servers, hwid);
  return { ...e, blob: encryptBlob({ configs: [e] }, hwid) };
}

function cmpVer(a, b) { const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return 1; if ((pa[i] || 0) < (pb[i] || 0)) return -1; } return 0; }
export { unix, json, bad, serverConn, buildConfig, configEntry, buildBundle, cmpVer };