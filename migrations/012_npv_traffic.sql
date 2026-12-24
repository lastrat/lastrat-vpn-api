-- ============================================================
--  Lastrat VPN · Conso des clients iPhone (3x-ui) dans les courbes de trafic
--  A coller dans Supabase > SQL Editor > Run (après 011).
--  Idempotent : réexécutable sans risque.
--
--  3x-ui ne garde pas d'historique : l'API relève la conso de chaque client
--  (dernier relevé ici) et ajoute l'écart à traffic_5m (migration 007).
--  null = jamais relevé : le premier relevé sert de point de départ (pas de pic).
-- ============================================================

alter table npv_clients add column if not exists used_bytes bigint;
