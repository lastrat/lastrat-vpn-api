import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const [{ data: groups }, { data: members }, { data: cfgs }] = await Promise.all([
    db.from("groups").select("*").order("id"),
    db.from("group_members").select("group_id,hwid"),
    db.from("configs").select("group_id").eq("state", "actif"),
  ]);
  const items = (groups || []).map((gr) => ({
    id: gr.id, name: gr.name, note: gr.note || "", created: gr.created_at,
    hwids: (members || []).filter((m) => m.group_id === gr.id).map((m) => m.hwid),
    configs: (cfgs || []).filter((c) => c.group_id === gr.id).length,
  }));
  return json({ ok: true, items });
}
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const { data, error } = await db.from("groups").insert({ name: String(b.name || "Groupe").slice(0, 80), note: b.note || null }).select("*").single();
  if (error) return bad(error.message, 500);
  return json({ ok: true, group: { ...data, hwids: [], configs: 0 } });
}
// PATCH { id, action: rename|note|add|remove, ... }
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  if (b.action === "rename") await db.from("groups").update({ name: String(b.name || "Groupe").slice(0, 80) }).eq("id", b.id);
  else if (b.action === "note") await db.from("groups").update({ note: String(b.note || "") }).eq("id", b.id);
  else if (b.action === "add") {
    const hwids = (Array.isArray(b.hwids) ? b.hwids : String(b.hwids || "").split(/[\s,;]+/)).map((h) => String(h).trim()).filter(Boolean);
    if (hwids.length) await db.from("group_members").upsert(hwids.map((h) => ({ group_id: b.id, hwid: h })), { onConflict: "group_id,hwid" });
    return json({ ok: true, added: hwids.length });
  } else if (b.action === "remove") { await db.from("group_members").delete().eq("group_id", b.id).eq("hwid", String(b.hwid || "")); }
  else return bad("Action inconnue");
  return json({ ok: true });
}
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const id = new URL(req.url).searchParams.get("id"); if (!id) return bad("id requis");
  await db.from("groups").delete().eq("id", id);
  return json({ ok: true });
}
