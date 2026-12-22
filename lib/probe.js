// Test réel d'un serveur, côté API : reproduit ce que fait Xray dans l'app.
//   1. TCP vers host:port
//   2. TLS avec le SNI (et allowInsecure) si security=tls
//   3. Upgrade WebSocket avec l'en-tête Host + path si transport=ws / httpupgrade
//   4. VLESS (UUID) ou Trojan (mot de passe) : vraie requête HTTP vers generate_204 à travers le tunnel
// Renvoie { ok, level, steps:[{step, ok, ms, info}], latency_ms, error }.
import net from "net";
import tls from "tls";
import crypto from "crypto";

const TARGET_HOST = "www.gstatic.com", TARGET_PORT = 80;
const HTTP_REQ = `GET /generate_204 HTTP/1.1\r\nHost: ${TARGET_HOST}\r\nUser-Agent: lastrat-probe\r\nConnection: close\r\n\r\n`;
const isIp = (h) => net.isIP(String(h || "")) !== 0;
const short = (s, n = 160) => { s = String(s || ""); return s.length > n ? s.slice(0, n) + "…" : s; };
const truthy = (v) => v === true || v === 1 || v === "1" || v === "true";

// Normalise la config (colonnes + conn) comme serverConn().
export function probeTarget(srv) {
  const c = (srv.conn && typeof srv.conn === "object") ? srv.conn : (srv || {});
  const transport = String(c.transport || "ws").toLowerCase();
  const sni = c.sni || "";
  return {
    protocol: String(c.protocol || srv.protocol || "vless").toLowerCase(),
    host: String(c.host || srv.host || "").trim(),
    port: Number(c.port || srv.port || 443),
    uuid: String(c.uuid || srv.uuid || "").trim(),
    pass: String(c.pass || ""),
    transport: transport === "tcp" ? "raw" : transport,
    security: String(c.security || "tls").toLowerCase(),
    sni, host_hdr: c.host_hdr || sni || "",
    path: c.path || "/", alpn: c.alpn || "", verifyCertName: c.verifyCertName || "",
    allowInsecure: truthy(c.allowInsecure),
  };
}

function uuidBytes(u) {
  const h = String(u).replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(h)) return null;
  return Buffer.from(h, "hex");
}

// Requête VLESS : ver(0) + uuid(16) + addons(0) + cmd TCP(1) + port + type domaine(2) + domaine
function vlessHeader(uuid) {
  const d = Buffer.from(TARGET_HOST);
  const port = Buffer.alloc(2); port.writeUInt16BE(TARGET_PORT);
  return Buffer.concat([Buffer.from([0]), uuid, Buffer.from([0, 1]), port, Buffer.from([2, d.length]), d]);
}
// Requête Trojan : hex(sha224(pass)) CRLF cmd(1) atyp(3) len domaine port CRLF
function trojanHeader(pass) {
  const d = Buffer.from(TARGET_HOST);
  const port = Buffer.alloc(2); port.writeUInt16BE(TARGET_PORT);
  const h = crypto.createHash("sha224").update(pass).digest("hex");
  return Buffer.concat([Buffer.from(h + "\r\n"), Buffer.from([1, 3, d.length]), d, port, Buffer.from("\r\n")]);
}

