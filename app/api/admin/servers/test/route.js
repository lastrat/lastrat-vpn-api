// POST /api/admin/servers/test
//   { id }                    → teste un serveur enregistré
//   { all: true }             → teste tous les serveurs
//   { host, port, conn, … }   → teste une config non enregistrée (formulaire du panneau)
// Serveur à plusieurs Host : un test par Host (results[]).
import { db } from "../../../../../lib/supabase.js";
import { json, bad, hostList } from "../../../../../lib/helpers.js";
import { adminGuard } from "../../../../../lib/admin-auth.js";
import { probeServer } from "../../../../../lib/probe.js";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Un résultat par Host (un seul si le serveur n'en a qu'un)
async function probeAll(s, timeoutMs) {
  const list = hostList(s);
  if (list.length <= 1) return [{ id: s.id, name: s.name, ...(await probeServer({ ...s, conn: { ...(s.conn || {}), host_hdr: list[0] || "", host_hdrs: undefined } }, { timeoutMs })) }];
  return Promise.all(list.map(async (h) => ({
    id: s.id, name: `${s.name || "Serveur"} · Host ${h}`, host_hdr: h,
    ...(await probeServer({ ...s, conn: { ...(s.conn || {}), host_hdr: h, host_hdrs: undefined } }, { timeoutMs })),
  })));
}

export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }

  if (b.all) {
    const { data } = await db.from("servers").select("*").order("id");
    const results = (await Promise.all((data || []).map(s => probeAll(s, 6000)))).flat();
    return json({ ok: true, results });
  }
  if (b.id) {
    const { data: s } = await db.from("servers").select("*").eq("id", b.id).maybeSingle();
    if (!s) return bad("Serveur introuvable", 404);
    const results = await probeAll(s, 7000);
    return json({ ok: true, result: results[0], results });
  }
  const conn = b.conn && typeof b.conn === "object" ? b.conn : {};
  const srv = { name: "Formulaire", host: b.host, port: b.port, uuid: b.uuid, protocol: b.protocol, conn: { ...conn, host: b.host || conn.host, port: b.port || conn.port } };
  const results = await probeAll(srv, 7000);
  return json({ ok: true, result: results[0], results });
}
