-- Index pour accélérer l'isolation des revendeurs (le champ reseller_id existe déjà dans le schéma principal).
create index if not exists idx_configs_reseller on configs(reseller_id);
create index if not exists idx_resellers_username on resellers(username);
