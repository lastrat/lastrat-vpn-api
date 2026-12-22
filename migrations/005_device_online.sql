-- ============================================================
--  Lastrat VPN · Suivi des connexions en direct
--  A coller dans Supabase > SQL Editor > Run (après 001 à 004).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Config actuellement sélectionnée dans l'app + VPN allumé ou non (envoyés à chaque /api/sync)
alter table devices add column if not exists active_cid bigint;
alter table devices add column if not exists vpn_on     boolean not null default false;

create index if not exists devices_online_idx on devices (vpn_on, last_seen);
