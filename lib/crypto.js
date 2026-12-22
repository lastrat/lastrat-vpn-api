import zlib from "zlib";
// Chiffrement des configs Lastrat VPN — compatible avec l'APK (DevsCrypto).
// Le "pepper" est compilé dans l'app : ne pas le changer sans recompiler l'APK.
import crypto from "crypto";
const PEPPER = process.env.APP_PEPPER || "DevsVpn_2026_Pepper_9xK4mQ2z";

const b64urlEnc = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlDec = (s) => {
  s = String(s).trim().replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Buffer.from(s, "base64");
};
const keyFor = (hwid) => crypto.createHash("sha256").update(PEPPER + ":" + hwid, "utf8").digest(); // 32 o → AES-256

// ---- BLKX1 : utilisé pour config.blob renvoyé par /api/hello et /api/redeem ----
function encryptBlob(obj, hwid) {
  const key = keyFor(hwid);
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  const tag = c.getAuthTag(); // 16 o
  return "BLKX1." + b64urlEnc(Buffer.concat([nonce, ct, tag]));
}
function decryptBlob(blob, hwid) {
  if (!String(blob).startsWith("BLKX1.")) throw new Error("Format de configuration invalide");
  const raw = b64urlDec(String(blob).slice(6));
  if (raw.length < 29) throw new Error("Blob corrompu");
  const key = keyFor(hwid), nonce = raw.subarray(0, 12), body = raw.subarray(12);
  const ct = body.subarray(0, body.length - 16), tag = body.subarray(body.length - 16);
  const d = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString("utf8"));
}

// ---- DV2 : lien devsvpn:// (partage/export) ----
function hmac512(key, msg) { return crypto.createHmac("sha512", key).update(msg).digest(); }
function gcmEnc(key, nonce, data, aad) { const c = crypto.createCipheriv("aes-256-gcm", key, nonce); if (aad) c.setAAD(aad); const ct = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([ct, c.getAuthTag()]); }
function makeDevsvpnUri(obj, hwid) {
  const pep = Buffer.from(PEPPER, "utf8");
  const salt = crypto.randomBytes(16), nIn = crypto.randomBytes(12), nOut = crypto.randomBytes(12);
  const kIn = hmac512(pep, Buffer.concat([salt, Buffer.from(":INNER256")])).subarray(0, 32);
  const kOut = hmac512(pep, Buffer.concat([salt, Buffer.from(":OUTER256")])).subarray(0, 32);
  
  const payload = zlib.deflateSync(Buffer.from(JSON.stringify(obj), "utf8"));
  const inner = gcmEnc(kIn, nIn, payload, Buffer.from("DV2-INNER"));
  const outer = gcmEnc(kOut, nOut, inner, Buffer.from("DV2-OUTER"));
  const buf = Buffer.concat([Buffer.from("DV2"), salt, nIn, nOut, outer]);
  return "devsvpn://" + b64urlEnc(buf);
}

export { encryptBlob, decryptBlob, makeDevsvpnUri, PEPPER };
