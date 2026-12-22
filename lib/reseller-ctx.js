// Contexte commun des routes revendeur : jeton valide + compte actif.
import { db } from "./supabase.js";
import { bad } from "./helpers.js";
import { verifyToken, bearer } from "./reseller-auth.js";

export async function resellerCtx(req) {
  const t = verifyToken(bearer(req));
  if (!t) return { err: bad("Non authentifié", 401) };
  const { data: r } = await db.from("resellers").select("*").eq("id", t.rid).maybeSingle();
  if (!r || !r.active) return { err: bad("Compte indisponible", 403) };
  return { r };
}
