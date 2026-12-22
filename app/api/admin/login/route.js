import { json, bad } from "../../../../lib/helpers.js";
import { checkAdmin, signAdmin } from "../../../../lib/admin-auth.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  let body; try { body = await req.json(); } catch { return bad("JSON invalide"); }
  const res = await checkAdmin(body.username, body.password);
  if (!res.ok) return bad(res.error || "Identifiants invalides", 401);
  return json({ ok: true, token: signAdmin(1) });
}
