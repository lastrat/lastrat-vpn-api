// Client minimal de l'API 3x-ui (fork avec /panel/api/clients/*).
// Variables d'environnement (Vercel) :
//   XUI_URL         URL du panneau, chemin secret compris (ex. https://IP:2087/CHEMIN)
//   XUI_TOKEN       jeton API (Settings → Security → API Token), envoyé en Bearer
//   XUI_INBOUND_IDS id(s) de l'inbound VLESS où attacher les clients (ex. "1" ou "1,3")
// Toutes les réponses 3x-ui ont la forme { success, msg, obj }.
// totalGB est en OCTETS dans 3x-ui (malgré son nom), expiryTime en millisecondes (0 = illimité).

export const GO = 1073741824;

export class XuiError extends Error {}

const base = () => String(process.env.XUI_URL || "").trim().replace(/\/+$/, "");
const token = () => String(process.env.XUI_TOKEN || "").trim();
export const inboundIds = () => String(process.env.XUI_INBOUND_IDS || process.env.XUI_INBOUND_ID || "")
  .split(/[\s,;]+/).map(Number).filter(n => Number.isInteger(n) && n > 0);
export const xuiConfigured = () => !!(base() && token() && inboundIds().length);
export function xuiMissing() {
  const m = [];
  if (!base()) m.push("XUI_URL");
  if (!token()) m.push("XUI_TOKEN");
  if (!inboundIds().length) m.push("XUI_INBOUND_IDS");
  return m;
}

async function call(method, path, body, ms = 15000) {
  if (!base() || !token()) throw new XuiError("3x-ui non configuré (variables " + xuiMissing().join(", ") + " manquantes sur Vercel)");
  let r, text;
  try {
    r = await fetch(base() + path, {
      method, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(ms),
      headers: { authorization: "Bearer " + token(), accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    text = await r.text();
  } catch (e) {
    throw new XuiError("Panneau 3x-ui injoignable (" + (e.name === "TimeoutError" ? "délai dépassé" : (e.cause?.code || e.message)) + ")");
  }
  if (r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) throw new XuiError("3x-ui refuse l'accès (" + r.status + ") : vérifiez XUI_TOKEN et le chemin secret dans XUI_URL");
  if (r.status === 404) throw new XuiError("3x-ui : route introuvable (" + path + ") — vérifiez le chemin secret dans XUI_URL");
  let j;
  try { j = JSON.parse(text); } catch { throw new XuiError("3x-ui a répondu " + r.status + " sans JSON : vérifiez XUI_URL"); }
  if (!r.ok || j.success === false) throw new XuiError("3x-ui : " + (j.msg || ("erreur " + r.status)));
  return j.obj;
}

const isUuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const arr = (o) => Array.isArray(o) ? o : (o && (o.items || o.clients || o.list || o.rows || o.data)) || [];

// Normalise un client 3x-ui, quelle que soit la forme renvoyée ({client, inboundIds, traffic}, à plat, etc.).
export function normClient(x) {
  if (!x || typeof x !== "object") return null;
  const c = x.client && typeof x.client === "object" ? { ...x, ...x.client } : x;
  const t = x.traffic || x.clientTraffic || c.traffic || {};
  const num = (...v) => { for (const n of v) { const k = Number(n); if (Number.isFinite(k) && n !== null && n !== undefined && n !== "") return k; } return 0; };
  const email = c.email || t.email;
  if (!email) return null;
  return {
    email: String(email),
    uuid: [c.uuid, c.id, c.password].find(isUuid) || "",
    enable: c.enable !== false && t.enable !== false,
    total: num(c.totalGB, c.total, t.total),
    expiry: num(c.expiryTime, t.expiryTime),
    up: num(t.up, c.up), down: num(t.down, c.down),
    limitIp: num(c.limitIp),
    inboundIds: x.inboundIds || c.inboundIds || [],
  };
}

// Corps envoyé sous deux formes à la fois (à plat + { client }) : le serveur Go ignore les clés
// qu'il ne connaît pas, donc ça marche que l'endpoint attende un client à plat ou imbriqué.
const both = (fields, extra = {}) => ({ ...fields, client: fields, ...extra });

const enc = encodeURIComponent;
export const xui = {
  async list(ms) { return arr(await call("GET", "/panel/api/clients/list", undefined, ms)).map(normClient).filter(Boolean); },
  async get(email) { const o = await call("GET", "/panel/api/clients/get/" + enc(email)); return normClient(Array.isArray(o) ? o[0] : o); },
  async add({ email, uuid, totalBytes, expiryMs, limitIp, comment }) {
    const fields = { email, uuid, totalGB: Math.max(0, Math.round(totalBytes || 0)), expiryTime: Math.max(0, Math.round(expiryMs || 0)), enable: true, limitIp: Math.max(0, limitIp | 0), comment: comment || "" };
    if (!fields.uuid) delete fields.uuid;
    if (!fields.comment) delete fields.comment;
    return call("POST", "/panel/api/clients/add", both(fields, { inboundIds: inboundIds() }));
  },
  // Seuls les champs fournis changent (les champs omis gardent leur valeur côté 3x-ui).
  async update(email, fields) { return call("POST", "/panel/api/clients/update/" + enc(email), both(fields)); },
  async del(email) { return call("POST", "/panel/api/clients/del/" + enc(email)); },
  async resetTraffic(email) { return call("POST", "/panel/api/clients/resetTraffic/" + enc(email)); },
  async onlines(ms) { try { const o = await call("POST", "/panel/api/clients/onlines", undefined, ms); return new Set(arr(o).map(String)); } catch { return null; } },
  async inbounds() { try { return arr(await call("GET", "/panel/api/inbounds/list")).map(i => ({ id: i.id, remark: i.remark || "", protocol: i.protocol || "", port: i.port, enable: i.enable !== false })); } catch { return null; } },
};
