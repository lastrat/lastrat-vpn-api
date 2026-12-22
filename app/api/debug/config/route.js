// Diagnostic (ADMIN uniquement) : montre ce que l'app reçoit pour un code donné,
// secrets masqués (host et UUID réduits). GET /api/debug/config?code=BLK-USER-...
import { db } from "../../../../lib/supabase.js";
import { json, bad, configEntry } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

const mask = (s) => { s = String(s || ""); if (!s) return "(vide)"; return s.length <= 4 ? "•".repeat(s.length) : s.slice(0, 2) + "•".repeat(Math.max(1, s.length - 4)) + s.slice(-2); };
// Lit l'endpoint comme le moteur de l'app : racine (protocol, host, port, sni) + sous-objet "vless".
const view = (e) => e && ({
  nom: e.name, protocole: e.protocol, host: mask(e.host), port: e.port, sni: e.sni || "(vide → host)",
  uuid_present: !!(e.vless?.uuid || e.user), transport: e.vless?.transport, security: e.vless?.security,
  host_hdr: e.vless?.host_hdr || "(vide → SNI)", path: e.vless?.path, allowInsecure: e.vless?.allowInsecure,
  fp: e.vless?.fp, alpn: e.vless?.alpn || "(défaut)", operateur: e.carrier,
});

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const code = (new URL(req.url).searchParams.get("code") || "").trim().toUpperCase();
  const { data: servers } = await db.from("servers").select("*");
  const active = (servers || []).filter(s => s.state === "actif");
  const { data: cfg } = code ? await db.from("configs").select("*").eq("code", code).maybeSingle() : { data: null };
  const e = cfg ? configEntry(cfg, active, cfg.hwid || "") : null;
  return json({
    ok: true, serveurs_total: (servers || []).length, serveurs_actifs: active.length,
    config: cfg ? { trouvee: true, etat: cfg.state, hwid_lie: !!cfg.hwid, server_id: cfg.server_id, server_backup: cfg.server_backup, gb: cfg.gb, expire: cfg.expires_at } : { trouvee: false },
    serveur_principal: view(e?.servers?.[0]), serveur_secours: view(e?.servers?.[1]),
  });
}
