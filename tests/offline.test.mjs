// Fila offline (src/offline.js) com uma base falsa no lugar do Supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const guardado = new Map();
const def = (nome, value) => Object.defineProperty(globalThis, nome, { value, configurable: true, writable: true });
def('window', new EventTarget());
def('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
def('navigator', { onLine: true });
def('localStorage', { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) });
def('setInterval', () => 0); // o reenvio de 20 em 20 s seguraria o processo aberto

const { criarCamadaOffline } = await import('../src/offline.js');
const { gerarCsv, hojeISO, inicioDoDia, recusaDefinitiva, semConexao } = await import('../src/util.js');

const PLACA = 'ABC1D23';
const recusa = (m = 'recusado') => new Error(m);
const temporario = (m = 'canceling statement due to statement timeout') => Object.assign(new Error(m), { temporario: true });

/** Base falsa: `erros` é consumida uma por chamada de escrita (null = deixa passar). */
function montar() {
  guardado.clear();
  const b = { erros: [], chamadas: [], linhas: [], seq: 0, email: null, busca: async () => null };
  const escrever = (nome, args, fazer) => {
    b.chamadas.push([nome, ...args]);
    const e = b.erros.shift();
    if (e) throw e;
    return fazer();
  };
  const mudar = (id, m) => ({ id, placa: PLACA, criado_em: '2026-12-01T10:00:00.000Z', ...m });
  const api = criarCamadaOffline({
    demo: false,
    emailSalvo: async () => b.email,
    perfil: async () => ({ nome: b.email, papel: 'balança' }),
    criar: async (d, o) => escrever('criar', [d, o], () => ({ ...mudar(++b.seq, { status: 'pendente' }), ...d })),
    registrarSaida: async (id, l, o) => escrever('saida', [id, l, o], () => mudar(id, { status: 'liberado', saida_em: new Date().toISOString() })),
    cancelar: async (id, m, o) => escrever('cancelar', [id, m, o], () => mudar(id, { status: 'cancelado', cancelado_em: new Date().toISOString() })),
    buscarPorIdCliente: (id) => b.busca(id),
    listar: async ({ inicio = 0, limite = 500 }) => b.linhas.slice(inicio, inicio + limite),
    finalizadosDesde: async () => b.linhas,
  });
  return { b, api, fila: () => api.estadoEnvio().naFila };
}
const novo = (placa = PLACA) => ({ placa, lacre: '123' });
/** Cadastra sem rede (a 1ª tentativa e a automática falham) e devolve o registro local. */
async function semRede(b, api, dados = novo()) {
  b.erros = [semConexao(), semConexao()];
  const r = await api.criar(dados);
  await new Promise((ok) => { setTimeout(ok, 5); });
  b.erros = [];
  return r;
}

test('classificação: só regra de negócio é recusa definitiva', () => {
  for (const e of [{ code: 'P0001' }, { code: '23505' }, { code: '22P02' },
    { code: '42501', message: 'new row violates row-level security policy for table "saidas"' }]) assert.ok(recusaDefinitiva(e));
  for (const e of [{ code: '57014' }, { code: 'PGRST301' }, { code: '', message: 'Bad gateway' }, { code: null }, {},
    { code: '42501', message: 'permission denied for function registrar_saida' }]) assert.ok(!recusaDefinitiva(e));
});

test('erro temporário mantém na fila, visível, e sobe depois', async () => {
  const { b, api, fila } = montar();
  b.erros = [temporario(), temporario(), temporario()];
  assert.ok((await api.criar(novo()))._naFila);
  await api.sincronizar();
  assert.equal(fila(), 1);
  assert.match(api.estadoEnvio().falha, /timeout/);
  assert.equal(api.rejeitadas().length, 0);
  b.erros = [];
  await api.sincronizar();
  assert.equal(fila(), 0);
  assert.equal(api.estadoEnvio().falha, null);
});

test('recusa de regra vai para não aceitos; tentar de novo leva junto o que depende, na ordem', async () => {
  const { b, api, fila } = montar();
  const r = await semRede(b, api);
  b.erros = [semConexao()];
  await api.registrarSaida(r.id, '123');
  b.erros = [recusa()];
  await api.sincronizar();
  assert.deepEqual(api.rejeitadas().map((o) => o.tipo), ['criar', 'saida']);

  b.chamadas = []; b.erros = [];
  await api.retentarRejeitada(api.rejeitadas()[1].id); // pela dependente
  assert.deepEqual(b.chamadas.map((c) => c[0]), ['criar', 'saida']);
  assert.equal(b.chamadas[1][1], 1); // id do servidor, não o local
  assert.equal(fila() + api.rejeitadas().length, 0);
});

