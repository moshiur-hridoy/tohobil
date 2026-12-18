import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import { readFileSync } from 'fs';

// The app's version is the repository's (root package.json); `pnpm release` raises it (docs/RELEASES.md).
const APP_VERSION = (JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [
    react(),
    VitePWA({
      // `prompt`: a new service worker waits until the user taps "reload" in <UpdatePrompt/>.
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'icon.svg', 'apple-touch-icon.png', 'offline.html', 'boot.js', 'splash.css'],
      manifest: {
        id: '/',
        name: 'বারাকাহ ফান্ড',
        short_name: 'বারাকাহ',
        description: 'Barakah Fund Management System',
        lang: 'bn',
        dir: 'ltr',
        scope: '/',
        start_url: '/',
        display: 'standalone',
        // The page background: the Android app and installed PWA colour their bars with it (lib/theme.ts).
        theme_color: '#f8f4ee',
        background_color: '#f8f4ee',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest}'],
        // Old precaches are deleted when a new service worker activates (no "stale until data is cleared").
        cleanupOutdatedCaches: true,
        // Push and notification-click handlers (public/push-sw.js).
        importScripts: ['push-sw.js'],
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // This Mac only, unless WEB_LAN=1 (`pnpm dev:phone`): then a phone on the same Wi-Fi can open
    // http://<this Mac's IP>:5173. Anyone else on that Wi-Fi can too, so it is off by default.
    host: process.env.WEB_LAN === '1',
    // Vite serves source files by path, and by default anything in the repository. Keep it to what the
    // app imports: the repository root holds key files, private/ and import/.
    fs: {
      allow: ['.', '../../packages/shared', '../../node_modules', '../../CHANGELOG.md'].map((p) =>
        path.resolve(__dirname, p),
      ),
      // Replaces Vite's default list, so that is repeated here.
      deny: ['.env', '.env.*', '*.{crt,pem,key,jks,keystore}', '**/.git/**'],
    },
    proxy: {
      '/api': {
        // Overridable so the e2e stack can run beside a normal `pnpm dev`.
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
