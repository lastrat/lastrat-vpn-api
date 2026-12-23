-- ============================================================
--  Lastrat VPN · Plusieurs Host (en-tête WebSocket) par serveur, répartis entre les codes
--  A coller dans Supabase > SQL Editor > Run (après 001 à 009).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Host attribué à chaque code, par serveur : { "<server_id>": "lastrat2.ai.studio" }.
-- Choisi automatiquement (le moins utilisé) et conservé, pour que le client garde toujours le même Host.
alter table configs add column if not exists hosts jsonb not null default '{}'::jsonb;
