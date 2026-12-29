// O cliente real (src/api.js, src/chegada/api.js, src/offline.js) contra os emuladores Auth + Firestore.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  Timestamp, collection, connectFirestoreEmulator, doc, getDoc, getDocs, initializeFirestore, setDoc, terminate,
  updateDoc,
} from 'firebase/firestore';
import { carregarCliente } from './ambiente.mjs';

const PROJETO = 'demo-csmi';
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`;
const [HOST, PORTA] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const DIA = 86400000;

let env;
let cliente;
const pessoas = {};

const semRegras = async (fn) => {
  let r;
  await env.withSecurityRulesDisabled(async (ctx) => { r = await fn(ctx.firestore()); });
  return r;
};
const ler = (...c) => semRegras(async (db) => (await getDoc(doc(db, ...c))).data());
const todos = (col) => semRegras(async (db) => (await getDocs(collection(db, col))).docs.map((d) => ({ id: d.id, ...d.data() })));
const mudar = (dados, ...c) => semRegras((db) => updateDoc(doc(db, ...c), dados));

function instancia(nome) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJETO }, nome);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, AUTH, { disableWarnings: true });
  const db = initializeFirestore(app, {});
  connectFirestoreEmulator(db, HOST, Number(PORTA));
  return { app, auth, db };
}

async function entrar(chave, nome, papel, apaga = false) {
  const i = instancia(chave);
  const email = `${chave}@teste.local`;
  const { user } = await createUserWithEmailAndPassword(i.auth, email, 'senha-de-teste');
  await semRegras((db) => setDoc(doc(db, 'perfis', user.uid), { nome, email, papel, pode_apagar_historico: apaga }));
  const api = cliente.criarApiFirebase(i);
  await api.perfil(); // como o app: define a função antes de qualquer lista
  pessoas[chave] = { ...i, uid: user.uid, email, api, chegada: cliente.criarChegadaFirebase(i) };
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJETO,
    firestore: { host: HOST, port: Number(PORTA), rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
  });
  await env.clearFirestore();
  cliente = await carregarCliente();
  await entrar('bal', 'Ana', 'balança');
  await entrar('port', 'Beto', 'portaria');
  await entrar('adm', 'Dono', 'admin');
  await entrar('apaga', 'Hugo', 'balança', true);
});

after(async () => {
  for (const { app, db } of Object.values(pessoas)) { await terminate(db); await deleteApp(app); }
  await cliente?.vite.close();
  await env?.cleanup();
});

const criar = (placa, lacre = 'L1', opcoes) => pessoas.bal.api.criar({ placa, lacre }, opcoes);
const liberar = (id, lacre = 'L1', opcoes) => pessoas.port.api.registrarSaida(id, lacre, opcoes);
const cancelar = (id, opcoes) => pessoas.bal.api.cancelar(id, 'motivo do teste', opcoes);
const agora = (iso, folga = 60000) => assert.ok(Math.abs(Date.parse(iso) - Date.now()) < folga, `hora fora de agora: ${iso}`);
const ficha = (placa) => ({ carreta: placa, motorista: 'José', cpf: '12345678901', telefone: '11987654321' });

test('criar, liberar e cancelar; repetir devolve o mesmo sem gravar de novo', async () => {
  const idCliente = randomUUID();
  const a = await criar('AAA1A11', ' 00123 ', { idCliente });
  assert.equal(a.status, 'pendente');
  for (const quando of [null, new Date().toISOString()]) { // reenvio direto e da fila
    assert.equal((await criar('AAA1A11', ' 00123 ', { idCliente, quando })).id, a.id);
  }
  assert.equal((await liberar(a.id, '123')).status, 'liberado');
  const gravada = await ler('saidas', a.id);
  assert.equal((await liberar(a.id, '123')).status, 'liberado');
  assert.ok((await ler('saidas', a.id)).saida_em.isEqual(gravada.saida_em));
  assert.equal(await ler('placas_pendentes', 'AAA1A11'), undefined);

  const b = await criar('AAA1A12');
  assert.equal((await cancelar(b.id)).status, 'cancelado');
  assert.equal((await cancelar(b.id)).status, 'cancelado');
  assert.equal(await ler('placas_pendentes', 'AAA1A12'), undefined);
});

test('lacre errado é recusa e a saída continua pendente', async () => {
  const a = await criar('BBB1B11', 'CERTO');
  await assert.rejects(liberar(a.id, 'ERRADO'), (e) => e.recusa === true && /Lacre não confere/.test(e.message));
  assert.equal((await ler('saidas', a.id)).status, 'pendente');
});

test('placa repetida não entra', async () => {
  await criar('CCC1C11');
  await assert.rejects(criar('CCC1C11'), /já está aguardando saída/);
});

test('hora do aparelho fora da janela (8 dias atrás, 10 min à frente) não é recusa', async () => {
  for (const [placa, placa2, desvio] of [['DDD1D11', 'DDD1D12', -8 * DIA], ['DDD1D13', 'DDD1D14', 10 * 60000]]) {
    const quando = new Date(Date.now() + desvio).toISOString();
    const a = await criar(placa, 'L1', { quando });
    agora(a.criado_em);
    agora((await ler('saidas', a.id)).criado_em.toDate().toISOString());
    // 8 dias atrás é antes do cadastro: vale a hora do cadastro; no futuro, a do servidor.
    agora((await liberar(a.id, 'L1', { quando })).saida_em);
    const b = await criar(placa2);
    agora((await cancelar(b.id, { quando })).cancelado_em);
  }
});

test('saída finaliza a chegada aguardando da mesma placa', async () => {
  const id = await pessoas.bal.chegada.registrar({ fluxo: 'carregamento', ficha: ficha('EEE1E11') });
  assert.deepEqual(await ler('chegada_aberta', 'EEE1E11'), { id });
  const a = await criar('EEE1E11');
  await liberar(a.id);
  const c = await ler('chegadas', String(id));
  assert.equal(c.ficha.status, 'Finalizado');
  assert.ok(c.ficha.saida.isEqual((await ler('saidas', a.id)).saida_em));
  assert.equal(await ler('chegada_aberta', 'EEE1E11'), undefined);
});

test('índice chegada_aberta velho não trava a portaria e vai para a auditoria', async () => {
  const id = await pessoas.bal.chegada.registrar({ fluxo: 'carregamento', ficha: ficha('FFF1F11') });
  await mudar({ 'ficha.status': 'Finalizado' }, 'chegadas', String(id)); // o índice ficou para trás
  const a = await criar('FFF1F11');
  assert.equal((await liberar(a.id)).status, 'liberado');
  assert.equal((await ler('saidas', a.id)).status, 'liberado');
  const erros = (await todos('auditoria')).filter((x) => x.acao === 'erro_finalizar_chegada');
  assert.deepEqual(erros.map((x) => x.detalhe.saida), [a.id]);
});

test('função trocada com fila pendente: a saída fica na fila e sobe quando a função volta', async () => {
  const a = await criar('GGG1G11');
  const { port } = pessoas;
  const app = cliente.criarCamadaOffline(port.api);
  await app.perfil();
  await app.listar({ status: 'pendente' }); // cópia local para conferir o lacre sem rede
  navigator.onLine = false;
  try {
    assert.equal((await app.registrarSaida(a.id, 'L1'))._naFila, true);
    await app.sincronizar();
    await mudar({ papel: 'balança' }, 'perfis', port.uid);
    navigator.onLine = true;
    await app.sincronizar();
    assert.equal(app.estadoEnvio().naFila, 1);
    assert.equal(app.estadoEnvio().rejeitadas, 0);
    assert.equal((await ler('saidas', a.id)).status, 'pendente');
  } finally {
    navigator.onLine = true;
    await mudar({ papel: 'portaria' }, 'perfis', port.uid);
  }
  await app.sincronizar();
  assert.equal(app.estadoEnvio().naFila, 0);
  assert.equal((await ler('saidas', a.id)).status, 'liberado');
});

test('registrar, editar, mudar status, WMS e apagar chegada', async () => {
  const { bal, apaga } = pessoas;
  const id = await bal.chegada.registrar({ fluxo: 'carregamento', ficha: ficha('HHH1H11') });
  await assert.rejects(bal.chegada.registrar({ fluxo: 'carregamento', ficha: ficha('HHH1H11') }), { codigo: 'duplicada' });
  assert.ok((await bal.chegada.listar({})).linhas.some((l) => l.id === id));

  await bal.chegada.editar(id, { carreta: 'HHH1H12', motorista: 'Maria', cpf: '98765432100' });
  const { ficha: editada } = await bal.chegada.obter(id);
  assert.equal(editada.motorista, 'Maria');
  assert.equal(editada.cpf, '98765432100');
  assert.equal(await ler('chegada_aberta', 'HHH1H11'), undefined);
  assert.deepEqual(await ler('chegada_aberta', 'HHH1H12'), { id });

  await bal.chegada.mudarStatus(id, 'Aguardando pátio', 'Finalizado');
  assert.equal(await ler('chegada_aberta', 'HHH1H12'), undefined);
  await bal.chegada.mudarStatus(id, 'Finalizado', 'Aguardando pátio');
  await bal.chegada.wms(id, 'Lançada', 'ok');

  await assert.rejects(bal.chegada.apagar(id), /não tem permissão/);
  await apaga.chegada.apagar(id);
  assert.equal(await ler('chegadas', String(id)), undefined);
  assert.equal(await ler('chegadas_privado', String(id)), undefined);
  assert.equal(await ler('chegada_aberta', 'HHH1H12'), undefined);
  const trilha = (await todos('auditoria')).map((x) => x.id);
  assert.ok(trilha.includes(`chegada_editar_${id}_1`));
  assert.ok(trilha.includes(`chegada_apagar_${id}`));
});

test('usuários: criar, listar, trocar senha, alterar, redefinir', async () => {
  const { adm } = pessoas;
  const dados = { email: 'novo@teste.local', nome: 'Nova Pessoa', papel: 'portaria', senha: 'senha-inicial' };
  await adm.api.usuarios.criar(dados);
  await assert.rejects(adm.api.usuarios.criar(dados), /Já existe um usuário/);
  const novo = (await adm.api.usuarios.listar()).find((u) => u.email === dados.email);
  assert.equal(novo.papel, 'portaria');
  assert.equal(novo.trocar_senha, true);

  const i = instancia('novo');
  pessoas.novo = i; // fechado no after
  await signInWithEmailAndPassword(i.auth, dados.email, dados.senha);
  const api = cliente.criarApiFirebase(i);
  await api.trocarSenha('senha-definitiva', dados.senha);
  assert.equal((await api.perfil()).trocar_senha, false);

  await adm.api.usuarios.alterar({ id: novo.id, nome: 'Outro Nome', papel: null });
  assert.equal((await ler('perfis', novo.id)).papel, null);
  await adm.api.usuarios.senha(novo);
});

// Por último: apaga tudo o que os testes anteriores gravaram.
test('apagar histórico, em mais de um lote, com e sem pendentes', async () => {
  await semRegras(async (db) => {
    for (let n = 0; n < 42; n += 1) {
      const id = randomUUID();
      const placa = `ZZZ${String(n).padStart(4, '0')}`;
      const status = n < 12 ? 'pendente' : 'liberado';
      await setDoc(doc(db, 'saidas', id), { placa, status, criado_em: Timestamp.now() });
      await setDoc(doc(db, 'saidas_lacre', id), { lacre: 'L1' });
      if (status === 'pendente') await setDoc(doc(db, 'placas_pendentes', placa), { saida: id });
    }
  });
  const { bal, apaga } = pessoas;
  await assert.rejects(bal.api.apagarHistorico());
  const antes = await todos('saidas');
  const pendentes = antes.filter((s) => s.status === 'pendente').length;

  assert.equal(await apaga.api.apagarHistorico(), antes.length - pendentes);
  assert.equal((await todos('saidas')).length, pendentes);
  assert.equal(await apaga.api.apagarHistorico({ incluirPendentes: true }), pendentes);
  for (const col of ['saidas', 'saidas_lacre', 'placas_pendentes']) assert.deepEqual(await todos(col), [], col);
  assert.equal((await todos('auditoria')).filter((x) => x.acao === 'apagar_historico').length, 2);
});
