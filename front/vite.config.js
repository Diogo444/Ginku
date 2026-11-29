import { fileURLToPath, URL } from 'node:url'
import process from 'node:process'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), VitePWA({
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.js',
    injectRegister: false,
    manifest: false,
    devOptions: { enabled: true, type: 'module', navigateFallback: '/index.html' },
    injectManifest: { globPatterns: ['**/*.{js,css,html,png,ico}'] },
  })],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      proxy: {
        // localhost côté navigateur peut désigner un autre appareil sur le réseau.
        '^/api(?:/|$|\\?)': `http://127.0.0.1:${process.env.PORT?.trim() || 3001}`,
      },
    },
    preview: {
      allowedHosts: ['ginku.diogo-andrade.org'], // 👈 ajoute ton domaine
      port: 5173, // optionnel, explicite le port
      host: true, // permet d’écouter sur 0.0.0.0
    },
})
