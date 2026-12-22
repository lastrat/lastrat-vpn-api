-- ============================================================
--  Lastrat VPN · Historique du trafic (graphiques du tableau de bord)
--  A coller dans Supabase > SQL Editor > Run (après 001 à 006).
--  Idempotent : réexécutable sans risque.
-- ============================================================

-- Trafic remonté par les apps (/api/sync), agrégé par tranche de 5 minutes. Conservé 35 jours.
create table if not exists traffic_5m (
  bucket timestamptz primary key,
  bytes  bigint  not null default 0,
  syncs  integer not null default 0
);
alter table traffic_5m enable row level security;   -- accès uniquement via la clé service (API)

-- Ajout atomique (plusieurs appareils synchronisent en même temps)
create or replace function add_traffic(p_bytes bigint) returns void language plpgsql as $$
begin
  insert into traffic_5m (bucket, bytes, syncs)
  values (to_timestamp(floor(extract(epoch from now()) / 300) * 300), greatest(p_bytes, 0), 1)
  on conflict (bucket) do update set bytes = traffic_5m.bytes + excluded.bytes, syncs = traffic_5m.syncs + 1;
  delete from traffic_5m where bucket < now() - interval '35 days';
end $$;

-- Série agrégée : pas de p_step secondes, décalage horaire p_off secondes (ex. 3600 = UTC+1)
create or replace function traffic_series(p_from timestamptz, p_step integer, p_off integer default 0)
returns table (t bigint, bytes bigint) language sql stable as $$
  select (floor((extract(epoch from bucket) + p_off) / p_step) * p_step - p_off)::bigint as t, sum(bytes)::bigint
  from traffic_5m where bucket >= p_from group by 1 order by 1;
$$;

-- Pas d'accès public (anon / authenticated) : seule l'API (service_role) les appelle.
revoke execute on function add_traffic(bigint) from public, anon, authenticated;
revoke execute on function traffic_series(timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function add_traffic(bigint) to service_role;
grant execute on function traffic_series(timestamptz, integer, integer) to service_role;
