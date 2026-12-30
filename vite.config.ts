import { execSync } from 'node:child_process';
import { createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const require = createRequire(import.meta.url);

// Served from https://<user>.github.io/mtg-vault/ — override with BASE_PATH for other hosts.
const base = process.env.BASE_PATH ?? '/mtg-vault/';

// Shown in Profile → About so you can tell which version a device is running.
function appVersion(): string {
  if (process.env.APP_VERSION) return process.env.APP_VERSION;
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'dev';
  }
}

// The commit's date, not the build time: the same code must build to identical files, otherwise every daily price
// refresh would look like a new app version and make every device reload the app.
function appDate(): string {
  if (process.env.APP_DATE) return process.env.APP_DATE;
  try {
    return execSync('git log -1 --format=%cI', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

// Scan tab OCR (Tesseract.js, Apache-2.0): its worker, WebAssembly cores and English model are served from this site at
// /ocr/<version>/ instead of a CDN. Only the LSTM cores are needed (OEM 1); tesseract.js picks relaxed-SIMD, SIMD or
// plain at run time. They are not precached (≈15 MB): the service worker caches them the first time the scanner runs.
const OCR_VERSION: string = require('tesseract.js/package.json').version;
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};

function ocrFiles(): Plugin {
  return {
    name: 'mtg-vault-ocr-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0].match(/\/ocr\/[^/]+\/([\w.-]+)$/)?.[1];
        const src = file ? OCR_FILES[file] : undefined;
        if (!src) return next();
        res.setHeader('Content-Type', file!.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        createReadStream(require.resolve(src)).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, src] of Object.entries(OCR_FILES)) {
        this.emitFile({ type: 'asset', fileName: `ocr/${OCR_VERSION}/${name}`, source: readFileSync(require.resolve(src)) });
      }
    },
  };
}

export default defineConfig({
  base,
  // the scanner's networks (src/assets/scan-nets.bin)
  assetsInclude: ['**/*.bin'],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __APP_DATE__: JSON.stringify(appDate()),
    __OCR_VERSION__: JSON.stringify(OCR_VERSION),
  },
  plugins: [
    react(),
    ocrFiles(),
    VitePWA({
      registerType: 'autoUpdate',
      // registered from src/main.tsx (virtual:pwa-register) so the app can check for updates and reload itself
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'MTG Vault — Decks & Collection',
        short_name: 'MTG Vault',
        description: 'Build Magic: The Gathering decks, track your collection and prices, and check Commander legality and brackets.',
        theme_color: '#121212',
        background_color: '#121212',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // a new version takes over open pages at once (registerSW then reloads them). vite-plugin-pwa only sets these
        // itself when it injects the registration (injectRegister 'auto'); src/main.tsx registers instead.
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}', 'assets/*.bin'],
        globIgnores: ['data/**', 'ocr/**'],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/\/data\//],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // the Scan tab's OCR engine and model (versioned folder, never changes)
            urlPattern: /\/ocr\/[0-9][^/]*\/[^/]+$/,
            handler: 'CacheFirst',
            options: {
              cacheName: `ocr-${OCR_VERSION}`,
              expiration: { maxEntries: 8 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // the small pictures in the type-ahead lists (the only card images requested with CORS): a cache of their
            // own, so typing card names doesn't push out the pictures of the collection
            urlPattern: ({ url, request }) => url.hostname === 'cards.scryfall.io' && request.mode === 'cors',
            handler: 'CacheFirst',
            options: {
              cacheName: 'name-thumbs',
              expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => url.hostname === 'cards.scryfall.io',
            handler: 'CacheFirst',
            options: {
              cacheName: 'card-images',
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => url.hostname === 'svgs.scryfall.io',
            handler: 'CacheFirst',
            options: {
              cacheName: 'symbols',
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
