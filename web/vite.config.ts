import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    cloudflare(),
    // Installable app that works offline: a service worker caches every file.
    VitePWA({
      // A new version waits until the user chooses to reload (see update.ts),
      // so an update never interrupts a conversion.
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        // Same as the start URL, so existing installs stay the same app.
        id: '/',
        name: 'Cleanpage',
        short_name: 'Cleanpage',
        description: 'Photos of sheet music to one clean PDF',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#ffffff',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        cleanupOutdatedCaches: true,
        // Finished PDFs are put in this cache by the page (see downloads.ts) and
        // served from it, so any browser window can open or save them.
        navigateFallbackDenylist: [/^\/downloads\//],
        runtimeCaching: [
          {
            urlPattern: /\/downloads\//,
            handler: 'CacheOnly',
            options: { cacheName: 'downloads' },
          },
        ],
      },
    }),
  ],
});
