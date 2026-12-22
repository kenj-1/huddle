import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

// https://vite.dev/config/
export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'neon', test: /node_modules[\\/]@neondatabase/ },
            { name: 'chrono', test: /node_modules[\\/]chrono-node/ },
          ],
        },
      },
    },
  },
  define: {
    // Fallback for the footer version badge when app_config is unreachable.
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: [
        'favicon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'icons/huddle-icon.svg',
        'icons/huddle-maskable.svg',
      ],
      manifest: {
        id: '/',
        name: 'Huddle',
        short_name: 'Huddle',
        description: 'Your planner and your group’s shared Hub, in one calm place.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#2e6f40',
        background_color: '#f6f7f4',
        categories: ['productivity', 'education'],
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        importScripts: ['/sw-sync.js'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        // Intentionally NO runtimeCaching for Neon Auth / Data API responses:
        // personal task data is cached only in the app's own localStorage/IndexedDB, never in a shared SW cache.
      },
    }),
  ],
})
