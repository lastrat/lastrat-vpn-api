import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

const row = (b) => ({
  name: String(b.name || "Forfait").slice(0, 80),
  description: b.description || "",
  price: parseInt(b.price) || 0,
  gb: parseGb(b.gb),
  duration_days: parseInt(b.duration_days ?? b.d) || 0,
  max_devices: parseInt(b.max_devices ?? b.dev) || 1,
  down_mbps: parseInt(b.down_mbps ?? b.down) || 0,
  up_mbps: parseInt(b.up_mbps ?? b.up) || 0,
  badge_color: b.badge_color || b.color || null,
  active: b.active !== false,
});

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const { data } = await db.from("plans").select("*").order("sort_order");
  return json({ ok: true, items: data || [] });
}
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const { data, error } = await db.from("plans").insert(row(b)).select("*").single();
  if (error) return bad(error.message, 500);
  return json({ ok: true, plan: data });
}
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  if (b.action === "toggle") { const { data: p } = await db.from("plans").select("active").eq("id", b.id).single(); await db.from("plans").update({ active: !p?.active }).eq("id", b.id); return json({ ok: true }); }
  const { error } = await db.from("plans").update(row(b)).eq("id", b.id);
  if (error) return bad(error.message, 500);
  return json({ ok: true });
}
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const id = new URL(req.url).searchParams.get("id"); if (!id) return bad("id requis");
  // Les codes et commandes déjà créés avec ce forfait sont conservés (plan_id → null, plan_name gardé).
  const { error } = await db.from("plans").delete().eq("id", id);
  if (error) return bad(error.message, 500);
  return json({ ok: true });
}
