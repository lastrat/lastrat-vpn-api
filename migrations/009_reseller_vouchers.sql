-- ============================================================
--  Lastrat VPN · Bons de recharge créés par les revendeurs
--  A coller dans Supabase > SQL Editor > Run (après 001 à 008).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Revendeur qui a créé le bon (le volume est débité de son crédit, remboursé s'il annule un bon inutilisé)
alter table data_codes add column if not exists reseller_id bigint references resellers(id) on delete set null;
create index if not exists data_codes_reseller_idx on data_codes (reseller_id);
