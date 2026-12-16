import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

/** Garantiza que sw-push.js se importe de forma síncrona al inicio de dist/sw.js (fuera del define() asíncrono de Workbox). */
function syncSwPushImportPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'sync-sw-push-import',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir || 'dist')
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      async handler() {
        const swPath = path.join(outDir, 'sw.js')
        if (!fs.existsSync(swPath)) return
        const content = fs.readFileSync(swPath, 'utf8')
        const syncHeader = 'importScripts("sw-push.js");'
        if (!content.startsWith(syncHeader)) {
          fs.writeFileSync(swPath, `${syncHeader}\n${content}`, 'utf8')
        }
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['leaf.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        id: '/',
        name: 'AgroGestión',
        short_name: 'AgroGestión',
        description: 'Software de Gestión y Control Ganadero de Precisión',
        theme_color: '#121212',
        background_color: '#121212',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 MB
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: '/index.html',
        // Excluir PDFs del navegateFallback para que no sean interceptados por el SW
        // cuando el usuario tiene la app abierta (evita que redirija al login)
        navigateFallbackDenylist: [/\.pdf$/i, /\/manual-de-usuario\.pdf/, /\/guia-inicio-rapido\.pdf/],
        runtimeCaching: [
          // La API de Supabase ya NO pasa por el service worker: la capa offline propia (httpOffline.ts)
          // guarda lecturas y encola escrituras. NetworkFirst sin timeout dejaba la app "cargando" con señal débil.
          {
            urlPattern: /^https:\/\/(?:server\.arcgisonline\.com|.*\.tile\.openstreetmap\.org)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles-cache',
              expiration: {
                maxEntries: 2000,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 días para navegación en campo
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    }),
    syncSwPushImportPlugin()
  ],
  // Solo usamos rutas relativas para la app móvil para evitar la pantalla negra.
  // Esto no afecta a la web en producción (Vercel).
  base: process.env.CAPACITOR_BUILD === 'true' ? './' : '/',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router-dom/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/@supabase/')) {
            return 'vendor-supabase';
          }
          if (id.includes('node_modules/dexie')) {
            return 'vendor-dexie';
          }
          if (id.includes('node_modules/date-fns/')) {
            return 'vendor-date';
          }
          if (id.includes('node_modules/jspdf') || id.includes('node_modules/html2canvas') || id.includes('node_modules/xlsx')) {
            return 'vendor-export';
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
            return 'vendor-charts';
          }
        }
      }
    },
    chunkSizeWarningLimit: 750
  }
})
