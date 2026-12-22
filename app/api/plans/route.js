import { db } from "../../../lib/supabase.js";
import { json } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function GET() {
  const { data: plans } = await db.from("plans").select("*").eq("active", true).order("sort_order");
  const { data: pay } = await db.from("payment_settings").select("*").eq("id", 1).maybeSingle();
  return json({
    ok: true,
    plans: (plans || []).map(p => ({ id: p.id, name: p.name, description: p.description, price: p.price ? p.price.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g," ") + " FCFA" : "", gb: p.gb, duration_days: p.duration_days, duration_hours: p.duration_hours, duration_minutes: p.duration_minutes, down_mbps: p.down_mbps, badge_color: p.badge_color, image_b64: p.image_b64 })),
    payment: pay ? { om_number: pay.om_number, om_name: pay.om_name, momo_number: pay.momo_number, momo_name: pay.momo_name, instructions: pay.instructions } : {},
  });
}
