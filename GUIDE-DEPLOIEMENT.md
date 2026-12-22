# Déploiement Lastrat VPN — Supabase + Vercel

Ce guide te fait passer de zéro à **API + panneau admin + portail revendeur en ligne**, en 6 étapes.
Compte le faire une fois en ~30 minutes. Tu auras besoin de : un compte Supabase (gratuit), un compte GitHub (gratuit), un compte Vercel (gratuit).

À la fin tu auras :
- l'API sur `https://ton-projet.vercel.app`
- le panneau admin sur `https://ton-projet.vercel.app/admin`
- le portail revendeur sur `https://ton-projet.vercel.app/revendeur`

---

## Étape 1 — La base de données Supabase

1. Va sur https://supabase.com → **New project**. Donne un nom (ex. `lastrat-vpn`), choisis une région proche (ex. Frankfurt), et un mot de passe de base de données (garde-le).
2. Attends que le projet soit prêt (~2 min).
3. Menu de gauche → **SQL Editor** → **New query**. Colle et exécute, **dans l'ordre**, le contenu de ces fichiers (dossier `migrations/`) :
   1. `001_schema.sql`
   2. `002_servers_conn.sql`
   3. `003_reseller.sql`
   4. `004_panel_extras.sql`
   Pour chacun : colle → **Run**. Tu dois voir « Success ».
4. Récupère tes clés : menu **Settings** (roue dentée) → **API**.
   - **Project URL** → c'est ton `SUPABASE_URL` (ex. `https://xxxx.supabase.co`).
   - **Project API keys** → copie la clé **`service_role`** (la secrète, pas l'`anon`). C'est ton `SUPABASE_SERVICE_ROLE_KEY`.

> ⚠️ La clé `service_role` est **secrète**. Elle ne va QUE dans Vercel (étape 4). Jamais dans l'app, jamais sur GitHub.

---

## Étape 2 — Mettre le code sur GitHub

1. Crée un dépôt **privé** sur https://github.com/new (ex. `lastrat-vpn-api`). Ne coche rien d'autre, clique **Create repository**.
2. Sur ton ordinateur, dans le dossier du projet (celui qui contient `package.json`) :
   ```bash
   git init
   git add .
   git commit -m "Lastrat VPN API"
   git branch -M main
   git remote add origin https://github.com/TON-COMPTE/lastrat-vpn-api.git
   git push -u origin main
   ```
   (Le fichier `.gitignore` empêche déjà d'envoyer `.env.local` et `node_modules`.)

> Pas à l'aise avec Git ? Tu peux aussi, sur Vercel, choisir « Deploy » puis glisser le dossier, mais la voie GitHub est la plus simple pour les mises à jour.

---

## Étape 3 — Importer dans Vercel

1. Va sur https://vercel.com → connecte-toi avec GitHub.
2. **Add New… → Project** → choisis ton dépôt `lastrat-vpn-api` → **Import**.
3. Vercel détecte Next.js tout seul. **Ne clique pas encore sur Deploy** : ouvre d'abord **Environment Variables** (étape 4).

---

## Étape 4 — Les variables d'environnement (le cœur)

Dans l'écran d'import Vercel (ou plus tard : **Project → Settings → Environment Variables**), ajoute ces variables (Name = Value). Garde l'environnement **Production** coché.

| Name | Value |
|---|---|
| `SUPABASE_URL` | ton Project URL (étape 1) |
| `SUPABASE_SERVICE_ROLE_KEY` | ta clé service_role (étape 1) |
| `APP_PEPPER` | `DevsVpn_2026_Pepper_9xK4mQ2z` *(ne pas changer : c'est ce qui est compilé dans l'APK)* |
| `ADMIN_USER` | l'identifiant admin que tu choisis (ex. `lastrategie`) |
| `ADMIN_PASSWORD` | un mot de passe admin fort |
| `ADMIN_JWT_SECRET` | une longue chaîne aléatoire |
| `RESELLER_JWT_SECRET` | une autre longue chaîne aléatoire |
| `ADMIN_KEY` | une autre chaîne secrète |

Pour générer une chaîne aléatoire : sur https://www.random.org/strings ou dans un terminal `openssl rand -hex 32`.

Puis clique **Deploy**. Attends ~2 min : tu obtiens une URL `https://ton-projet.vercel.app`.

> 🔒 Option plus sûre pour le mot de passe admin : au lieu de `ADMIN_PASSWORD`, mets `ADMIN_PASSWORD_HASH` avec un hash bcrypt (voir `.env.example`). Le mot de passe en clair ne traîne alors nulle part.

---

## Étape 5 — Premiers tests

- `https://ton-projet.vercel.app/api/health` → doit répondre `{"ok":true,...}`.
- `https://ton-projet.vercel.app/admin` → écran de connexion. Entre `ADMIN_USER` + `ADMIN_PASSWORD` → tu arrives sur le tableau de bord (vide au début, c'est normal).
- Crée ton premier **serveur** (page Serveurs), ton premier **code** (Codes serveur), un **revendeur** (page Revendeurs).
- `https://ton-projet.vercel.app/revendeur` → connecte-toi avec l'identifiant/mot de passe du revendeur que tu viens de créer.

---

## Étape 6 — Relier l'application APK à ton API

L'APK doit pointer vers ton URL Vercel au lieu de l'ancienne. Deux cas :
- **Si l'URL de l'API est configurable dans l'app** : mets `https://ton-projet.vercel.app`.
- **Sinon** : il faut recompiler l'APK avec la nouvelle URL de base et la **même** clé de signature (keystore) déjà utilisée, pour que la mise à jour s'installe par-dessus l'ancienne. Donne-moi ton URL Vercel et je te prépare l'APK recompilé.

---

## Mettre à jour plus tard

Change le code → `git push` → Vercel redéploie tout seul. Pour changer le mot de passe admin ou un secret : **Settings → Environment Variables**, modifie, puis **Redeploy**.

## Sécurité — à retenir
- La clé `service_role` et les secrets ne vivent **que** dans Vercel.
- La RLS est activée sur toutes les tables : même avec la clé publique `anon`, personne ne lit la base directement. Seule l'API (côté serveur) y accède.
- Chaque revendeur ne voit que SES clients (isolation par `reseller_id`), côté serveur.
- Le dépôt GitHub est **privé**.
