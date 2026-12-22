import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";
const FIVE_MIN = 5 * 60 * 1000;

// GET /api/admin/devices?filter=all|online|config|noconfig|suspended|banned&q=...&page=0
export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const u = new URL(req.url);
  const filter = u.searchParams.get("filter") || "all";
  const q = (u.searchParams.get("q") || "").trim();
  const page = Math.max(0, parseInt(u.searchParams.get("page")) || 0);
  const size = 50;

  let query = db.from("devices").select("*", { count: "exact" });
  if (filter === "banned") query = query.eq("banned", true);
  if (filter === "suspended") query = query.eq("suspended", true);
  if (filter === "online") query = query.gte("last_seen", new Date(Date.now() - FIVE_MIN).toISOString()).eq("banned", false).eq("vpn_on", true);
  if (q) query = query.or(`hwid.ilike.%${q}%,model.ilike.%${q}%,note.ilike.%${q}%,promo.ilike.%${q}%`);
  query = query.order("last_seen", { ascending: false, nullsFirst: false }).range(page * size, page * size + size - 1);
  const { data: devs, count } = await query;

  // Configs actives par appareil
  const hwids = (devs || []).map((d) => d.hwid);
  let configs = [];
  if (hwids.length) {
    const { data } = await db.from("configs").select("hwid,client_name,gb,used_bytes,state").in("hwid", hwids).eq("state", "actif");
    configs = data || [];
  }
  const now = Date.now();
  let items = (devs || []).map((d) => {
    const cfgs = configs.filter((c) => c.hwid === d.hwid);
    return {
      hwid: d.hwid, model: d.model || "", label: d.label || "", note: d.note || "", promo: d.promo || "",
      banned: !!d.banned, suspended: !!d.suspended,
      // VPN allumé au dernier sync (migration 005) ; sans la colonne : app ouverte récemment
      online: !d.banned && !!d.last_seen && (now - new Date(d.last_seen).getTime() < FIVE_MIN) && (d.vpn_on ?? true),
      active_cid: d.active_cid || null,
      used: Number(d.total_bytes || 0), last_seen: d.last_seen,
      configs: cfgs.map((c) => ({ name: c.client_name, gb: c.gb, used: Number(c.used_bytes || 0) })),
    };
  });
  // Filtres dépendant des configs (appliqués après jointure)
  if (filter === "config") items = items.filter((i) => i.configs.length);
  if (filter === "noconfig") items = items.filter((i) => !i.configs.length);

  return json({ ok: true, items, total: count || items.length, page });
}

// PATCH { hwid, action: ban|unban|suspend|resume|reset|note|rename|addgo, ... }
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const hwid = String(b.hwid || "").trim();
  if (!hwid) return bad("HWID requis");
  const patch = {};
  switch (b.action) {
    case "ban": patch.banned = true; break;
    case "unban": patch.banned = false; break;
    case "suspend": patch.suspended = true; break;
    case "resume": patch.suspended = false; break;
    case "reset": patch.total_bytes = 0; break;
    case "note": patch.note = String(b.note || ""); break;
    case "rename": patch.label = String(b.label || ""); break;
    case "addgo": {
      const go = Math.max(0, parseInt(b.gb) || 0);
      const { data: cfgs } = await db.from("configs").select("id,gb,rev").eq("hwid", hwid).eq("state", "actif");
      for (const c of cfgs || []) await db.from("configs").update({ gb: Number(c.gb || 0) + go, rev: Number(c.rev || 1) + 1 }).eq("id", c.id);
      return json({ ok: true, added: go, configs: (cfgs || []).length });
    }
    default: return bad("Action inconnue");
  }
  await db.from("devices").update(patch).eq("hwid", hwid);
  return json({ ok: true });
}

// DELETE /api/admin/devices?hwid=...
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const hwid = new URL(req.url).searchParams.get("hwid");
  if (!hwid) return bad("HWID requis");
  await db.from("devices").delete().eq("hwid", hwid);
  return json({ ok: true });
}
