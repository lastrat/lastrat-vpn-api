import { db } from "../../../../lib/supabase.js";
import { json, bad } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { onlineCounts } from "../../../../lib/device.js";
import { hostLoad } from "../../../../lib/hosts.js";
import { npvStats } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";

// Un seul appel pour charger les tables de référence (sélecteurs, pages Serveurs/Groupes/Forfaits/Paiement).
export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const [servers, groups, members, plans, pay, settings, live] = await Promise.all([
    db.from("servers").select("*").order("id"),
    db.from("groups").select("*").order("id"),
    db.from("group_members").select("group_id,hwid"),
    db.from("plans").select("*").order("sort_order"),
    db.from("payment_settings").select("*").eq("id", 1).maybeSingle(),
    db.from("settings").select("*").eq("id", 1).maybeSingle(),
    onlineCounts(),
  ]);
  const npv = await npvStats(); // connectés iPhone (3x-ui) rattachés à leur serveur
  const mem = members.data || [];
  const hl = await hostLoad(servers.data || []); // codes par Host (serveurs multi-Host)
  const groupsOut = (groups.data || []).map((gr) => ({ ...gr, hwids: mem.filter((m) => m.group_id === gr.id).map((m) => m.hwid) }));
  return json({
    ok: true,
    servers: (servers.data || []).map((s) => ({ ...s, online: (live.byServer[s.id] || 0) + ((npv && npv.by_server[s.id]) || 0), online_npv: (npv && npv.by_server[s.id]) || 0, host_load: hl.load[s.id] || null })),
    hosts_tracking: hl.ok,
    live: { tracking: live.tracking, local: live.local, total: live.total },
    groups: groupsOut,
    plans: plans.data || [],
    payment: pay.data || null,
    settings: settings.data || null,
  });
}
