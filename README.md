# Ginku

Application web (frontend Vue + backend Node) qui consomme l’API `api.ginko.voyage` via un backend “proxy” (ajout de la clé API + cache).

## Notifications d’arrivée

Chaque favori dispose d’une cloche et d’une modale de réglage des délais :
par exemple, 8 minutes avant l’arrivée avec un intervalle de 3 minutes produit
les alertes à 8, 5 puis 2 minutes restantes, sur Web et Android.

- [Utilisation, accessibilité, données et vérification](docs/notifications-par-favori.md)
- [Configuration du serveur Web Push et de la PWA](docs/web-pwa-notifications.md)

## Export et import des données

Depuis « Mon profil » → « Vos données » → « Exporter mes données », télécharger
une sauvegarde JSON du stockage local et des préférences de l’application.
Sur Android, le sélecteur système permet de choisir l’emplacement du fichier.
La carte « Importer mes données » restaure une sauvegarde après validation et confirmation.

- [Utilisation, format JSON et vérifications Web/Android](docs/export-donnees.md)
- [Import, compatibilité Web/Android et gestion des erreurs](docs/import-donnees.md)

## Luma · Accessibilité IA

Depuis « Mon profil » → « Accessibilité IA avec Luma (Béta) », Luma répond en
streaming (SSE) et peut ajuster le thème, le contraste élevé, les couleurs et la
présentation directement sur l’appareil.

- [Streaming SSE, interface mobile et fonctionnement de Luma](docs/luma-accessibilite-ia.md)

## Stack technique

- Frontend : Vue 3, Vite, Vue Router, Tailwind CSS, Axios
- Backend : Node.js, Express, Axios, dotenv, cors
- Tooling : pnpm workspaces, ESLint, Prettier
- Déploiement : Docker (multi-stage), Caddy (serveur statique + reverse proxy)

## Architecture (comment ça marche)

- `front/` est une SPA Vue 3.
  - En développement, le navigateur appelle `/api` sur l’origine de Vite, qui relaie les requêtes au backend local.
- `backend/` est un serveur Express qui expose des routes REST sous `/api/*`.
  - Il appelle l’API amont `https://api.ginko.voyage` en ajoutant `APIKEY`.
  - Il partage les appels simultanés identiques et conserve les réponses selon leur durée de validité.
- En production (Docker), le frontend est buildé puis servi en statique par Caddy.
  - Un reverse proxy Caddy (voir `Caddyfile` à la racine) route :
    - `/api*` et `/health` → `backend:3000`
    - le reste (`/`) → `frontend:5173`

### Organisation du backend

| Emplacement | Responsabilité |
| --- | --- |
| `backend/serveur.js` | Charge la configuration, démarre HTTP et le watcher, gère les signaux d’arrêt. |
| `backend/app.js` | Assemble Express, les middlewares et les services. `await createApp(config)` retourne `{ app, watcher }` sans écouter ni démarrer le watcher. |
| `backend/config/` | Lit et valide l’environnement, définit les réglages du cache et de Web Push. |
| `backend/clients/` | Accède à Ginko avec Axios, un délai de 8 secondes et des journaux expurgés. |
| `backend/core/` | Fournit le cache partagé ainsi que la gestion des erreurs HTTP et des formats historiques. |
| `backend/modules/` | Regroupe les routeurs et services d’arrêts, lignes, véhicules, horaires et notifications. |
| `backend/utils/` et `backend/tests/` | Regroupent les utilitaires génériques et les tests unitaires et d’intégration. Les tests propres au client, aux utilitaires ou aux notifications peuvent rester à côté du code. |

### Ajouter une route ou une fonctionnalité

