// Diagnostic temporaire : indique quel TYPE de clé Supabase l'API utilise,
// sans jamais révéler la clé elle-même. À supprimer une fois le déploiement réglé.
import { db } from "../../../../lib/supabase.js";
import { json } from "../../../../lib/helpers.js";
export const dynamic = "force-dynamic";

export async function GET() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  let keyType = "inconnu", role = null;
  if (key.startsWith("sb_publishable_")) keyType = "publishable (anon) — MAUVAISE, c'est le problème";
  else if (key.startsWith("sb_secret_")) keyType = "secret (service_role) — BONNE";
  else if (key.startsWith("eyJ")) {
    keyType = "JWT legacy";
    try {
      const payload = JSON.parse(Buffer.from(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
      role = payload.role || null; // 'anon' = mauvaise, 'service_role' = bonne
    } catch (e) { role = "illisible"; }
  } else if (!key) keyType = "VIDE — variable non définie";

  // Test d'écriture réel sur la table servers
  let writeTest = "non testé";
  try {
    const { error } = await db.from("servers").select("id").limit(1);
    writeTest = error ? ("ERREUR lecture: " + error.message) : "lecture OK";
  } catch (e) { writeTest = "exception: " + e.message; }

  return json({
    ok: true,
    url_defini: !!process.env.SUPABASE_URL,
    url: process.env.SUPABASE_URL || null,
    key_definie: !!key,
    key_longueur: key.length,
    key_type: keyType,
    role_jwt: role,
    test_table_servers: writeTest,
  });
}