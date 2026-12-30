import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [
    react(),
    // list of every app file, so the service worker can save the whole app on the phone (works offline)
    {
      name: 'asset-list',
      generateBundle(_opts, bundle) {
        const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !/(cyrillic|greek|vietnamese)/.test(f)).map((f) => '/' + f);
        this.emitFile({ type: 'asset', fileName: 'asset-list.json', source: JSON.stringify(files) });
      },
    },
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/web', import.meta.url)),
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8788' },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: { charts: ['recharts'], dnd: ['@dnd-kit/core'] },
      },
    },
  },
});
