import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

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

// base relativa: o mesmo build serve o GitHub Pages (subpasta /controle-saida-mi/)
// e o APK (Capacitor carrega os arquivos de dentro do app).
export default defineConfig({
  base: './',
  plugins: [extensaoWms],
  server: { port: 5190, strictPort: true },
  build: { outDir: 'dist', target: 'es2020' },
});
