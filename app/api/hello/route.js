import { db } from "../../../lib/supabase.js";
import { json, bad, configBlob, cmpVer } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  const platform = String(body.platform || "android");
  const version = String(body.version || "1.0.0");
  if (!hwid) return bad("hwid requis");

  // 1. appareil
  await db.from("devices").upsert({ hwid, last_seen: new Date().toISOString() }, { onConflict: "hwid" });
  const { data: dev } = await db.from("devices").select("*").eq("hwid", hwid).maybeSingle();
  if (dev?.banned) return json({ blocked: true, banned: true, error: "Appareil banni", device_message: "Contactez le support." });

  // 2. groupes de l'appareil
  const { data: gm } = await db.from("group_members").select("group_id").eq("hwid", hwid);
  const groupIds = (gm || []).map(g => g.group_id);

  // 3. configs visibles par cet appareil (requêtes paramétrées : pas de HWID dans un filtre texte)
  const vis = ["actif", "pause"];
  const qs = [
    db.from("configs").select("*").in("state", vis).eq("hwid", hwid),
    db.from("configs").select("*").in("state", vis).eq("is_global", true),
  ];
  if (groupIds.length) qs.push(db.from("configs").select("*").in("state", vis).in("group_id", groupIds));
  const seen = new Set(), cfgs = [];
  for (const r of await Promise.all(qs)) for (const c of r.data || []) if (!seen.has(c.id)) { seen.add(c.id); cfgs.push(c); }

  // 4. serveurs
  const { data: servers } = await db.from("servers").select("*").eq("state", "actif");
  const srv = servers || [];
  // Chaque config assignée porte son propre blob (config à plat + configs:[config]).
  const assigned_configs = (cfgs || []).map(c => ({ cid: c.id, rev: c.rev || 1, blob: configBlob(c, srv, hwid) }));

  // 5. réglages + mise à jour + paiement
  const { data: settings } = await db.from("settings").select("*").eq("id", 1).maybeSingle();
  const { data: ver } = await db.from("app_versions").select("*").eq("platform", platform).maybeSingle();
  let update = null;
  if (ver) {
    const hasNew = cmpVer(ver.latest_version, version) > 0;
    const mustUpdate = ver.must_update && cmpVer(ver.min_version, version) > 0;
    update = { latest_version: ver.latest_version, changelog: ver.changelog || "", download_url: ver.download_url || "", update_available: hasNew, must_update: mustUpdate, warning_update: false };
  }

  // 6. quota appareil (somme des configs liées à ce hwid)
  const mine = (cfgs || []).filter(c => c.hwid === hwid);
  const total = mine.reduce((a, c) => a + (c.gb || 0) * 1073741824, 0);
  const used = mine.reduce((a, c) => a + Number(c.used_bytes || 0), 0);

  return json({
    ok: true, assigned_configs, blocked: false,
    total_bytes: total, left_bytes: Math.max(0, total - used),
    announcement: settings?.announcement || "", device_message: "",
    socials: settings?.socials || {}, update,
  });
}
export async function OPTIONS() { return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST,OPTIONS", "access-control-allow-headers": "content-type" } }); }