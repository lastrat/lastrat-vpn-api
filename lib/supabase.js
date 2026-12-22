// Client Supabase côté serveur : utilise la clé service_role (jamais exposée au public).
import { createClient } from "@supabase/supabase-js";
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) console.warn("[lastrat] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants dans l'environnement");
const db = createClient(url || "http://invalid", key || "invalid", { auth: { persistSession: false } });
export { db };
