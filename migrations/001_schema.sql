-- ============================================================
--  Lastrat VPN · Schema Supabase (PostgreSQL)
--  A coller dans Supabase > SQL Editor > Run
--  Couvre toutes les pages du Control Center.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- Forfaits ----------
create table if not exists plans (
  id           bigserial primary key,
  name         text not null,
  description  text,
  price        integer not null default 0,        -- FCFA
  gb           integer not null default 0,        -- quota en Go (0 = illimite)
  duration_days    integer not null default 0,
  duration_hours   integer not null default 0,
  duration_minutes integer not null default 0,
  down_mbps    integer not null default 0,        -- 0 = max
  up_mbps      integer not null default 0,
  max_devices  integer not null default 1,
  protocols    text not null default 'SSH,WS,TLS,UDP',
  anti_p2p     boolean not null default true,
  badge_color  text,
  image_b64    text,
  active       boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now()
);

-- ---------- Serveurs ----------
create table if not exists servers (
  id          bigserial primary key,
  name        text not null,
  host        text not null,
  port        integer not null default 443,
  uuid        text,
  protocol    text not null default 'VLESS',
  carrier     text not null default 'all',        -- all | orange | mtn | camtel
  capacity    integer not null default 50,
  state       text not null default 'actif',      -- actif | panne
  is_global   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ---------- Groupes ----------
create table if not exists groups (
  id         bigserial primary key,
  name       text not null,
  created_at timestamptz not null default now()
);

create table if not exists group_members (
  group_id bigint references groups(id) on delete cascade,
  hwid     text not null,
  primary key (group_id, hwid)
);

-- ---------- Appareils ----------
create table if not exists devices (
  hwid        text primary key,
  label       text,
  model       text,
  banned      boolean not null default false,
  total_bytes bigint not null default 0,
  last_seen   timestamptz,
  created_at  timestamptz not null default now()
);

-- ---------- Codes serveur (clients) ----------
create table if not exists configs (
  id            bigserial primary key,
  code          text unique not null,             -- BLK-USER-....
  client_name   text,
  hwid          text,                              -- null = multi-appareils
  group_id      bigint references groups(id) on delete set null,
  plan_id       bigint references plans(id) on delete set null,
  plan_name     text,
  gb            integer not null default 0,
  used_bytes    bigint not null default 0,
  quota_mode    text not null default 'commun',    -- commun | individuel | diviser
  max_devices   integer not null default 1,
  down_mbps     integer not null default 0,
  up_mbps       integer not null default 0,
  server_id     bigint references servers(id) on delete set null,
  server_backup bigint references servers(id) on delete set null,
  is_global     boolean not null default false,    -- config cadeau pour tous
  blob          text,                              -- payload chiffre envoye a l'app
  state         text not null default 'actif',     -- actif | pause | expire | revoque
  rev           integer not null default 1,        -- incremente a chaque changement
  reseller_id   bigint,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists idx_configs_hwid  on configs(hwid);
create index if not exists idx_configs_state on configs(state);

-- ---------- Recharges Data ----------
create table if not exists data_codes (
  code       text primary key,                     -- DATA-XXXX-XXXX
  hwid       text,
  mo         integer not null default 0,           -- volume en Mo
  note       text,
  used       boolean not null default false,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Revendeurs ----------
create table if not exists resellers (
  id          bigserial primary key,
  name        text not null,
  username    text unique,
  password_hash text,                              -- ne jamais stocker en clair
  credit_gb   numeric not null default 0,
  max_codes   integer not null default 0,          -- 0 = illimite
  codes_sold  integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- ---------- Commandes & paiements ----------
create table if not exists orders (
  id             bigserial primary key,
  hwid           text,
  device_label   text,
  plan_id        bigint references plans(id) on delete set null,
  plan_name      text,
  amount         integer not null default 0,
  payment_method text not null,                    -- OM | MOMO
  sender_phone   text,
  proof_b64      text,                             -- capture de paiement
  status         text not null default 'pending',  -- pending | approved | rejected
  admin_note     text,
  created_at     timestamptz not null default now()
);
create index if not exists idx_orders_status on orders(status);

-- Numeros OM / MoMo (une seule ligne)
create table if not exists payment_settings (
  id           integer primary key default 1,
  om_number    text,
  om_name      text,
  momo_number  text,
  momo_name    text,
  instructions text,
  check (id = 1)
);

-- ---------- Versions app (Page APK) ----------
create table if not exists app_versions (
  platform      text primary key,                  -- android | windows | linux
  latest_version text not null,
  min_version   text not null,
  download_url  text,
  changelog     text,
  must_update   boolean not null default false,
  published_at  timestamptz not null default now()
);

-- ---------- Annonces / message global ----------
create table if not exists settings (
  id           integer primary key default 1,
  announcement text,
  socials      jsonb not null default '{}'::jsonb,
  check (id = 1)
);

-- ---------- Journal d'audit ----------
create table if not exists audit_log (
  id         bigserial primary key,
  actor      text,
  action     text not null,
  created_at timestamptz not null default now()
);

-- ============================================================
--  Donnees de depart
-- ============================================================

insert into payment_settings (id, om_number, om_name, momo_number, momo_name, instructions)
values (1, '698954932', 'Lastrategie', '671624397', 'Lastrategie',
        'Envoyez le montant exact, puis joignez la capture du paiement.')
on conflict (id) do nothing;

insert into settings (id, announcement, socials)
values (1, null, '{"whatsapp":"https://chat.whatsapp.com/JMukkkZncSZAMCrVdRbzDa"}'::jsonb)
on conflict (id) do nothing;

insert into app_versions (platform, latest_version, min_version, changelog, must_update) values
  ('android', '1.0.0', '1.0.0', 'Version initiale Lastrat VPN.', false),
  ('windows', '1.0.0', '1.0.0', 'Version initiale Lastrat VPN.', false),
  ('linux',   '1.0.0', '1.0.0', 'Version initiale Lastrat VPN.', false)
on conflict (platform) do nothing;

-- Les 10 forfaits
insert into plans (name, description, price, gb, duration_days, max_devices, sort_order) values
  ('Starter 6 Go',   'Navigation, WhatsApp et reseaux sociaux',        1000,  6,  5, 1, 1),
  ('Essentiel 11 Go','Navigation rapide, videos et appels HD',         2000, 11,  5, 1, 2),
  ('Confort 17 Go',  'Streaming fluide et telechargements',            3000, 17, 12, 1, 3),
  ('Plus 22 Go',     'Excellent rapport Go/prix, usage intensif',      3500, 22, 12, 1, 4),
  ('Pro 28 Go',      'Travail, streaming et partage sans souci',       4000, 28, 12, 1, 5),
  ('Turbo 33 Go',    'Haute capacite + double serveur auto',           5000, 33, 16, 1, 6),
  ('Ultra 39 Go',    'Gros consommateurs, films et gaming',            5500, 39, 20, 1, 7),
  ('Max 44 Go',      'Performance maximale mobile et PC',              6000, 44, 24, 1, 8),
  ('VIP 50 Go',      'Offre VIP ultra-genereuse',                      6500, 50, 28, 1, 9),
  ('Elite 55 Go',    'Le plus grand volume, 30 jours',                 7500, 55, 30, 1, 10)
on conflict do nothing;

-- ============================================================
--  Securite (RLS)
--  On bloque l'acces public par defaut. L'API utilise la cle
--  service_role (qui ignore la RLS) cote serveur uniquement.
--  Ne JAMAIS exposer la cle service_role dans l'app ni le panel.
-- ============================================================

alter table plans            enable row level security;
alter table servers          enable row level security;
alter table groups           enable row level security;
alter table group_members    enable row level security;
alter table devices          enable row level security;
alter table configs          enable row level security;
alter table data_codes       enable row level security;
alter table resellers        enable row level security;
alter table orders           enable row level security;
alter table payment_settings enable row level security;
alter table app_versions     enable row level security;
alter table settings         enable row level security;
alter table audit_log        enable row level security;

-- Exemple : lecture publique des forfaits actifs (si l'app lit la base en direct).
-- A activer seulement si tu veux exposer cette table en lecture.
-- create policy "plans lisibles" on plans for select using (active = true);
