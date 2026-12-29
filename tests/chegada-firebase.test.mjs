// Cliente Firestore da Chegada contra um Firestore de mentira em memória: confere a lógica (duplicidade,
// índice chegada_aberta, auditoria, partes do relatório). As regras são testadas em tests/regras (emulador).
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const FALSO = `
const docs = globalThis.__docs = new Map();
const copia = (v) => (v instanceof Timestamp || v === null || typeof v !== 'object') ? v
  : Array.isArray(v) ? v.map(copia) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copia(x)]));
export class Timestamp {
  constructor(d) { this.d = d; }
  static fromDate(d) { return new Timestamp(d); }
  toDate() { return this.d; }
  toMillis() { return this.d.getTime(); }
}
const APAGAR = Symbol('apagar');
export const deleteField = () => APAGAR;
export const serverTimestamp = () => new Timestamp(new Date());
export const doc = (_, ...c) => ({ path: c.join('/') });
export const collection = (_, ...c) => ({ path: c.join('/'), colecao: true });
export const where = (campo, op, v) => (d) => (op === '>=' ? d[campo].toMillis() >= v.toMillis() : d[campo].toMillis() <= v.toMillis());
export const query = (c, ...filtros) => ({ ...c, filtros });
const foto = (path) => { const d = docs.get(path); return { ref: { path }, exists: () => !!d, data: () => d && copia(d), metadata: { fromCache: false } }; };
const lista = (c) => ({ metadata: { fromCache: false }, docs: [...docs.keys()]
  .filter((p) => p.startsWith(c.path + '/') && !p.slice(c.path.length + 1).includes('/')
    && (c.filtros || []).every((f) => f(docs.get(p)))).map(foto) });
const ler = (r) => (r.colecao ? lista(r) : foto(r.path));
export const getDoc = async (r) => foto(r.path);
export const getDocFromServer = getDoc;
export const getDocs = async (c) => lista(c);
export const getDocsFromServer = getDocs;
export const deleteDoc = async (r) => { docs.delete(r.path); };
const escutas = new Set();
export function onSnapshot(r, _, ok) { const e = () => ok(ler(r)); escutas.add(e); queueMicrotask(e); return () => escutas.delete(e); }
export async function runTransaction(_, fn) {
  const fila = [];
  const gravar = (f) => fila.push(f);
  const r = await fn({
    get: async (x) => { if (fila.length) throw new Error('leitura depois de gravação'); return foto(x.path); },
    set: (x, d) => gravar(() => docs.set(x.path, copia(d))),
    delete: (x) => gravar(() => docs.delete(x.path)),
    update: (x, m) => gravar(() => {
      const d = copia(docs.get(x.path));
      for (const [k, v] of Object.entries(m)) {
        const [a, b] = k.split('.');
        const alvo = b ? d[a] : d;
        if (v === APAGAR) delete alvo[b || a]; else alvo[b || a] = copia(v);
      }
      docs.set(x.path, d);
    }),
  });
  fila.forEach((f) => f());
  escutas.forEach((e) => e());
  return r;
}
`;
const url = (codigo) => `data:text/javascript,${encodeURIComponent(codigo)}`;
const MODULOS = {
  'firebase/firestore': url(FALSO),
  '../firebase.js': url("export const firebase = () => ({ db: {}, auth: { currentUser: { uid: 'adm' } } });"),
};
registerHooks({ resolve: (s, c, proximo) => (MODULOS[s] ? { url: MODULOS[s], shortCircuit: true } : proximo(s, c)) });

const { criarChegadaFirebase } = await import('../src/chegada/api.js');
const api = criarChegadaFirebase();
const docs = () => globalThis.__docs;
const dia = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const ficha = (extra = {}) => ({
  viagem: 'spe1', carreta: 'aaa1a11', chegada: `${dia(1)}T08:00:00`, motorista: 'João', cpf: '123.456.789-01', telefone: '11999990000', ...extra,
});
await api.importacoes(); // carrega o Firestore de mentira
docs().set('perfis/adm', { nome: 'Dono', papel: 'admin', pode_apagar_historico: true });

test('relatório: cpf/lacre só em privado; a viagem fica em trânsito até chegar', async () => {
  await api.importar('carregamento', 'p.xlsx', {
    linhas: 1, ignoradas: 0,
    grupos: [{ keys: ['V:SPE1', 'P:AAA1A11'], rows: [{ viagem: 'SPE1', carreta: 'AAA1A11', cpf: '12345678901', lacre: 'L1', embarque: dia(2) }] }],
  });
  assert.doesNotMatch(docs().get('chegada_importacoes/1/partes/0').dados, /"(cpf|lacre)"/);
  const [v] = await api.buscar('spe1');
  assert.equal(v.ficha.cpf, '12345678901');
  assert.equal((await api.transito()).viagens.length, 1);
});

