import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || id.includes('react-router') || /\/react\//.test(id)) {
              return 'vendor-react';
            }
            if (id.includes('@supabase/')) {
              return 'vendor-supabase';
            }
            if (id.includes('lucide-react') || id.includes('@dnd-kit/')) {
              return 'vendor-ui';
            }
            if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('html-to-image')) {
              return 'vendor-export';
            }
          }
          return undefined;
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // ── Cache Bust v38 ─────────────────────────────────────────────────────
        // Cambiar este prefijo fuerza a TODOS los Service Workers instalados
        // a invalidar sus cachés y descargar la versión más reciente.
        // Imprescindible cuando el SW antiguo sigue sirviendo código roto.
        cacheId: 'BACHAN_CACHE_FINAL_V125',
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff2}'],
        globIgnores: ['**/dishes/**'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api/, /\/supabase\//],
        runtimeCaching: [
          {
            // Ilustraciones de Flyers: cacheadas bajo demanda sin engordar el precache inicial
            urlPattern: /\/dishes\/.*\.(?:png|jpg|jpeg|webp)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bachan-dishes-v1',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            // ESTRATEGIA DE CHOQUE: Siempre preguntar al servidor por cambios (HTML/JS/CSS)
            urlPattern: /\.(?:html|js|css)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'BACHAN_CACHE_MAIN_V4',
              expiration: { maxEntries: 100 }
            }
          },
          {
            // Caché offline de fotos de platos y avatares en Supabase Storage (StaleWhileRevalidate)
            urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*\.(?:png|jpg|jpeg|webp|gif|svg)(?:\?.*)?$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'bachan-storage-images-v1',
              expiration: { maxEntries: 250, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            // No cachear NUNCA las peticiones REST/Auth/RPC a Supabase (datos en tiempo real)
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bachan-fonts-v6',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] }
            }
          }
        ]
      },
      includeAssets: [
        'favicon.svg',
        'logo-bachan.png',
        'logo-bachan-teishoku.png',
        'bachan-wordmark-white.png',
        'bachan-header-logo.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'staff-lock-bg.jpeg',
        'logo-bachan-bueno.jpeg',
        'logo-bachan-bueno.png',
      ],
      manifest: {
        name: 'BaChan POS & ERP',
        short_name: 'BaChan TPV',
        description: 'Sistema de gestión interna y punto de venta para BaChan',
        theme_color: '#0f172a',

        background_color: '#F8F9FA',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait',
        scope: '/',
        // start_url apunta a la raíz. El token de admin en localStorage
        // se detecta en Home.jsx y muestra el panel directamente.
        start_url: '/',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      }
    })
  ]
})
