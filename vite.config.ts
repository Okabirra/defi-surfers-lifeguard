import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Content Security Policy aplicada apenas no build final.
 * (O servidor de desenvolvimento injeta scripts inline que a CSP bloquearia.)
 *
 * - script-src 'self'  → só corre código que vem da própria app (sem CDNs, sem inline).
 * - connect-src https: → necessário para falar com qualquer RPC que o utilizador configure.
 * - object-src/base-uri/form-action 'none' → fecha vetores clássicos de injeção.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "worker-src 'none'",
  "manifest-src 'self'",
].join('; ');

const cspPlugin = (): Plugin => ({
  name: 'lifeguard-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace(
      '<!-- CSP -->',
      `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
    );
  },
});

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.GITHUB_SHA ?? 'local').slice(0, 7)) },
  plugins: [react(), cspPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    outDir: 'dist',
    chunkSizeWarningLimit: 800,
  },
  server: { port: 5173, strictPort: true },
});
