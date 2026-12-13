import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['pandu-logo.png', 'pwa-icon.svg'],
      manifest: {
        name: 'PANDU',
        short_name: 'PANDU',
        description:
          'PANDU - Sistem navigasi taktis lapangan Offline-First untuk Tim SAR saat operasi evakuasi bencana geologi berbasis data MAGMA Indonesia (ESDM).',
        theme_color: '#F0EFE0',
        background_color: '#F0EFE0',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        categories: ['navigation', 'utilities', 'weather'],
        icons: [
          {
            src: 'pandu-logo.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'pwa-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            // Cache 100% OpenFreeMap Vector Tiles, Styles, Sprites & Fonts untuk area blank spot
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pandu-openfreemap-vector-v2',
              expiration: {
                maxEntries: 900,
                maxAgeSeconds: 60 * 60 * 24 * 14, // 14 hari untuk operasi SAR blank spot
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Cache API MAGMA Indonesia / Laravel Backend dengan strategi NetworkFirst
            urlPattern: /\/api\/(magma|reports|routing)\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'magma-sar-api-cache-v1',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 3, // 3 hari
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Cache FOSSGIS OpenStreetMap Routing & opsional OpenRouteService responses
            urlPattern: /^https:\/\/(routing\.openstreetmap\.de|api\.openrouteservice\.org)\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pandu-osm-routing-v2',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24, // 24 jam
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
  },
});
