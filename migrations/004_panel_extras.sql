-- ============================================================
--  Lastrat VPN · Colonnes complémentaires pour le Control Center
--  A coller dans Supabase > SQL Editor > Run (après 001, 002, 003).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Appareils : suspension, code promo, note interne
alter table devices add column if not exists suspended boolean not null default false;
alter table devices add column if not exists promo     text;
alter table devices add column if not exists note      text;

-- Groupes : note descriptive
alter table groups  add column if not exists note text;

-- Revendeurs : note interne (téléphone, commission…)
alter table resellers add column if not exists note text;

-- Recharges data : durée de validité (jours, 0 = illimitée)
alter table data_codes add column if not exists valid_days integer not null default 0;

-- Génère un code promo pour les appareils qui n'en ont pas encore
update devices set promo = upper(substring(encode(gen_random_bytes(4),'hex') from 1 for 5))
where promo is null;
