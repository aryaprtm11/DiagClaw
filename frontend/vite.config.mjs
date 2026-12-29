import { readdirSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { componentAsset, PALETTE } from './src/core.mjs';

const fonts = readdirSync(new URL('./public/assets/fonts/', import.meta.url))
  .filter((filename) => /\.(?:ttf|woff2)$/.test(filename))
  .map((filename) => '/assets/fonts/' + filename);
const shapePacks = readdirSync(new URL('./public/assets/shape-packs/', import.meta.url))
  .filter(filename => filename.endsWith('.json')).map(filename => '/assets/shape-packs/' + filename);

const shell = [
  '/', '/editor', '/login', '/register', '/forgot-password', '/reset-password', '/DiagClaw.ico', '/logo.jpeg', '/manifest.webmanifest',
  '/assets/cursors/laser.svg',
  ...fonts, ...shapePacks, ...PALETTE.map(({ id }) => componentAsset(id))
];
const target = process.env.DIAGRAM_IC_API_URL || 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react(), {
    name: 'diagram-ic-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const compiled = Object.keys(bundle).filter((filename) => /\.(?:js|css)$/.test(filename)).map((filename) => '/' + filename);
      const template = readFileSync(new URL('./sw-template.mjs', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset', fileName: 'sw.js',
        source: template.replace('/* SHELL_ASSETS */ []', JSON.stringify([...shell, ...compiled]))
      });
    }
  }],
  server: { host: '127.0.0.1', strictPort: true, proxy: { '/api': target } },
  preview: { host: '127.0.0.1', proxy: { '/api': target } }
});
