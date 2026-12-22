import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  await db.from("payment_settings").update({
    om_number: b.om_number ?? null, om_name: b.om_name ?? null,
    momo_number: b.momo_number ?? null, momo_name: b.momo_name ?? null,
    instructions: b.instructions ?? null,
  }).eq("id", 1);
  return json({ ok: true });
}
