// Actions d'un revendeur sur SES PROPRES clients uniquement (isolation stricte par reseller_id).
import { db } from "../../../../lib/supabase.js";
import { json, bad, parseGb, addGb } from "../../../../lib/helpers.js";
import { verifyToken, bearer } from "../../../../lib/reseller-auth.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  const t = verifyToken(bearer(req)); if (!t) return bad("Non authentifié", 401);
  let b; try { b = await req.json(); } catch { return bad("JSON invalide"); }
  if (!b.id) return bad("id requis");
  // La config doit appartenir à ce revendeur.
  const { data: c } = await db.from("configs").select("*").eq("id", b.id).eq("reseller_id", t.rid).maybeSingle();
  if (!c) return bad("Client introuvable", 404);
  const { data: r } = await db.from("resellers").select("*").eq("id", t.rid).maybeSingle();
  if (!r || !r.active) return bad("Compte indisponible", 403);
  const rev = Number(c.rev || 1) + 1;

  switch (b.action) {
    case "addgo": {
      const go = parseGb(b.gb); if (!go) return bad("Quantité de Go invalide");
      if (Number(r.credit_gb) < go) return bad(`Crédit insuffisant : ${go} Go requis, ${r.credit_gb} Go disponibles`, 402);
      await db.from("configs").update({ gb: addGb(c.gb, go), rev }).eq("id", c.id);
      await db.from("resellers").update({ credit_gb: addGb(r.credit_gb, -go) }).eq("id", r.id);
      return json({ ok: true, credit_left: addGb(r.credit_gb, -go) });
    }
    case "extend": {
      const days = Math.max(1, parseInt(b.days) || 30);
      const base = c.expires_at ? new Date(c.expires_at).getTime() : Date.now();
      await db.from("configs").update({ expires_at: new Date(base + days * 86400e3).toISOString(), rev }).eq("id", c.id);
      return json({ ok: true });
    }
    case "reset": await db.from("configs").update({ used_bytes: 0, rev }).eq("id", c.id); return json({ ok: true });
    case "pause": await db.from("configs").update({ state: "pause", rev }).eq("id", c.id); return json({ ok: true });
    case "resume": await db.from("configs").update({ state: "actif", rev }).eq("id", c.id); return json({ ok: true });
    case "revoke": await db.from("configs").update({ state: "revoque", rev }).eq("id", c.id); return json({ ok: true });
    case "rename": await db.from("configs").update({ client_name: String(b.name || "Client").slice(0, 60) }).eq("id", c.id); return json({ ok: true });
    default: return bad("Action inconnue");
  }
}
