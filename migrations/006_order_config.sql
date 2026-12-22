-- ============================================================
--  Lastrat VPN · Lien commande -> config créée à la validation
--  A coller dans Supabase > SQL Editor > Run (après 001 à 005).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Config (code BLK-USER-...) générée quand la commande est validée : évite une double activation.
alter table orders add column if not exists config_id bigint references configs(id) on delete set null;
