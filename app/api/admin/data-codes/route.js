import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";
const pick = () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 34)];
const rid4 = () => Array.from({ length: 4 }, pick).join("");

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const { data } = await db.from("data_codes").select("*").order("created_at", { ascending: false }).limit(300);
  return json({ ok: true, items: data || [] });
}
export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const code = "DATA-" + rid4() + "-" + rid4();
  const { data, error } = await db.from("data_codes").insert({
    code, hwid: b.hwid ? String(b.hwid).trim() : null,
    mo: Math.max(0, parseInt(b.mo) || 0), valid_days: Math.max(0, parseInt(b.valid_days) || 0),
    note: b.note || null, used: false,
  }).select("*").single();
  if (error) return bad(error.message, 500);
  return json({ ok: true, code: data });
}
export async function DELETE(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const code = new URL(req.url).searchParams.get("code"); if (!code) return bad("code requis");
  await db.from("data_codes").delete().eq("code", code);
  return json({ ok: true });
}
