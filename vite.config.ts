/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Content Security Policy of the built application (not of the dev server, which needs its own
 * scripts and a websocket). Everything is inline in the single file, so inline scripts and styles
 * are allowed; what the policy shuts is the rest: no script from anywhere else, no eval, and the
 * page may talk only to the two addresses it is meant to (the release check and the DuckDB engine).
 * If something of a model ever got into the page as markup, it could not load code or send data out.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  'worker-src blob:',
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'connect-src https://api.github.com https://cdn.jsdelivr.net',
  "frame-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const contentSecurityPolicy = (): Plugin => ({
  name: 'dwh-studio-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Build produces a single self-contained dist/index.html that can be opened
// directly from disk (file://) – no server or runtime needs to be installed.
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile(), contentSecurityPolicy()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
