import { db } from "../../../lib/supabase.js";
import { json, bad, configBlob, isExpired } from "../../../lib/helpers.js";
import { ensureHosts } from "../../../lib/hosts.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  const raw = String(body.code || "").trim().toUpperCase();
  if (!hwid || !raw) return bad("Code requis");

  // Recharge data : DATA-XXXX-XXXX
  if (/^DATA-/.test(raw)) {
    const { data: dc } = await db.from("data_codes").select("*").eq("code", raw).maybeSingle();
    if (!dc) return bad("Code recharge introuvable");
    if (dc.used) return bad("Code déjà utilisé");
    if (dc.hwid && dc.hwid !== hwid) return bad("Code réservé à un autre appareil");
    if (dc.valid_days > 0 && dc.created_at && Date.now() > new Date(dc.created_at).getTime() + dc.valid_days * 86400e3) return bad("Code recharge expiré");
    // Config de l'appareil à créditer (la plus récente active).
    const { data: list } = await db.from("configs").select("id,gb,rev").eq("hwid", hwid).eq("state", "actif").order("created_at", { ascending: false }).limit(1);
    const c = list && list[0];
    if (!c) return bad("Aucune config active sur cet appareil : activez d'abord un code BLK-USER");
    // On marque le code utilisé seulement s'il ne l'était pas (évite le double usage), puis on crédite.
    const { data: claimed } = await db.from("data_codes").update({ used: true, used_at: new Date().toISOString(), hwid }).eq("code", dc.code).eq("used", false).select("code");
    if (!claimed || !claimed.length) return bad("Code déjà utilisé");
    const add = Math.round((dc.mo || 0) / 1024 * 1000) / 1000; // Mo → Go exact (200 Mo = 0.195 Go), plus d'arrondi à 1 Go
    await db.from("configs").update({ gb: Math.round((Number(c.gb || 0) + add) * 1000) / 1000, rev: (c.rev || 1) + 1 }).eq("id", c.id);
    return json({ ok: true, recharge: true, added_gb: add, cid: c.id });
  }

  // Code serveur : BLK-USER-...
  const { data: cfg } = await db.from("configs").select("*").eq("code", raw).maybeSingle();
  if (!cfg) return bad("Code introuvable");
  if (cfg.state === "revoque") return bad("Code révoqué");
  if (cfg.state === "expire" || isExpired(cfg)) return bad("Code expiré");
  if (cfg.hwid && cfg.hwid !== hwid) return bad("Code déjà utilisé sur un autre appareil");
  if (!cfg.hwid) {
    // Liaison atomique : seulement si personne ne l'a pris entre-temps.
    const { data: bound } = await db.from("configs").update({ hwid, rev: (cfg.rev || 1) + 1 }).eq("id", cfg.id).is("hwid", null).select("*");
    if (!bound || !bound.length) return bad("Code déjà utilisé sur un autre appareil");
    Object.assign(cfg, bound[0]);
  }

  const { data: servers } = await db.from("servers").select("*").eq("state", "actif");
  if (!servers || !servers.length) return bad("Aucun serveur actif : contactez le support");
  await ensureHosts([cfg], servers); // Host le moins chargé si le serveur en a plusieurs
  return json({ ok: true, cid: cfg.id, rev: cfg.rev || 1, blob: configBlob(cfg, servers, hwid) });
}
