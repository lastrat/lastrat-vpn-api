// POST /api/admin/servers/test
//   { id }                    → teste un serveur enregistré
//   { all: true }             → teste tous les serveurs
//   { host, port, conn, … }   → teste une config non enregistrée (formulaire du panneau)
import { db } from "../../../../../lib/supabase.js";
import { json, bad } from "../../../../../lib/helpers.js";
import { adminGuard } from "../../../../../lib/admin-auth.js";
import { probeServer } from "../../../../../lib/probe.js";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }

  if (b.all) {
    const { data } = await db.from("servers").select("*").order("id");
    const results = await Promise.all((data || []).map(async (s) => ({ id: s.id, name: s.name, ...(await probeServer(s, { timeoutMs: 6000 })) })));
    return json({ ok: true, results });
  }
  if (b.id) {
    const { data: s } = await db.from("servers").select("*").eq("id", b.id).maybeSingle();
    if (!s) return bad("Serveur introuvable", 404);
    return json({ ok: true, result: { id: s.id, name: s.name, ...(await probeServer(s)) } });
  }
  const conn = b.conn && typeof b.conn === "object" ? b.conn : {};
  const srv = { host: b.host, port: b.port, uuid: b.uuid, protocol: b.protocol, conn: { ...conn, host: b.host || conn.host, port: b.port || conn.port } };
  return json({ ok: true, result: await probeServer(srv) });
}