// Trame WebSocket client (binaire, masquée).
function wsFrame(payload) {
  const len = payload.length, mask = crypto.randomBytes(4);
  let head;
  if (len < 126) head = Buffer.from([0x82, 0x80 | len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x82; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x82; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
  const body = Buffer.from(payload);
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
  return Buffer.concat([head, mask, body]);
}
// Extrait les trames serveur complètes ; renvoie { data, closed, rest }.
function wsParse(buf) {
  const out = []; let closed = false, off = 0;
  while (buf.length - off >= 2) {
    const op = buf[off] & 0x0f, masked = buf[off + 1] & 0x80;
    let len = buf[off + 1] & 0x7f, p = off + 2;
    if (len === 126) { if (buf.length < p + 2) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (buf.length < p + 8) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    let mk = null; if (masked) { if (buf.length < p + 4) break; mk = buf.subarray(p, p + 4); p += 4; }
    if (buf.length < p + len) break;
    let data = Buffer.from(buf.subarray(p, p + len));
    if (mk) for (let i = 0; i < data.length; i++) data[i] ^= mk[i % 4];
    if (op === 0x8) closed = true; else if (op === 0x1 || op === 0x2 || op === 0x0) out.push(data);
    off = p + len;
  }
  return { data: Buffer.concat(out), closed, rest: buf.subarray(off) };
}

// Petit lecteur de flux avec délai.
function reader(sock) {
  let buf = Buffer.alloc(0), ended = false, err = null, waiters = [];
  const wake = () => { const w = waiters; waiters = []; w.forEach(f => f()); };
  sock.on("data", d => { buf = Buffer.concat([buf, d]); wake(); });
  sock.on("end", () => { ended = true; wake(); });
  sock.on("close", () => { ended = true; wake(); });
  sock.on("error", e => { err = e; ended = true; wake(); });
  return {
    get buf() { return buf; }, set buf(v) { buf = v; },
    get ended() { return ended; }, get err() { return err; },
    wait(ms) { return new Promise(res => { const t = setTimeout(() => { waiters = waiters.filter(f => f !== go); res(false); }, ms); const go = () => { clearTimeout(t); res(true); }; waiters.push(go); }); },
  };
}

function connectTcp(host, port, ms) {
  return new Promise((res, rej) => {
    const s = net.connect({ host, port });
    const t = setTimeout(() => { s.destroy(); rej(new Error(`Délai dépassé (${ms} ms) vers ${host}:${port}`)); }, ms);
    s.once("connect", () => { clearTimeout(t); res(s); });
    s.once("error", e => { clearTimeout(t); rej(e); });
  });
}
// Reproduit la config TLS que l'app donne à Xray (DevsVpnService) :
//  serverName = SNI (ou l'hôte) ; ALPN = alpn, sinon http/1.1 pour ws/httpupgrade ;
//  certificat vérifié contre verifyCertName, sinon — si allowInsecure et SNI ≠ hôte — contre l'HÔTE
//  (verifyPeerCertByName), sinon contre le SNI. allowInsecure ne désactive donc PAS la vérification.
function upgradeTls(sock, t, ms) {
  return new Promise((res, rej) => {
    const sniName = t.sni || t.host;
    const servername = isIp(sniName) ? undefined : sniName;
    const list = t.alpn ? t.alpn.split(",").map(s => s.trim()).filter(Boolean) : [];
    const alpn = list.length ? list : (t.transport === "ws" || t.transport === "httpupgrade" ? ["http/1.1"] : undefined);
    const verifyName = t.verifyCertName || (t.allowInsecure && t.host && sniName.toLowerCase() !== t.host.toLowerCase() ? t.host : sniName);
    const s = tls.connect({ socket: sock, servername, ALPNProtocols: alpn, rejectUnauthorized: true, checkServerIdentity: (_h, cert) => tls.checkServerIdentity(verifyName, cert) });
    const tm = setTimeout(() => { s.destroy(); rej(new Error("Délai dépassé pendant la poignée TLS")); }, ms);
    s.once("secureConnect", () => { clearTimeout(tm); res(s); });
    s.once("error", e => { clearTimeout(tm); rej(e); });
  });
}

export async function probeServer(srv, { timeoutMs = 7000 } = {}) {
  const t = probeTarget(srv);
  const steps = [];
  const t0 = Date.now();
  const step = (name, ok, ms, info) => steps.push({ step: name, ok, ms, info: info || "" });
  const done = (ok, level, error) => ({ ok, level, target: { protocol: t.protocol, host: t.host, port: t.port, transport: t.transport, security: t.security, sni: t.sni, host_hdr: t.host_hdr, path: t.path, allowInsecure: t.allowInsecure }, steps, latency_ms: Date.now() - t0, error: error || null });
  if (!t.host) return done(false, "config", "Hôte manquant");

  let sock;
  // 1. TCP
  let s0 = Date.now();
  try { sock = await connectTcp(t.host, t.port, timeoutMs); step("tcp", true, Date.now() - s0, `${t.host}:${t.port}`); }
  catch (e) { step("tcp", false, Date.now() - s0, e.message); return done(false, "tcp", `Serveur injoignable : ${e.message}`); }

  try {
    // 2. TLS
    if (t.security === "tls") {
      s0 = Date.now();
      try { sock = await upgradeTls(sock, t, timeoutMs); step("tls", true, Date.now() - s0, `SNI ${t.sni || t.host}${t.allowInsecure && t.sni && t.sni !== t.host ? ` · certificat vérifié sur ${t.host} (allowInsecure)` : ""}`); }
      catch (e) {
        const hint = /altname/i.test(e.message) && !t.allowInsecure && t.sni && t.sni !== t.host ? " — cochez « Allow Insecure » (le certificat sera alors vérifié sur l'adresse)" : (/self.signed|unable to verify|expired/i.test(e.message) ? " — certificat non reconnu : l'app le refusera aussi" : "");
        step("tls", false, Date.now() - s0, short(e.message) + hint); return done(false, "tls", `Échec TLS : ${short(e.message)}${hint}`);
      }
    } else if (t.security === "reality") {
      step("tls", true, 0, "REALITY : poignée non testable ici, TCP OK");
      return done(true, "tcp", null);
    }

    const rd = reader(sock);
    const wsLike = t.transport === "ws" || t.transport === "httpupgrade";
    const framed = t.transport === "ws"; // httpupgrade : octets bruts après le 101
    // 3. WebSocket
    if (wsLike) {
      s0 = Date.now();
      const key = crypto.randomBytes(16).toString("base64");
      const path = t.path.startsWith("/") ? t.path : "/" + t.path;
      const hostHdr = t.host_hdr || t.sni || t.host;
      sock.write(`GET ${path} HTTP/1.1\r\nHost: ${hostHdr}\r\nUser-Agent: Mozilla/5.0\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      const deadline = Date.now() + timeoutMs;
      while (rd.buf.indexOf("\r\n\r\n") < 0 && !rd.ended && Date.now() < deadline) await rd.wait(deadline - Date.now());
      const idx = rd.buf.indexOf("\r\n\r\n");
      if (idx < 0) { step("websocket", false, Date.now() - s0, rd.err?.message || "Pas de réponse HTTP"); return done(false, "websocket", "Aucune réponse à l'upgrade WebSocket (Host / path ?)"); }
      const head = rd.buf.subarray(0, idx).toString("latin1");
      rd.buf = rd.buf.subarray(idx + 4);
      const status = head.split("\r\n")[0];
      if (!/^HTTP\/1\.[01] 101/.test(status)) {
        step("websocket", false, Date.now() - s0, `${status} (Host: ${hostHdr}, path: ${path})`);
        return done(false, "websocket", `Le serveur a refusé le WebSocket : ${status}. Vérifiez Host (${hostHdr}) et path (${path}).`);
      }
      step("websocket", true, Date.now() - s0, `101 Switching Protocols (Host: ${hostHdr}, path: ${path})`);
    } else if (t.transport !== "raw") {
      step("transport", true, 0, `Transport ${t.transport} : test de bout en bout non pris en charge, TCP/TLS OK`);
      return done(true, t.security === "tls" ? "tls" : "tcp", null);
    }

    // 4. Protocole
    let header;
    if (t.protocol === "vless") {
      const u = uuidBytes(t.uuid);
      if (!u) { step("vless", false, 0, "UUID invalide"); return done(false, "config", "UUID VLESS invalide (format attendu xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)"); }
      header = vlessHeader(u);
    } else if (t.protocol === "trojan") {
      if (!t.pass) { step("trojan", false, 0, "Mot de passe manquant"); return done(false, "config", "Mot de passe Trojan manquant"); }
      header = trojanHeader(t.pass);
    } else {
      step(t.protocol, true, 0, "Protocole non testable de bout en bout ici, connexion OK");
      return done(true, wsLike ? "websocket" : (t.security === "tls" ? "tls" : "tcp"), null);
    }

    s0 = Date.now();
    const payload = Buffer.concat([header, Buffer.from(HTTP_REQ)]);
    sock.write(framed ? wsFrame(payload) : payload);
    let got = Buffer.alloc(0), closed = false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (framed) { const p = wsParse(rd.buf); rd.buf = p.rest; got = Buffer.concat([got, p.data]); closed = closed || p.closed; }
      else { got = Buffer.concat([got, rd.buf]); rd.buf = Buffer.alloc(0); }
      const txt = got.toString("latin1");
      if (/HTTP\/1\.[01] \d{3}/.test(txt) || closed || rd.ended) break;
      await rd.wait(deadline - Date.now());
    }
    // VLESS : la réponse commence par [version, longueur addons, ...addons]
    let body = got;
    if (t.protocol === "vless" && got.length >= 2) body = got.subarray(2 + got[1]);
    const m = body.toString("latin1").match(/HTTP\/1\.[01] (\d{3})/);
    if (m) {
      step(t.protocol, true, Date.now() - s0, `Tunnel OK, réponse HTTP ${m[1]} de ${TARGET_HOST}`);
      return done(true, "tunnel", null);
    }
    const why = t.protocol === "vless" ? "UUID refusé par Xray (ou client absent de l'inbound)" : "mot de passe refusé";
    step(t.protocol, false, Date.now() - s0, got.length ? `Réponse inattendue (${got.length} o)` : `Connexion fermée sans réponse : ${why}`);
    return done(false, t.protocol, `Le serveur a fermé le tunnel : ${why}`);
  } finally {
    try { sock.destroy(); } catch { }
  }
}
