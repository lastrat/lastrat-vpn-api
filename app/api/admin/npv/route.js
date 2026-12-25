// Admin · clients iPhone / NPV (3x-ui) : tous les clients, création, import des clients
// créés directement dans 3x-ui, actions, test de la liaison.
import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb, durationSecs } from "../../../../lib/helpers.js";
import { adminGuard } from "../../../../lib/admin-auth.js";
import { xui, xuiConfigured, xuiMissing, inboundIds, GO } from "../../../../lib/xui.js";
import { listNpv, createNpv, actNpv, linkServer, pickHost, npvLink, statusPath } from "../../../../lib/npv.js";
export const dynamic = "force-dynamic";

const status = () => ({ configured: xuiConfigured(), missing: xuiMissing(), inbound_ids: inboundIds() });

export async function GET(req) {
  const g = adminGuard(req, bad); if (g) return g;
  const url = new URL(req.url);
  if (url.searchParams.get("test")) {
    if (!xuiConfigured()) return json({ ok: true, ...status(), test: { ok: false, error: "Variables manquantes : " + xuiMissing().join(", ") } });
    const t0 = Date.now();
    try {
      const list = await xui.list();
      const inb = await xui.inbounds();
      // Diagnostic : réponse brute de 3x-ui (identifiants masqués) pour le client le plus récent
      const { data: last } = await db.from("npv_clients").select("email").order("created_at", { ascending: false }).limit(1);
      const email = (last && last[0] && last[0].email) || (list[0] && list[0].email);
      const lx = list.find(x => x.email === email);
      const sample = email ? { email, lu: lx ? { up: lx.up, down: lx.down, total: lx.total, enable: lx.enable, conso_trouvee: lx.hasTraffic } : null, raw: await xui.raw(email) } : null;
      return json({ ok: true, ...status(), test: { ok: true, ms: Date.now() - t0, clients: list.length, inbounds: inb, sample } });
    } catch (e) { return json({ ok: true, ...status(), test: { ok: false, error: e.message } }); }
  }
  const { data: res } = await db.from("resellers").select("id,name");
  if (!xuiConfigured()) return json({ ok: true, ...status(), items: [], unlinked: [], resellers: res || [] });
  const d = await listNpv();
  if (d.error) return bad(d.error, 500);
  return json({ ok: true, ...status(), items: d.items, unlinked: d.unlinked, xui_error: d.xui_error, servers: d.servers, resellers: res || [] });
}

export async function POST(req) {
  const g = adminGuard(req, bad); if (g) return g;
  if (!xuiConfigured()) return bad("3x-ui non configuré : " + xuiMissing().join(", "), 503);
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const resellerId = b.reseller_id ? Number(b.reseller_id) : null;

  // Import d'un client existant de 3x-ui (créé dans le panneau) pour le suivre ici.
  if (b.action === "import") {
    let x;
    try { x = await xui.get(String(b.email || "")); } catch (e) { return bad(e.message, 502); }
    if (!x) return bad("Client introuvable dans 3x-ui");
    if (!x.uuid) return bad("UUID du client illisible dans la réponse 3x-ui");
    const { data: servers } = await db.from("servers").select("*");
    const srv = linkServer(servers, b.server_id);
    const { data: same } = srv ? await db.from("npv_clients").select("server_id,host_hdr").eq("server_id", srv.id) : { data: [] };
    const { data: row, error } = await db.from("npv_clients").insert({
      email: x.email, uuid: x.uuid, name: String(b.name || x.email).slice(0, 60), reseller_id: resellerId,
      gb: Math.round(x.total / GO * 1000) / 1000, expires_at: x.expiry > 0 ? new Date(x.expiry).toISOString() : null,
      limit_ip: x.limitIp || 0, server_id: srv ? srv.id : null, host_hdr: srv ? pickHost(srv, same) : null, state: x.enable ? "actif" : "pause",
    }).select("*").single();
    if (error) return bad(/duplicate|unique/i.test(error.message) ? "Déjà importé" : "Import impossible : " + error.message, 400);
    return json({ ok: true, client: { ...row, link: npvLink(row, servers), status_path: statusPath(row.id) } });
  }

  const gb = parseGb(b.gb); // 0 = illimité (admin uniquement)
  try {
    const row = await createNpv({ name: b.name || "Client", gb, secs: durationSecs(b), limitIp: parseInt(b.limit_ip) || 0, resellerId, serverId: b.server_id, note: b.note });
    return json({ ok: true, client: row });
  } catch (e) { return bad(e.message, 502); }
}

export async function PATCH(req) {
  const g = adminGuard(req, bad); if (g) return g;
  if (!xuiConfigured()) return bad("3x-ui non configuré", 503);
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  const { data: row } = await db.from("npv_clients").select("*").eq("id", b.id).maybeSingle();
  if (!row) return bad("Client introuvable", 404);
  if (b.action === "assign") { // rattacher à un revendeur (ou à l'admin)
    await db.from("npv_clients").update({ reseller_id: b.reseller_id ? Number(b.reseller_id) : null }).eq("id", row.id);
    return json({ ok: true });
  }
  try { await actNpv(row, b.action, b); } catch (e) { return bad(e.message, 502); }
  return json({ ok: true });
}
