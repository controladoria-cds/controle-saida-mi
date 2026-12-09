import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

// Publica a extensão do WMS no Pages (/extensao/ + versao.json): é de onde ela se atualiza.
const extensaoWms = {
  name: 'extensao-wms',
  generateBundle() {
    if (process.env.VITE_APK) return;
    const arquivos = readdirSync('extensao-wms');
    for (const f of arquivos) this.emitFile({ type: 'asset', fileName: `extensao/${f}`, source: readFileSync(`extensao-wms/${f}`) });
    const { version } = JSON.parse(readFileSync('extensao-wms/manifest.json', 'utf8'));
    this.emitFile({ type: 'asset', fileName: 'extensao/versao.json', source: JSON.stringify({ versao: version, arquivos }) });
  },
};

// CSP e preconnect só no build (ctx.server ausente) e com Supabase configurado: dev e demo ficam sem.
// style-src 'unsafe-inline': o atualizador.js injeta <style>. Sem SUPABASE_URL (demo), não há o que liberar.
const seguranca = {
  name: 'csp-preconnect',
  transformIndexHtml(html, ctx) {
    if (ctx.server) return html;
    const url = process.env.VITE_SUPABASE_URL || loadEnv('production', process.cwd(), 'VITE_').VITE_SUPABASE_URL;
    if (!url) return html;
    const origem = new URL(url).origin;
    const csp = [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self'",
      `connect-src 'self' ${origem} ${origem.replace(/^http/, 'ws')} https://github.com https://api.github.com`,
      "object-src 'none'", "base-uri 'self'",
    ].join('; ');
    return {
      html,
      tags: [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
        { tag: 'link', attrs: { rel: 'preconnect', href: origem, crossorigin: '' }, injectTo: 'head' },
      ],
    };
  },
};

// base relativa: o mesmo build serve o GitHub Pages (subpasta /controle-saida-mi/)
// e o APK (Capacitor carrega os arquivos de dentro do app).
export default defineConfig({
  base: './',
  plugins: [extensaoWms, seguranca],
  server: { port: 5190, strictPort: true },
  build: { outDir: 'dist', target: 'es2020' },
});