1. Choisir le module métier concerné et placer la logique dans son service. Le service reçoit des arguments ordinaires et se teste sans `req` ni `res`.
2. Ajouter le handler dans le fichier `*.routes.js` du module. Il valide les entrées, appelle le service et renvoie le JSON. Lever `HttpError` pour une erreur publique avec un statut et un message explicites. Enregistrer un nouveau routeur sous `/api` dans `app.js`.
3. Appeler `ginko.getObjects(chemin, paramètres)` dans le service. Le client ajoute la clé et extrait `objets`. Pour les prochains passages, réutiliser le service des horaires qui s’appuie sur `ginko.getArrivals()`.
4. Si la réponse est mise en cache, utiliser `fetchWithCache(cacheKey('operation', ...paramètres), chargeur, ttlMs)`. Une clé désigne une seule forme canonique de réponse, partagée entre ses consommateurs. Le TTL commence à la réception de la réponse et les rejets ne sont pas conservés.
5. Ajouter un test de contrat HTTP sous `backend/tests/integration/` et un test unitaire si la logique métier le justifie. La suite HTTP instancie `createApp()` avec Ginko simulé.

## Prérequis

- Node.js 22.13+
- pnpm (recommandé via Corepack) : `corepack enable`
- (Optionnel) Docker + Docker Compose pour le déploiement conteneurisé

## Installation (mode développement local)

1. Installer les dépendances à la racine :

   ```sh
   pnpm install
   ```

2. Pour une nouvelle installation, copier [`.env.example`](.env.example) vers `backend/.env` et renseigner `APIKEY`. Ce fichier est utilisé par `pnpm -C backend start` et `pnpm dev`.

3. Lancer front + backend :

   ```sh
   pnpm dev
   ```

4. Accès :
   - Front : ouvrir l’URL `Local` affichée par Vite (`http://localhost:5173` si le port est libre).
   - Back : `http://localhost:3001/health`

## Variables d’environnement

### Backend

Le serveur charge le fichier `.env` de son répertoire de travail. Les variables du processus sont prioritaires. Docker Compose transmet la configuration du backend depuis l’environnement ou le `.env` à la racine.

- `APIKEY` (obligatoire au démarrage) fournit la clé pour `api.ginko.voyage`.
- `PORT` est un entier de `0` à `65535`. `pnpm start` utilise `3000` par défaut. En développement, le backend et le proxy Vite utilisent `3001`. Pour changer leur port ensemble, lancer par exemple `PORT=3002 pnpm dev`. Le port `0` laisse le système choisir un port libre pour les tests du backend seul.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` et `VAPID_SUBJECT` activent Web Push quand les trois valeurs sont renseignées.
- `WEB_PUSH_ORIGINS` accepte des origines HTTP(S) séparées par des virgules, sans chemin. Par défaut, le backend autorise `https://ginku.diogo-andrade.org` et `http://localhost:5173`. Compose utilise l’origine publique par défaut.
- `WEB_PUSH_STORE_PATH` désigne le fichier des abonnements. Par défaut, il se trouve dans `data/web-push-subscriptions.json` sous le répertoire de travail. Compose le place dans le volume `/app/data`.

Le cache accepte les réglages facultatifs suivants. Les valeurs renseignées doivent être des entiers positifs.

| Variable | Défaut | Usage |
| --- | ---: | --- |
| `CACHE_MAX_ENTRIES` | 2 048 | Nombre maximal de réponses conservées par processus |
| `CACHE_SWEEP_INTERVAL_MS` | 30 000 | Intervalle minimal entre deux purges globales, déclenchées pendant les accès au cache |
| `CACHE_TTL_DEFAULT_MS` | 60 000 | Données courantes |
| `CACHE_TTL_REALTIME_MS` | 15 000 | Horaires et véhicules en temps réel |
| `CACHE_TTL_NEARBY_MS` | 30 000 | Arrêts proches |
| `CACHE_TTL_STATIC_MS` | 86 400 000 | Référentiel des arrêts et détails statiques des véhicules |

À capacité maximale, le cache évince la réponse utilisée le moins récemment. Le plafond de 2 048 est une valeur de départ ajustable pour absorber la diversité des arrêts, variantes, véhicules et positions GPS. Il s’applique au nombre de réponses. L’empreinte mémoire dépend de la taille de ces réponses.

### Frontend

