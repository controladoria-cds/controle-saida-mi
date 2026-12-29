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

// CSP e preconnect só no build (ctx.server ausente) e com Firebase configurado: dev e demo ficam sem.
// style-src 'unsafe-inline': o atualizador.js injeta <style>. Sem projeto Firebase (demo), não há o que liberar.
const seguranca = {
  name: 'csp-preconnect',
  transformIndexHtml(html, ctx) {
    if (ctx.server) return html;
    const projeto = process.env.VITE_FIREBASE_PROJECT_ID || loadEnv('production', process.cwd(), 'VITE_').VITE_FIREBASE_PROJECT_ID;
    if (!projeto) return html;
    const dados = 'https://firestore.googleapis.com';
    const csp = [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self'",
      `connect-src 'self' ${dados} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://github.com https://api.github.com`,
      "object-src 'none'", "base-uri 'self'",
    ].join('; ');
    return {
      html,
      tags: [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
        { tag: 'link', attrs: { rel: 'preconnect', href: dados, crossorigin: '' }, injectTo: 'head' },
      ],
    };
  },
};

// base relativa: o mesmo build serve o GitHub Pages (subpasta /controle-saida-mi/)
// e o APK (Capacitor carrega os arquivos de dentro do app).
export default defineConfig(({ mode }) => {
  // Demonstração nunca fala com o Firebase real, mesmo com o .env preenchido (variável de ambiente vence arquivo).
  if (mode === 'demo') process.env.VITE_FIREBASE_API_KEY = '';
  return {
    base: './',
    plugins: [extensaoWms, seguranca],
    server: { port: 5190, strictPort: true },
    build: { outDir: 'dist', target: 'es2020' },
  };
});
