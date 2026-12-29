// Classificação dos erros do Firebase (util.js) e o efeito dela na fila (offline.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const guardado = new Map();
const def = (nome, value) => Object.defineProperty(globalThis, nome, { value, configurable: true, writable: true });
def('window', new EventTarget());
def('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
def('navigator', { onLine: true });
def('localStorage', { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) });
def('setInterval', () => 0);

const { criarCamadaOffline } = await import('../src/offline.js');
const { ehTemporario, recusa, traduzirErro, SemConexao } = await import('../src/util.js');

const firebase = (code) => Object.assign(new Error(code), { code });

test('nenhum código do Firebase (nem erro inesperado) vira recusa', () => {
  for (const code of ['permission-denied', 'unavailable', 'deadline-exceeded', 'aborted', 'unauthenticated',
    'resource-exhausted', 'internal', 'not-found', 'invalid-argument', 'auth/user-token-expired']) {
    assert.ok(ehTemporario(traduzirErro(firebase(code))), code);
  }
  assert.ok(ehTemporario(traduzirErro(new TypeError('x is undefined'))));
  for (const code of ['unavailable', 'auth/network-request-failed']) assert.ok(traduzirErro(firebase(code)) instanceof SemConexao);
  const r = recusa('Lacre não confere.');
  assert.equal(traduzirErro(r), r);
  assert.ok(!ehTemporario(r));
});

test('fila antiga (ids numéricos): permission-denied fica; recusa identificada sai para não aceitos', async () => {
  guardado.set('csmi-offline-v1', JSON.stringify({
    email: 'p@x', fila: [{ id: 'op1', tipo: 'saida', quando: '2026-12-01T10:00:00.000Z', registro: 7, lacre: '1', tentado: true }],
  }));
  let erro = firebase('permission-denied');
  const vistos = [];
  const api = criarCamadaOffline({
    emailSalvo: async () => 'p@x',
    registrarSaida: async (id) => { vistos.push(id); throw traduzirErro(erro); },
  });
  await api.sincronizar();
  assert.equal(api.estadoEnvio().naFila, 1);
  assert.equal(api.rejeitadas().length, 0);
  erro = recusa('Lacre não confere.');
  await api.sincronizar();
  assert.equal(api.estadoEnvio().naFila, 0);
  assert.equal(api.rejeitadas().length, 1);
  assert.equal(String(vistos[0]), '7');
});
