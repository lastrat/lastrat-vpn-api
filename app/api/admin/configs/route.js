import { db } from "../../../../lib/supabase.js";
import { json, bad, mkcode, parseGb, addGb, durationSecs, expiryIso } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { onlineCounts } from "../../../../lib/device.js";
export const dynamic = "force-dynamic";

const daysToIso = (d) => d > 0 ? new Date(Date.now() + d * 86400e3).toISOString() : null;

// GET /api/admin/configs?filter=all|active|paused|expired|revoked|global&q=&page=
export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const u = new URL(req.url);
  const filter = u.searchParams.get("filter") || "all";
  const q = (u.searchParams.get("q") || "").trim();
  const page = Math.max(0, parseInt(u.searchParams.get("page")) || 0);
  const size = 50;
  let query = db.from("configs").select("*", { count: "exact" });
  const map = { active: "actif", paused: "pause", expired: "expire", revoked: "revoque" };
  if (map[filter]) query = query.eq("state", map[filter]);
  if (filter === "global") query = query.eq("is_global", true);
  if (q) query = query.or(`code.ilike.%${q}%,client_name.ilike.%${q}%,hwid.ilike.%${q}%`);
  query = query.order("created_at", { ascending: false }).range(page * size, page * size + size - 1);
  const [{ data, count }, live] = await Promise.all([query, onlineCounts()]);
  const items = (data || []).map((c) => ({
    id: c.id, code: c.code, name: c.client_name || "Client", hwid: c.hwid || "",
    group_id: c.group_id, server_id: c.server_id, server_backup: c.server_backup,
    plan_name: c.plan_name || "", gb: c.gb || 0, used: Number(c.used_bytes || 0),
    mode: c.quota_mode, max_devices: c.max_devices, down: c.down_mbps, up: c.up_mbps,
    global: !!c.is_global, state: c.state, rev: c.rev, reseller_id: c.reseller_id, expires_at: c.expires_at,
    online: live.byConfig[c.id] || 0,
  }));
  return json({ ok: true, items, total: count || items.length, page });
}

// POST create (ou génération en lot avec qty)
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  let gb = parseGb(b.gb), secs = durationSecs(b), planName = b.plan_name || null, planId = b.plan_id || null;
  // Le forfait ne sert qu'à pré-remplir : les valeurs envoyées par le formulaire priment.
  if (planId) { const { data: p } = await db.from("plans").select("*").eq("id", planId).maybeSingle(); if (p) { planName = p.name; if (b.gb === undefined) gb = Number(p.gb) || 0; if (b.duration_s === undefined && b.days === undefined) secs = (p.duration_days || 0) * 86400 + (p.duration_hours || 0) * 3600 + (p.duration_minutes || 0) * 60; } }
  const qty = Math.min(50, Math.max(1, parseInt(b.qty) || 1));
  const base = {
    hwid: b.hwid ? String(b.hwid).trim() : null, group_id: b.group_id || null,
    server_id: b.server_id || null, server_backup: b.server_backup || null,
    plan_id: planId, plan_name: planName, gb, used_bytes: 0,
    quota_mode: b.mode || "commun", max_devices: Math.max(1, parseInt(b.max_devices) || 1),
    down_mbps: parseInt(b.down) || 0, up_mbps: parseInt(b.up) || 0,
    is_global: !!b.global, state: "actif", rev: 1, expires_at: expiryIso(secs),
  };
  const created = [];
  for (let i = 0; i < qty; i++) {
    const { data, error } = await db.from("configs").insert({ ...base, code: mkcode(), client_name: (b.name || "Client") + (qty > 1 ? " " + (i + 1) : "") }).select("id,code,client_name,gb").single();
    if (error) return bad(error.message, 500);
    created.push(data);
  }
  return json({ ok: true, created });
}

// PATCH { id, action, ... }
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const id = b.id; if (!id) return bad("id requis");
  const { data: c } = await db.from("configs").select("*").eq("id", id).maybeSingle();
  if (!c) return bad("Config introuvable", 404);
  const rev = Number(c.rev || 1) + 1;
  let patch = { rev };
  switch (b.action) {
    case "edit":
      patch = {
        rev, client_name: b.name ?? c.client_name, hwid: b.hwid !== undefined ? (b.hwid || null) : c.hwid,
        group_id: b.group_id !== undefined ? (b.group_id || null) : c.group_id,
        server_id: b.server_id !== undefined ? (b.server_id || null) : c.server_id,
        server_backup: b.server_backup !== undefined ? (b.server_backup || null) : c.server_backup,
        gb: b.gb !== undefined ? parseGb(b.gb) : c.gb,
        quota_mode: b.mode ?? c.quota_mode, max_devices: b.max_devices !== undefined ? Math.max(1, parseInt(b.max_devices) || 1) : c.max_devices,
        down_mbps: b.down !== undefined ? parseInt(b.down) || 0 : c.down_mbps, up_mbps: b.up !== undefined ? parseInt(b.up) || 0 : c.up_mbps,
        is_global: b.global !== undefined ? !!b.global : c.is_global,
      };
      if (b.duration === "set") patch.expires_at = daysToIso(Math.max(0, parseInt(b.days) || 0));
      if (b.duration === "add") patch.expires_at = new Date((c.expires_at ? new Date(c.expires_at).getTime() : Date.now()) + (parseInt(b.days) || 0) * 86400e3).toISOString();
      if (b.duration === "unlim") patch.expires_at = null;
      break;
    case "addgo": patch.gb = addGb(c.gb, parseGb(b.gb)); break;
    case "extend": patch.expires_at = new Date((c.expires_at ? new Date(c.expires_at).getTime() : Date.now()) + (parseInt(b.days) || 30) * 86400e3).toISOString(); break;
    case "reset": patch.used_bytes = 0; break;
    case "pause": patch.state = "pause"; break;
    case "resume": patch.state = "actif"; break;
    case "revoke": patch.state = "revoque"; break;
    case "duplicate": {
      const { data: dup } = await db.from("configs").insert({ ...c, id: undefined, code: mkcode(), used_bytes: 0, rev: 1, created_at: undefined }).select("id,code").single();
      return json({ ok: true, duplicated: dup });
    }
    default: return bad("Action inconnue");
  }
  await db.from("configs").update(patch).eq("id", id);
  return json({ ok: true, rev });
}

// DELETE /api/admin/configs?id=
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return bad("id requis");
  await db.from("configs").delete().eq("id", id);
  return json({ ok: true });
}