test('operação de outro login não pode ser reenviada', async () => {
  const { b, api, fila } = montar();
  guardado.set('csmi-offline-v1', JSON.stringify({ rejeitadas: [
    { id: 'x', tipo: 'criar', placa: PLACA, quando: 'q', erro: 'Registrado por outro login neste aparelho; não foi enviado.' }] }));
  const outra = criarCamadaOffline({ criar: () => assert.fail('não pode enviar') });
  await outra.retentarRejeitada('x');
  assert.equal(outra.rejeitadas().length + fila() + b.chamadas.length + api.rejeitadas().length, 1);
  assert.equal(outra.rejeitadas()[0].reenviavel, false);
});

test('fila de um login não sobe com a sessão de outro', async () => {
  const { b, api, fila } = montar();
  b.email = 'a@x'; await api.perfil();
  await semRede(b, api);
  b.chamadas = []; b.email = 'b@x'; // B entrou, perfil() ainda não rodou
  await api.sincronizar();
  assert.equal(b.chamadas.length, 0);
  assert.equal(fila(), 1);
  b.email = 'a@x';
  await api.sincronizar();
  assert.equal(b.chamadas.length, 1);
  assert.equal(fila(), 0);
});

test('troca de login: nem a fila nem os não aceitos do anterior são reenviáveis', async () => {
  const { b, api, fila } = montar();
  b.email = 'a@x'; await api.perfil();
  await semRede(b, api);
  b.erros = [recusa()];
  await api.sincronizar();
  await semRede(b, api, novo('XYZ1234'));
  assert.equal(api.rejeitadas()[0].reenviavel, true);
  b.email = 'b@x'; await api.perfil();
  assert.deepEqual(api.rejeitadas().map((o) => o.reenviavel), [false, false]);
  b.chamadas = [];
  for (const o of api.rejeitadas()) await api.retentarRejeitada(o.id);
  assert.equal(b.chamadas.length + fila(), 0);
});

test('cancelar cadastro local: já tentado enfileira o cancelamento; nunca enviado só sai da fila', async () => {
  const { b, api, fila } = montar();
  b.erros = [temporario(), temporario()]; // o servidor pode ter gravado
  const r = await api.criar(novo());
  await new Promise((ok) => { setTimeout(ok, 5); });
  assert.ok((await api.cancelar(r.id, 'motivo'))._naFila);
  await api.sincronizar();
  assert.deepEqual(b.chamadas.map((c) => c[0]), ['criar', 'criar', 'criar', 'cancelar']);
  assert.equal(b.chamadas.at(-1)[1], 1);
  assert.equal(fila(), 0);

  b.chamadas = []; navigator.onLine = false;
  try {
    const s = await api.criar(novo('XYZ1234'));
    await new Promise((ok) => { setTimeout(ok, 5); });
    await api.cancelar(s.id, 'motivo');
    assert.equal(fila() + b.chamadas.length, 0);
  } finally { navigator.onLine = true; }
});

test('falha na consulta de confirmação não vira recusa; achar o cadastro vira sucesso', async () => {
  const { b, api, fila } = montar();
  await semRede(b, api);
  for (const erro of [semConexao(), temporario()]) {
    b.erros = [recusa()]; b.busca = async () => { throw erro; };
    await api.sincronizar();
    assert.equal(fila(), 1);
    assert.equal(api.rejeitadas().length, 0);
  }
  b.erros = [recusa()]; b.busca = async () => ({ id: 9, placa: PLACA, status: 'pendente', criado_em: 'x' });
  await api.sincronizar();
  assert.equal(fila() + api.rejeitadas().length, 0);
});

test('envio direto não manda a hora do aparelho; o da fila manda', async () => {
  const { b, api } = montar();
  await api.criar(novo());
  await api.registrarSaida(1, '123');
  await api.cancelar(2, 'motivo');
  assert.deepEqual(b.chamadas.map((c) => c.at(-1).quando), [null, null, null]);

  await semRede(b, api, novo('XYZ1234'));
  b.chamadas = [];
  await api.sincronizar();
  assert.match(b.chamadas[0].at(-1).quando, /^\d{4}-\d\d-\d\dT/);
});

test('listarTudo pagina de 1000 em 1000; só a consulta de hoje atualiza a cópia', async () => {
  const { b, api } = montar();
  b.linhas = Array.from({ length: 2300 }, (_, i) => ({ id: i, status: 'liberado', criado_em: '2026-01-01', saida_em: '2026-01-02' }));
  assert.equal((await api.listarTudo({ status: 'liberado', desde: '2026-01-02', ate: '2026-01-03' })).length, 2300);
  const copia = () => JSON.parse(guardado.get('csmi-offline-v1') || '{"finalizados":[]}').finalizados.length;
  await api.finalizadosDesde('2026-01-01T03:00:00.000Z');
  assert.equal(copia(), 0);
  await api.finalizadosDesde(inicioDoDia(hojeISO()));
  assert.equal(copia(), 2300);
});

test('CSV: BOM, separador, aspas e fórmulas neutralizadas', () => {
  assert.equal(gerarCsv([['a"b', null], ['=1+1', '@x'], ['-2', 'ok']]), '\uFEFF"a""b";""\r\n"\'=1+1";"\'@x"\r\n"\'-2";"ok"');
});
