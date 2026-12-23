import { db } from "../../../lib/supabase.js";
import { json, bad, assignedItem, cmpVer } from "../../../lib/helpers.js";
import { ensureHosts } from "../../../lib/hosts.js";
import { visibleConfigs, blockedResponse, deviceQuota } from "../../../lib/device.js";
export const dynamic = "force-dynamic";

// Requête de l'app : { hwid, platform, version }
export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(body.hwid || "").trim();
  const platform = String(body.platform || "android");
  const version = String(body.version || "1.0.0");
  if (!hwid) return bad("hwid requis");

  // 1. appareil
  await db.from("devices").upsert({ hwid, last_seen: new Date().toISOString() }, { onConflict: "hwid" });
  const { data: dev } = await db.from("devices").select("*").eq("hwid", hwid).maybeSingle();
  const blocked = blockedResponse(dev); if (blocked) return blocked;

  // 2. configs + serveurs : chaque config porte son blob + rev/state/used (lus par l'app)
  const cfgs = await visibleConfigs(hwid);
  const { data: servers } = await db.from("servers").select("*").eq("state", "actif");
  if (servers?.length) await ensureHosts(cfgs, servers); // Host le moins chargé si le serveur en a plusieurs
  const assigned_configs = servers?.length ? cfgs.map(c => assignedItem(c, servers, hwid)) : [];

  // 3. réglages + mise à jour
  const { data: settings } = await db.from("settings").select("*").eq("id", 1).maybeSingle();
  const { data: ver } = await db.from("app_versions").select("*").eq("platform", platform).maybeSingle();
  let update = null;
  if (ver) {
    const hasNew = cmpVer(ver.latest_version, version) > 0;
    const mustUpdate = !!ver.must_update && cmpVer(ver.min_version, version) > 0;
    update = { latest_version: ver.latest_version, changelog: ver.changelog || "", download_url: ver.download_url || "", update_available: hasNew, must_update: mustUpdate, warning_update: false };
  }

  return json({
    ok: true, blocked: false, assigned_configs, ...deviceQuota(cfgs, hwid),
    announcement: settings?.announcement || "", device_message: dev?.note || "",
    socials: settings?.socials || {}, update,
  });
}
export async function OPTIONS() { return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST,OPTIONS", "access-control-allow-headers": "content-type" } }); }
