# Ginku

La version Web est une PWA installable avec notifications d'arrivée via Web Push.
Voir [la configuration et les essais](../docs/web-pwa-notifications.md), ainsi que
[les délais par favori et la modale accessible](../docs/notifications-par-favori.md).
La [gestion du cache et des mises à jour Web](../docs/web-cache-updates.md) décrit
le comportement après un déploiement et la transition depuis une ancienne PWA.

Le profil permet aussi d’[exporter les données locales et les préférences en JSON](../docs/export-donnees.md),
sur Web et Android.
La carte d’[import des données](../docs/import-donnees.md) permet de restaurer ces sauvegardes.

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VSCode](https://code.visualstudio.com/) + [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

```sh
pnpm install
```

### Environment Configuration

The API base URL is configured through Vite environment files:

- `.env.development` uses `/api`. Vite proxies it to the local backend, including when the browser connects over the LAN. If the backend port is overridden, pass the same `PORT` to Vite.
- `.env.production` uses the public HTTPS API for builds, including Capacitor.

### Compile and Hot-Reload for Development

```sh
pnpm dev
```

### Compile and Minify for Production

```sh
pnpm build
```

### Lint with [ESLint](https://eslint.org/)

```sh
pnpm lint
```
