-- ============================================================
--  Lastrat VPN · Quotas décimaux (ex. 0.2 Go = forfait test 200 Mo)
--  A coller dans Supabase > SQL Editor > Run (après 001 à 007).
--  Idempotent : réexécutable sans risque (les valeurs entières existantes sont conservées).
-- ============================================================

alter table plans   alter column gb type numeric(12,3) using gb::numeric(12,3);
alter table configs alter column gb type numeric(12,3) using gb::numeric(12,3);
