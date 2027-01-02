import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  // Relative, because a hosted vault is served from /v/<name>/.
  base: './',
  plugins: [react(), tailwindcss()],
  // The page has the same scanner as the command line, with another way to get at the files.
  resolve: { alias: [{ find: /^\.\/(disk|git)\.ts$/, replacement: fileURLToPath(new URL('web/src/scan/', import.meta.url)) + '$1.ts' }] },
  build: { outDir: '../dist/web', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { port: 7421, strictPort: true, proxy: { '/api': 'http://127.0.0.1:7420', '/cli.mjs': 'http://127.0.0.1:7420' } },
})
