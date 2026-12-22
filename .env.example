// Diagnostic temporaire : montre ce que l'app reçoit pour un code donné,
// SANS exposer de secret (host masqué, UUID réduit à présent/absent). À supprimer après.
import { db } from "../../../../lib/supabase.js";
import { json, serverConn } from "../../../../lib/helpers.js";
export const dynamic = "force-dynamic";

const mask = (s) => { s = String(s || ""); if (!s) return "(vide)"; return s.length <= 4 ? "•".repeat(s.length) : s.slice(0, 2) + "•".repeat(Math.max(1, s.length - 4)) + s.slice(-2); };

export async function GET(req) {
  const u = new URL(req.url);
  const code = (u.searchParams.get("code") || "").toUpperCase();
  const hwid = u.searchParams.get("hwid") || "";

  const { data: servers } = await db.from("servers").select("*");
  const active = (servers || []).filter(s => s.state === "actif");
  const { data: cfg } = await db.from("configs").select("*").eq("code", code).maybeSingle();

  let endpoints = [];
  if (cfg) {
    const main = active.find(s => s.id === cfg.server_id) || active.find(s => s.state === "actif") || active[0];
    const backup = active.find(s => s.id === cfg.server_backup) || active.find(s => s !== main);
    endpoints = [main, backup].filter(Boolean).map(serverConn);
  }
  const e0 = endpoints[0];

  return json({
    ok: true,
    serveurs_total: (servers || []).length,
    serveurs_actifs: active.length,
    liste_serveurs: active.map(s => ({
      id: s.id, nom: s.name, protocole: s.protocol, etat: s.state,
      host_present: !!(s.host || s.conn?.host),
      uuid_present: !!(s.uuid || s.conn?.uuid),
      transport: s.conn?.transport || null, security: s.conn?.security || null,
      conn_vide: !s.conn || Object.keys(s.conn || {}).length === 0,
    })),
    config: cfg ? { trouvee: true, etat: cfg.state, hwid_lie: cfg.hwid, server_id: cfg.server_id, server_backup: cfg.server_backup, gb: cfg.gb } : { trouvee: false },
    endpoints_resolus: endpoints.length,
    endpoint_principal: e0 ? {
      protocole: e0.protocol, host: mask(e0.host), port: e0.port,
      uuid_present: !!e0.uuid, transport: e0.transport, security: e0.security,
      sni: e0.sni || "(vide)", path: e0.path, pbk_present: !!e0.pbk, sid_present: !!e0.sid,
      user_present: !!e0.user,
    } : null,
  });
}