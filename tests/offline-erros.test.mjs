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
const { ehTemporario, lacreDe, recusa, traduzirErro, SemConexao } = await import('../src/util.js');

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

test('permission-denied segura só a placa dela; outro temporário para a fila', async () => {
  const saida = (id, placa, registro) => ({ id, tipo: 'saida', quando: '2026-12-01T10:00:00.000Z', placa, registro, lacre: '1', tentado: true });
  guardado.set('csmi-offline-v1', JSON.stringify({
    email: 'p@x',
    fila: [saida('a', 'AAA1111', 1), saida('b', 'AAA1111', 2), saida('c', '', 3), saida('d', 'BBB2222', 4)],
  }));
  let erro = firebase('permission-denied');
  const enviados = [];
  const api = criarCamadaOffline({
    emailSalvo: async () => 'p@x',
    registrarSaida: async (id) => {
      enviados.push(id);
      if (id === 1) throw traduzirErro(erro);
      return { id, status: 'liberado', criado_em: 'x' };
    },
  });
  await api.sincronizar();
  assert.deepEqual(enviados, [1, 4]); // mesma placa e sem placa esperam
  assert.equal(api.estadoEnvio().naFila, 3);
  assert.ok(api.estadoEnvio().falha);
  enviados.length = 0; erro = firebase('resource-exhausted');
  await api.sincronizar();
  assert.deepEqual(enviados, [1]);
});

test('login não reconhecido na leitura mostra a cópia local', async () => {
  guardado.set('csmi-offline-v1', JSON.stringify({ pendentes: [{ id: '1', status: 'pendente', criado_em: 'x' }] }));
  const api = criarCamadaOffline({ listar: async () => { throw traduzirErro(firebase('unauthenticated')); } });
  assert.equal((await api.listar({ status: 'pendente' })).length, 1);
});

test('lacre negado é lembrado; falha de rede tenta de novo', async () => {
  const cache = new Map();
  let lidas = 0;
  const falha = (code) => async () => { lidas += 1; throw firebase(code); };
  await lacreDe(cache, 'a', falha('unavailable'));
  await lacreDe(cache, 'a', falha('permission-denied'));
  assert.equal(await lacreDe(cache, 'a', falha('permission-denied')), null);
  assert.equal(lidas, 2);
});