Le frontend lit `VITE_API_BASE_URL` :

- `front/.env.development` (dev) : `/api`. Vite relaie vers `127.0.0.1:3001` par défaut. Pour changer le port en lançant le backend et Vite séparément, transmettre le même `PORT` dans les deux terminaux.
- `front/.env.production` (build) : URL HTTPS publique de l’API, utilisable depuis le Web et l’application Android.

Pour ouvrir Ginku sur un autre appareil du LAN, lancer `pnpm -C backend dev` et `pnpm -C front dev --host 0.0.0.0` dans deux terminaux. Ouvrir ensuite l’adresse réseau affichée par Vite. Certaines fonctions, notamment la géolocalisation et Web Push, nécessitent un contexte sécurisé. Utiliser l’URL `localhost` de Vite sur la machine de développement ou une origine HTTPS de confiance pour les tester. Si Web Push est configuré, inclure cette origine dans `WEB_PUSH_ORIGINS`.

### Secrets et déploiement existant

Les fichiers `.env` locaux de la racine et du backend sont ignorés par Git et exclus du contexte Docker. Versionner uniquement le modèle sans valeurs et les deux fichiers Vite qui définissent l’URL d’API publique. Tout ce que Vite expose au frontend doit pouvoir être lu par un utilisateur de l’application.

Sur une installation existante, sauvegarder les fichiers `.env` de la racine et de `backend/` hors du dépôt avant de récupérer le commit qui les retire du suivi Git. Restaurer ensuite les fichiers locaux, ou configurer les variables via l’environnement de déploiement. Le retrait du suivi ne retire pas les anciennes valeurs de l’historique. Révoquer ou renouveler toute clé déjà publiée.

## Maintenance et vérifications

Voir la [revue du 18 octobre 2026](docs/maintenance-2026-10-18.md) pour les changements,
les contrôles effectués et les limites connues.

`pnpm test` lance tous les fichiers `*.test.js` du backend avec `node:test`, sans clé Ginko réelle. Pour cibler les contrats HTTP, lancer `pnpm -C backend exec node --test tests/integration/*.test.js`. Le backend utilise `node --check` pour le contrôle de syntaxe. Le lint du frontend est déjà configuré avec ESLint.

```sh
pnpm test
pnpm -C front lint
pnpm -C front run build
pnpm -C front exec playwright install chromium
pnpm -C front run test:pwa
pnpm -C front run test:dev
pnpm -C front exec cap sync android
```

Le build Android nécessite un JDK 21 et un SDK Android configuré via `ANDROID_HOME`
ou `front/android/local.properties`. Depuis `front/android`, lancer `./gradlew assembleDebug`.

## Commandes utiles

À la racine :

- `pnpm dev` : lance `front` + `backend` en parallèle
- `pnpm build` : build le front (et les workspaces qui ont un build)
- `pnpm lint` : lint (frontend) / placeholder (backend)

## Déploiement avec Docker

1. Créer le réseau externe attendu par `docker-compose.yml` (à faire une seule fois) :

   ```sh
   docker network create caddy_net
   ```

2. Définir la variable `APIKEY` (dans un fichier `.env` à la racine, ou en variable d’environnement) :

   ```env
   APIKEY=<votre_cle_api>
   ```

3. Build + run :

   ```sh
   docker compose up --build
   ```

4. Reverse proxy Caddy :
   - Le `docker-compose.yml` connecte les services au réseau `caddy_net`, mais ne lance pas de conteneur Caddy “reverse proxy”.
   - Utilisez votre Caddy existant sur `caddy_net` et montez le `Caddyfile` à la racine, ou ajoutez un service Caddy dans votre stack d’infra.

## Structure du repo

- `front/` : SPA Vue 3 (Vite + Tailwind)
- `backend/` : API Express (proxy `api.ginko.voyage`)
- `docker-compose.yml` : services `frontend` + `backend` (réseau `caddy_net` externe)
- `Caddyfile` : reverse proxy (entrée HTTP :80) vers `frontend`/`backend`
