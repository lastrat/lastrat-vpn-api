import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

const row = (b) => ({
  name: String(b.name || "Serveur").slice(0, 80),
  host: String(b.host || b.conn?.host || "").trim(),
  port: parseInt(b.port || b.conn?.port) || 443,
  uuid: b.uuid || b.conn?.uuid || "",
  protocol: (b.protocol || b.conn?.protocol || "vless").toUpperCase(),
  carrier: b.carrier || b.conn?.carrier || "all",
  country: b.country || b.conn?.country || "",
  capacity: b.capacity === undefined || b.capacity === "" ? 50 : Math.max(0, parseInt(b.capacity) || 0), // indicatif, 0 = illimité
  state: b.state || "actif",
  is_global: !!b.is_global,
  conn: b.conn && typeof b.conn === "object" ? b.conn : {},
});

// Un serveur a changé : on incrémente la rev des configs en service pour que les apps
// reçoivent le nouveau blob au prochain sync (et rebasculent si c'est la config active).
async function bumpConfigs() {
  const { data } = await db.from("configs").select("id,rev").in("state", ["actif", "pause"]);
  const rows = data || [];
  for (let i = 0; i < rows.length; i += 25)
    await Promise.all(rows.slice(i, i + 25).map(c => db.from("configs").update({ rev: Number(c.rev || 1) + 1 }).eq("id", c.id)));
}

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const { data } = await db.from("servers").select("*").order("id");
  return json({ ok: true, items: data || [] });
}
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const { data, error } = await db.from("servers").insert(row(b)).select("*").single();
  if (error) return bad(error.message, 500);
  await bumpConfigs();
  return json({ ok: true, server: data });
}
export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  if (b.action === "toggle") { const { data: s } = await db.from("servers").select("state").eq("id", b.id).single(); await db.from("servers").update({ state: s?.state === "actif" ? "panne" : "actif" }).eq("id", b.id); await bumpConfigs(); return json({ ok: true }); }
  const { error } = await db.from("servers").update(row(b)).eq("id", b.id);
  if (error) return bad(error.message, 500);
  await bumpConfigs();
  return json({ ok: true });
}
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const id = new URL(req.url).searchParams.get("id"); if (!id) return bad("id requis");
  await db.from("servers").delete().eq("id", id);
  await bumpConfigs();
  return json({ ok: true });
}
