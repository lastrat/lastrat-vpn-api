import { db } from "../../../lib/supabase.js";
import { json, bad, buildBundle } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  const raw = String(body.code || "").trim();
  if (!hwid || !raw) return bad("Code requis");

  // Recharge data : DATA-XXXX-XXXX
  if (/^DATA-/i.test(raw)) {
    const { data: dc } = await db.from("data_codes").select("*").eq("code", raw.toUpperCase()).maybeSingle();
    if (!dc) return bad("Code recharge introuvable");
    if (dc.used) return bad("Code déjà utilisé");
    if (dc.hwid && dc.hwid !== hwid) return bad("Code réservé à un autre appareil");
    await db.from("data_codes").update({ used: true, used_at: new Date().toISOString(), hwid }).eq("code", dc.code);
    // crédite la config active de l'appareil
    const { data: c } = await db.from("configs").select("id,gb").eq("hwid", hwid).eq("state", "actif").maybeSingle();
    if (c) await db.from("configs").update({ gb: (c.gb || 0) + Math.round(dc.mo / 1024) }).eq("id", c.id);
    return json({ ok: true, recharge: true });
  }

  // Code serveur : BLK-USER-...
  const { data: cfg } = await db.from("configs").select("*").eq("code", raw.toUpperCase()).maybeSingle();
  if (!cfg) return bad("Code introuvable");
  if (cfg.state === "revoque") return bad("Code révoqué");
  if (cfg.hwid && cfg.hwid !== hwid) return bad("Code déjà utilisé sur un autre appareil");
  if (!cfg.hwid) { await db.from("configs").update({ hwid, rev: (cfg.rev || 1) + 1 }).eq("id", cfg.id); cfg.hwid = hwid; }

  const { data: servers } = await db.from("servers").select("*").eq("state", "actif");
  const { data: all } = await db.from("configs").select("*").in("state", ["actif", "pause"]).or(`hwid.eq.${hwid},is_global.eq.true`);
  // L'app lit le blob à la racine : il déchiffre en { configs: [...] }, chaque config portant ses serveurs.
  const { blob } = buildBundle(all && all.length ? all : [cfg], servers || [], hwid);
  return json({ ok: true, blob });
}