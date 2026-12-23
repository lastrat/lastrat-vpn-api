-- ============================================================
--  Lastrat VPN · Clients iPhone / NPV Tunnel gérés dans 3x-ui
--  A coller dans Supabase > SQL Editor > Run (après 001 à 010).
--  Idempotent : réexécutable sans risque.
--
--  3x-ui reste la référence pour le quota, l'expiration, la conso et l'activation.
--  Cette table garde ce que 3x-ui ne connaît pas : le revendeur propriétaire,
--  le nom du client, le serveur / Host utilisés pour fabriquer le lien fronté.
-- ============================================================

create table if not exists npv_clients (
  id          bigserial primary key,
  email       text not null unique,                 -- identifiant du client dans 3x-ui
  uuid        text,                                 -- UUID VLESS (dans le lien)
  name        text not null default 'Client',
  reseller_id bigint references resellers(id) on delete set null,  -- null = créé par l'admin
  gb          numeric(12,3) not null default 0,     -- quota total vendu (Go)
  expires_at  timestamptz,                          -- null = sans expiration
  limit_ip    int not null default 0,               -- appareils simultanés (0 = illimité)
  server_id   bigint references servers(id) on delete set null,
  host_hdr    text,                                 -- Host WebSocket attribué (répartition)
  state       text not null default 'actif',        -- actif | pause
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists npv_clients_reseller_idx on npv_clients(reseller_id);

-- Accès uniquement via l'API (service_role) : aucune policy pour anon.
alter table npv_clients enable row level security;
