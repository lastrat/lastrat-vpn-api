// Diagnostic temporaire : montre ce que l'app reçoit pour un code donné,
// SANS exposer de secret (host masqué, UUID réduit à présent/absent). À supprimer après.
import { db } from "../../../../lib/supabase.js";
import { json, serverConn, configBlob } from "../../../../lib/helpers.js";
import { decryptBlob } from "../../../../lib/crypto.js";
export const dynamic = "force-dynamic";

const mask = (s) => { s = String(s || ""); if (!s) return "(vide)"; return s.length <= 4 ? "•".repeat(s.length) : s.slice(0, 2) + "•".repeat(Math.max(1, s.length - 4)) + s.slice(-2); };

export async function GET(req) {
  const u = new URL(req.url);
  const code = (u.searchParams.get("code") || "").toUpperCase();
  const hwid = u.searchParams.get("hwid") || "";

  const { data: servers } = await db.from("servers").select("*");
  const active = (servers || []).filter(s => s.state === "actif");
  const { data: cfg } = await db.from("configs").select("*").eq("code", code).maybeSingle();

  // Simule EXACTEMENT la réponse /api/redeem avec le code déployé
  let redeem_contient_blob = false, blob_cles_racine = null, cid_present = false, cid_valeur = null, endpoint_principal = null;
  if (cfg) {
    const blob = configBlob(cfg, active, hwid);
    const resp = { ok: true, blob };
    redeem_contient_blob = Object.prototype.hasOwnProperty.call(resp, "blob");
    try {
      const dec = decryptBlob(blob, hwid);
      blob_cles_racine = Object.keys(dec);
      cid_present = Object.prototype.hasOwnProperty.call(dec, "cid"); cid_valeur = dec.cid;
      const e0 = dec.servers && dec.servers[0];
      if (e0) endpoint_principal = { protocole: e0.protocol, host: mask(e0.host), port: e0.port, uuid_present: !!e0.uuid, transport: e0.transport, security: e0.security, sni: e0.sni, path: e0.path, host_hdr: e0.host_hdr || "(vide)", encryption: e0.encryption, flow: e0.flow || "(vide)", fp: e0.fp, alpn: e0.alpn || "(vide)", allowInsecure: e0.allowInsecure };
    } catch (e) { blob_cles_racine = "erreur déchiffrement: " + e.message; }
  }

  return json({
    ok: true,
    serveurs_actifs: active.length,
    config_trouvee: !!cfg,
    config_etat: cfg?.state, config_hwid: cfg?.hwid,
    // >>> l'info clé : la réponse redeem contient-elle "blob" à la racine ?
    redeem_contient_blob,
    blob_cles_racine,     // doit contenir "cid","servers"...
    cid_present, cid_valeur,  // cid_present doit être true
    endpoint_principal,
  });
}