test('registrar, duplicidade, índice e status', async () => {
  const id = await api.registrar({ fluxo: 'carregamento', ficha: ficha(), origem: 100000 });
  assert.equal(id, 1);
  assert.equal(docs().get('chegadas/1').ficha.cpf, undefined);
  assert.equal(docs().get('chegadas_privado/1').cpf, '123.456.789-01');
  assert.deepEqual(docs().get('chegada_aberta/AAA1A11'), { id: 1 });
  assert.equal((await api.listar({ busca: 'spe' })).linhas.length, 1);
  assert.equal((await api.transito()).viagens.length, 0);
  await assert.rejects(api.registrar({ fluxo: 'carregamento', ficha: ficha() }), { codigo: 'duplicada' });
  await assert.rejects(api.registrar({ fluxo: 'recebimento', ficha: ficha({ lacre: 'X' }) }), { codigo: 'outra-base' });

  await api.mudarStatus(1, 'Aguardando pátio', 'Finalizado');
  assert.equal(docs().get('chegada_aberta/AAA1A11'), undefined);
  await assert.rejects(api.mudarStatus(1, 'Aguardando pátio', 'Finalizado'), { codigo: 'conflito' });
  await api.mudarStatus(1, 'Finalizado', 'Aguardando pátio');
  assert.deepEqual(docs().get('chegada_aberta/AAA1A11'), { id: 1 });
});

test('sem SPE: cavalo e carreta contam para a duplicidade', async () => {
  await api.registrar({ fluxo: 'carregamento', ficha: ficha({ viagem: '', carreta: 'BBB2B22', cavalo: '' }) });
  await assert.rejects(api.registrar({ fluxo: 'carregamento', ficha: ficha({ viagem: '', carreta: 'CCC3C33', cavalo: 'BBB2B22' }) }), { codigo: 'duplicada' });
});

test('editar move o índice e audita; WMS; apagar limpa tudo', async () => {
  const antiga = docs().get('chegadas/1').chave_id;
  await api.editar(1, { viagem: 'SPE9', carreta: 'DDD4D44' });
  const c = docs().get('chegadas/1');
  assert.equal(c.revisao, 1);
  assert.notEqual(c.chave_id, antiga);
  assert.equal(docs().get(`chegada_chaves/${antiga}`), undefined);
  assert.equal(docs().get('chegada_aberta/AAA1A11'), undefined);
  assert.deepEqual(docs().get('chegada_aberta/DDD4D44'), { id: 1 });
  const { detalhe } = docs().get('auditoria/chegada_editar_1_1');
  assert.equal(detalhe.depois.viagem, 'SPE9');
  assert.deepEqual(detalhe.privado_antes, { cpf: '123.456.789-01', lacre: '' });

  await api.wms(1, 'Lançada');
  await api.wms(1, 'Erro', 'tarde');
  assert.equal((await api.obter(1)).ficha.wms.status, 'Lançada');

  await api.apagar(1);
  for (const p of ['chegadas/1', 'chegadas_privado/1', `chegada_chaves/${c.chave_id}`, 'chegada_aberta/DDD4D44']) {
    assert.equal(docs().get(p), undefined, p);
  }
  assert.deepEqual(docs().get('auditoria/chegada_apagar_1').detalhe.privado_antes, { cpf: '123.456.789-01', lacre: '' });
});

test('janela de 90 dias: antiga só com filtro de data; o trânsito recua até o embarque', async () => {
  await api.registrar({ fluxo: 'carregamento', ficha: ficha({ viagem: 'VELHA', carreta: 'EEE5E55', chegada: `${dia(200)}T08:00:00` }) });
  const tem = async (filtro) => (await api.listar(filtro)).linhas.some((l) => l.viagem === 'VELHA');
  assert.equal(await tem({}), false);
  assert.equal(await tem({ de: dia(210) }), true);
  assert.equal(await tem({ ate: dia(150) }), true);
  await assert.rejects(api.registrar({ fluxo: 'carregamento', ficha: ficha({ viagem: 'velha' }) }), { codigo: 'duplicada' });

  await api.importar('carregamento', 'v.xlsx', {
    linhas: 1, ignoradas: 0, grupos: [{ keys: ['V:VELHA'], rows: [{ viagem: 'VELHA', embarque: dia(205) }] }],
  });
  assert.equal((await api.transito()).viagens.length, 0);
});
