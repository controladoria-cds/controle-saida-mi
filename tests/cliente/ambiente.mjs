// Carrega src/ (o cliente real) em Node pelo Vite, com o mínimo de navegador simulado.
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const guardado = new Map();
const definir = (nome, value) => Object.defineProperty(globalThis, nome, { value, configurable: true, writable: true });
definir('navigator', { onLine: true, userAgent: 'node' });
definir('localStorage', {
  getItem: (k) => guardado.get(k) ?? null,
  setItem: (k, v) => { guardado.set(k, String(v)); },
  removeItem: (k) => { guardado.delete(k); },
});
definir('window', new EventTarget());
definir('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
// O intervalo da fila offline não pode segurar o processo.
const intervalo = globalThis.setInterval;
globalThis.setInterval = (...a) => intervalo(...a).unref();

export async function carregarCliente() {
  // Nunca o projeto real: sem .env e sem VITE_FIREBASE_* do ambiente (api.js sobe em demonstração).
  for (const k of Object.keys(process.env)) if (k.startsWith('VITE_')) delete process.env[k];
  const vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    configFile: false, envDir: false, appType: 'custom', logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  const carregar = (m) => vite.ssrLoadModule(`/src/${m}.js`);
  const { criarApiFirebase } = await carregar('api');
  // Depois de api.js: criar login (2ª instância do app) precisa de uma configuração, aqui a do emulador.
  Object.assign((await carregar('firebase')).FIREBASE_CONFIG, { apiKey: 'demo-key', projectId: 'demo-csmi' });
  return {
    vite,
    criarApiFirebase,
    criarChegadaFirebase: (await carregar('chegada/api')).criarChegadaFirebase,
    criarCamadaOffline: (await carregar('offline')).criarCamadaOffline,
  };
}
