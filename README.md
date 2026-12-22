# Lastrat VPN · API + Panneau admin + Portail revendeur

API (Next.js, App Router) qui relie l'application Android Lastrat VPN à la base Supabase.
L'app appelle ces routes ; l'API lit/écrit dans Supabase avec la clé `service_role` (côté serveur
uniquement) et chiffre les configs serveur par HWID, au format que l'APK sait déchiffrer.

Le même déploiement sert aussi deux interfaces web (même origine, pas de CORS) :

| URL | Qui | Quoi |
|---|---|---|
| `/admin` | Toi (admin) | Panneau Control Center complet, données Supabase en direct. Connexion par `ADMIN_USER` / `ADMIN_PASSWORD`. |
| `/revendeur` | Tes revendeurs | Portail isolé : crédit, génération de codes (débit crédit), gestion de leurs propres clients. Connexion par identifiant/mot de passe créés depuis le panneau. |

➡️ **Déploiement complet (Supabase + Vercel) pas à pas : voir `GUIDE-DEPLOIEMENT.md`.**

## Migrations à exécuter (dans l'ordre)
`migrations/001_schema.sql`, `002_servers_conn.sql`, `003_reseller.sql`, `004_panel_extras.sql`.

## Routes principales
- App : `/api/sync`, `/api/redeem`, `/api/plans`, `/api/orders`, `/api/health`.
- Admin (jeton admin) : `/api/admin/login`, `/stats`, `/bootstrap`, `/devices`, `/configs`, `/servers`, `/groups`, `/data-codes`, `/resellers`, `/orders`, `/plans`, `/payment`.
- Revendeur (jeton revendeur, isolé) : `/api/reseller/login`, `/me`, `/clients`, `/generate`, `/client-action`.

## 1. Pré-requis base de données

1. Le schéma principal (`lastrat-vpn-schema.sql`) a déjà été exécuté.
2. Exécuter en plus `migrations/002_servers_conn.sql` (colonne `conn` des serveurs).
3. Renseigner au moins un serveur, par exemple :
   ```sql
   update servers set conn = '{"protocol":"vless","security":"tls","transport":"ws","sni":"mtnplay.com","path":"/ws","uuid":"<uuid>"}'::jsonb
   where name = 'LS-Server1';
   ```

## 2. Variables d'environnement

| Variable | Valeur |
|---|---|
| `SUPABASE_URL` | `https://fmfcxgcvhjlzhjxihhzt.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | clé **service_role** (Supabase > Settings > API Keys) — **secrète** |
| `APP_PEPPER` | `DevsVpn_2026_Pepper_9xK4mQ2z` (doit correspondre à l'APK) |
| `ADMIN_USER` / `ADMIN_PASSWORD` | identifiant + mot de passe du panneau `/admin` (ou `ADMIN_PASSWORD_HASH` bcrypt) |
| `ADMIN_JWT_SECRET` | secret de signature du jeton admin (chaîne aléatoire) |
| `RESELLER_JWT_SECRET` | secret de signature des jetons revendeurs |
| `ADMIN_KEY` | secret pour `/api/reseller/provision` (facultatif) |

Liste complète et explications : `.env.example`.
La clé `service_role` et les secrets ne doivent jamais apparaître dans l'app, le panel, ni un dépôt public.
Ils se mettent uniquement dans les variables d'environnement de Vercel.

## 3. Lancer en local

```bash
npm install
cp .env.example .env.local   # puis coller la vraie clé service_role
npm run dev                  # http://localhost:3000
curl http://localhost:3000/api/health
```

## 4. Déployer sur Vercel

1. Pousser ce dossier sur un dépôt GitHub (privé de préférence).
2. Sur vercel.com : **Add New > Project**, importer le dépôt.
3. **Environment Variables** : ajouter les trois variables ci-dessus.
4. **Deploy**. L'API sera sur `https://<projet>.vercel.app`.

## 5. Points d'accès (appelés par l'app)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/hello` | Synchro principale : configs chiffrées, quota, mise à jour, annonces |
| POST | `/api/sync` | Remontée de conso + contrôle (déconnexion forcée, états) |
| POST | `/api/redeem` | Activation d'un code serveur (`BLK-USER-…`) ou recharge (`DATA-…`) |
| GET  | `/api/plans` | Liste des forfaits + numéros OM/MoMo |
| POST | `/api/orders` | Nouvelle commande (capture de paiement) |
| GET  | `/api/orders/my?hwid=` | Commandes d'un appareil |
| GET  | `/api/health` | Test de disponibilité |

## 6. IMPORTANT — faire pointer l'APK vers cette API

Aujourd'hui l'APK appelle encore `https://devs-vpn-panel.vercel.app`. Pour qu'elle utilise
CETTE API, il faut remplacer cette adresse par celle de ton déploiement Vercel, puis recompiler
et re-signer l'APK (avec la même clé de signature que la version précédente, pour garder les HWID).
Tant que ce n'est pas fait, l'app continue de parler au panel de Devs-Vpn.

## 7. Le panel d'administration

Le panel (Control Center) gère la base **directement via Supabase** (client `anon` + connexion
admin + RLS), il n'utilise pas ces routes. Ces routes servent l'app mobile.

## 8. Portail revendeur

Chaque revendeur se connecte avec **son identifiant + mot de passe** (haché en bcrypt).
L'authentification et l'isolation passent par l'API : un revendeur ne voit et ne gère QUE
ses propres clients (filtrage serveur sur `reseller_id`). Variables d'environnement en plus :
`RESELLER_JWT_SECRET` et `ADMIN_KEY` (voir `.env.example`).

Routes revendeur :

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/reseller/login` | Connexion → renvoie un jeton |
| GET  | `/api/reseller/me` | Profil + crédit + stats (jeton requis) |
| GET  | `/api/reseller/clients` | Ses clients uniquement (jeton requis) |
| POST | `/api/reseller/generate` | Génère un code, débite son crédit Go (jeton requis) |
| POST | `/api/reseller/provision` | **Admin** : crée/modifie un revendeur (en-tête `x-admin-key`) |

Interface : `public/reseller.html` est servie à l'adresse `https://<ton-api>.vercel.app/reseller.html`.
C'est la page que tu donnes à tes revendeurs.

### Créer un revendeur

Depuis ton poste (en remplaçant les valeurs) :
```bash
curl -X POST https://<ton-api>.vercel.app/api/reseller/provision \
  -H "x-admin-key: TON_ADMIN_KEY" -H "content-type: application/json" \
  -d '{"username":"mvan","password":"motdepasse","name":"Boutique Mvan","credit_gb":50,"max_codes":0}'
```
Le mot de passe est haché côté serveur ; il n'est jamais stocké en clair.
