# Lastrat VPN (LS VPN) — API, panel admin, portail revendeur

Business VPN « Lastrat VPN » (signé *Lastrategie*), dérivé de l'APK Devs-Vpn. Vend des forfaits data (Orange Cameroun) payés par OM/MoMo, via des codes d'activation et des revendeurs.

⚠️ **Ce dépôt GitHub est public.** Ne jamais y committer : secrets, IP du VPS, URL/chemin du panneau 3x-ui, UUID clients, APK (`*.apk` est dans `.gitignore`). Les détails d'exploitation sensibles sont dans `CLAUDE.local.md` (non versionné).

## Briques
1. **Ce repo** : Next.js 14 (App Router) + Supabase, déployé sur Vercel via GitHub (`https://lastrat-vpn-api.vercel.app`).
   - `/` landing (`public/landing.html`, FR par défaut + EN), `/admin` (`public/admin.html`), `/revendeur` (`public/reseller.html`) — rewrites dans `next.config.mjs`.
   - API sous `/api/*` (`redeem`, `hello`, `sync`, `plans`, `orders`, `admin/*`, `reseller/*`).
2. **App Android** (APK Devs-Vpn patché, package `com.devsdylan.devsvpn`) : Kotlin + WebView, `PANEL_URL` = l'URL Vercel, HWID = `android_id`. Sync toutes les **120 s** (envoie `cid`, `cids`, `revs`, `used` en delta d'octets, `connected`, `device`). Lien de téléchargement (Google Drive) en dur : `APK_URL` dans `admin.html`, `reseller.html`, `landing.html`.
3. **VPS** avec Xray VLESS + **3x-ui** (quotas des clients iPhone via l'app NPV Tunnel, l'APK étant Android-only).

## Format du blob (critique, ne pas casser)
- Chiffrement **BLKX1** (`lib/crypto.js`) : AES-256-GCM, clé = `SHA-256(APP_PEPPER + ":" + hwid)`. `APP_PEPPER` (env) doit être identique à celui compilé dans l'APK.
- `redeem` → `{ ok:true, blob }` (blob à la racine). `hello` → `assigned_configs: [{cid, rev, blob}]`, un blob = une config.
- Blob déchiffré = **objet config à plat** `{ cid, name, plan, gb, used, exp, down_mbps, up_mbps, state, mode, rev, carrier, sni, servers:[...], backup }` — pas d'enveloppe `{configs:[]}`. L'app lit `cid` à la racine (strict) et `gb` en double.
- Endpoints : champs racine + sous-objet `vless` : `host, sni (défaut host), uuid, port, transport (défaut tcp), security, host_hdr, path, fp, allowInsecure, alpn, encryption (vless → none)`. Émettre exactement ces noms.
- `quotas` : entrées objets. Allow Insecure ⇒ `verifyPeerCertByName = host`.

## Code — points de repère
- `lib/helpers.js` : `serverConn`, `hostList`/`hostFor` (plusieurs hosts WS par serveur, `conn.host_hdrs`, répartition équilibrée par config via `configs.hosts`), `configEntry`, `configBlob`, `parseGb` (3 décimales, virgule acceptée), `durationSecs`, `MO_PER_GB = 1024`.
- `lib/hosts.js` (`ensureHosts`, `rebalanceServer`), `lib/device.js` (`onlineCounts`, fenêtre en ligne 5 min), `lib/reseller-ctx.js`, `lib/admin-auth.js` (compte admin unique via env).
- Revendeur : `app/api/reseller/*` (generate, data-codes, me, clients, client-action) — tout isolé par `reseller_id`, débite le crédit en Go.
- `app/api/debug/config` : diagnostic admin-only, à supprimer avant la mise en prod finale.
- Migrations SQL dans `migrations/` (001 → 012), **exécutées à la main par l'utilisateur dans Supabase**.

## Façon de travailler
- L'utilisateur écrit en français/anglais : répondre en français.
- Après une modif : l'utilisateur lance lui-même la migration SQL éventuelle, puis dit « commit and push ». **Toujours demander avant de committer/pousser**, et ne jamais pousser l'APK.
- Tests : harnais hors repo (faux Supabase en mémoire + jsdom) ; `npx next build` doit passer.

## Clients iPhone / NPV Tunnel (3x-ui)
- 1 client NPV = 1 client 3x-ui (UUID personnel, `email` unique `ls-<nom>-<hex>`). 3x-ui fait foi pour quota (`totalGB` en **octets**), expiration (`expiryTime` en ms, 0 = illimité), conso et activation ; la table `npv_clients` (migration 011) garde le propriétaire (`reseller_id`), le nom, le serveur et le Host du lien.
- `lib/xui.js` : client API 3x-ui (`/panel/api/clients/*`, Bearer). Corps envoyés à plat **et** sous `client` (forme exacte de ce fork non documentée) ; l'UUID est relu après création. `lib/npv.js` : lien fronté (reprend la connexion d'un serveur du panel, sans `fp`), répartition des Host, états, actions.
- Stats : `npvStats()` (lib/npv.js, cache 10 s) ajoute les clients iPhone aux tableaux de bord admin/revendeur, aux serveurs et aux revendeurs ; la conso est relevée (`npv_clients.used_bytes`, migration 012) et l'écart part dans `traffic_5m`.
- Lien de suivi client : `/conso?c=<id>-<hmac>` (`public/conso.html` + `/api/npv/status`, public, sans email ni UUID). Jeton signé avec `NPV_LINK_SECRET` sinon `RESELLER_JWT_SECRET` : changer ce secret invalide tous les liens déjà envoyés. Contact WhatsApp + groupe en dur dans la page.
- Routes : `/api/reseller/npv` (GET/POST/PATCH, débite le crédit revendeur, isolé par `reseller_id`) et `/api/admin/npv` (tout + import des clients créés dans 3x-ui + `?test=1`).
- Env Vercel : `XUI_URL` (URL du panneau avec le chemin secret), `XUI_TOKEN`, `XUI_INBOUND_IDS`, optionnel `NPV_SERVER_ID`.

## Forfaits
Découverte, Essentiel, Confort, Avantage, Intense, Liberté Hebdo, Liberté Quinzaine, Liberté Max.

## Secrets — jamais dans le repo
`APP_PEPPER`, Supabase `service_role`, mot de passe du keystore, token API 3x-ui, mot de passe PostgreSQL 3x-ui → env Vercel / local uniquement.
