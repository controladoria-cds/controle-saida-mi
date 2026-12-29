// Porta de tests/sql.test.mjs (garantias do servidor) + ataques.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { hashLacre } from '../../src/util.js';
import {
  ambiente, semRegras, ler, docSaida, novaSaida, criarSaida, liberar, cancelar, auditoria, perfil, horas, randomUUID,
  assertFails, assertSucceeds, doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, collection, getDocs,
} from './apoio.mjs';

let env;
let como;
before(async () => { ({ env, como } = await ambiente()); });
after(() => env.cleanup());

test('cadastro: status, autor, nome e hora não são escolhidos pelo cliente', async () => {
  const bal = como('bal');
  for (const extra of [{ status: 'liberado' }, { criado_por_nome: 'hacker' }, { criado_por: 'adm' },
    { saida_por_nome: 'x' }, { criado_em: horas(72) }, { criado_em: horas(-24 * 8) }, { lacre: 'L1' }]) {
    await assertFails(criarSaida(bal, 'bal', 'ABC1D23', 'L1', { extra }));
  }
  await assertFails(criarSaida(como('port'), 'port', 'ABC1D23', 'L1'));
  await assertFails(criarSaida(bal, 'bal', 'abc1d23', 'L1'));
  await novaSaida(bal, 'bal', 'ABC1D23', ' L1 ');
  await novaSaida(bal, 'bal', 'HOR5678', '1', { extra: { criado_em: horas(-2) } });
});

test('placa pendente não duplica (nem no mesmo lote, nem sem a trava)', async () => {
  const bal = como('bal');
  await novaSaida(bal, 'bal', 'DUP1234');
  await assertFails(criarSaida(bal, 'bal', 'DUP1234', 'L2'));
  await assertFails(criarSaida(bal, 'bal', 'DUP1234', 'L2', { trava: false }));
  await assertFails(criarSaida(bal, 'bal', 'SEM1234', 'L2', { trava: false }));
  for (const uid of ['bal', 'port', 'adm', 'apaga']) {
    await assertFails(deleteDoc(doc(como(uid), 'placas_pendentes', 'DUP1234')));
  }
  const b = writeBatch(bal);
  for (const id of [randomUUID(), randomUUID()]) {
    b.set(doc(bal, 'saidas', id), docSaida('bal', id, 'DOI1234', 'L1'));
    b.set(doc(bal, 'saidas_lacre', id), { lacre: 'L1' });
    b.set(doc(bal, 'placas_pendentes', 'DOI1234'), { saida: id });
  }
  await assertFails(b.commit());
});

test('reenvio com o mesmo id_cliente não cria nem sobrescreve', async () => {
  const bal = como('bal');
  const id = await novaSaida(bal, 'bal', 'OFF1234', 'L9');
  await assertFails(criarSaida(bal, 'bal', 'OFF5678', 'L9', { id }));
  await assertFails(criarSaida(bal, 'bal', 'OFF9999', 'L9', { extra: { id_cliente: id } }));
});

test('lacre: obrigatório, até 40, hash e marca VAZIO conferidos', async () => {
  const bal = como('bal');
  await assertFails(criarSaida(bal, 'bal', 'LAC9999', '   '));
  await assertFails(criarSaida(bal, 'bal', 'LAC9998', '9'.repeat(41)));
  await assertFails(criarSaida(bal, 'bal', 'LAC9997', 'L1', { extra: { lacre_hash: 'zzz' } }));
  await assertFails(criarSaida(bal, 'bal', 'LAC9996', 'L1', { extra: { lacre_vazio: true } }));
  await assertFails(criarSaida(bal, 'bal', 'LAC9995', 'L1', { guardar: false }));
  const id = await novaSaida(bal, 'bal', 'HSH1234', ' l 07 ');
  const r = await ler(env, 'saidas', id);
  assert.equal(r.lacre_hash, (await hashLacre(r.lacre_sal, ' l 07 ')).slice(0, 3));
  const v = await novaSaida(bal, 'bal', 'VAZ1234', 'vazio');
  assert.equal((await ler(env, 'saidas', v)).lacre_vazio, true);
});

test('portaria não lê o lacre; balança e admin leem; ninguém o altera', async () => {
  const id = await novaSaida(como('bal'), 'bal', 'LAC1234', ' l 55 ');
  await assertSucceeds(getDoc(doc(como('port'), 'saidas', id)));
  await assertFails(getDoc(doc(como('port'), 'saidas_lacre', id)));
  await assertFails(getDocs(collection(como('port'), 'saidas_lacre')));
  assert.equal((await assertSucceeds(getDoc(doc(como('bal'), 'saidas_lacre', id)))).data().lacre, 'l 55');
  await assertSucceeds(getDoc(doc(como('adm'), 'saidas_lacre', id)));
  await assertFails(updateDoc(doc(como('bal'), 'saidas_lacre', id), { lacre: 'x' }));
  await assertFails(updateDoc(doc(como('port'), 'saidas_lacre', id), { lacre: 'x' }));
  await assertFails(setDoc(doc(como('port'), 'saidas_lacre', id), { lacre: 'x' }));
  await assertFails(deleteDoc(doc(como('bal'), 'saidas_lacre', id)));
});

test('saída: confere lacre e papel; espaços, caixa e zeros à esquerda não contam', async () => {
  const bal = como('bal');
  const port = como('port');
  const id = await novaSaida(bal, 'bal', 'REG1234', '00 Ab 12');
  await assertFails(liberar(bal, 'bal', id, 'REG1234', 'AB12'));
  await assertFails(liberar(port, 'port', id, 'REG1234', 'AB13'));
  await assertFails(liberar(port, 'port', id, 'REG1234', ''));
  await assertFails(liberar(port, 'port', id, 'REG1234', 'AB12', { conferir: null }));
  await assertSucceeds(liberar(port, 'port', id, 'REG1234', '  a b1 2 '));
  // reenvio e outro porteiro: o servidor recusa; o app lê antes e trata o próprio reenvio como sucesso
  await assertFails(liberar(port, 'port', id, 'REG1234', 'AB12'));
  await assertFails(liberar(como('port2'), 'port2', id, 'REG1234', 'AB12'));
});

test('ataques à saída: lacre de outra saída, conferido solto, voltar status, falsificar autor/nome/hora', async () => {
  const bal = como('bal');
  const port = como('port');
  const a = await novaSaida(bal, 'bal', 'ATA1111', 'SEGREDO-A');
  const b = await novaSaida(bal, 'bal', 'ATA2222', 'SEGREDO-B');
  await assertFails(liberar(port, 'port', a, 'ATA1111', 'SEGREDO-B', { conferir: b }));
  await assertFails(liberar(port, 'port', a, 'ATA1111', 'SEGREDO-B'));
  await assertFails(updateDoc(doc(port, 'saidas_lacre', a),
    { conferido: 'SEGREDO-A', conferido_em: serverTimestamp(), conferido_por: 'port' }));
  for (const extra of [{ saida_por: 'port2' }, { saida_por_nome: 'Outro' }, { placa: 'XXX1111' }, { criado_por_nome: 'x' }]) {
    await assertFails(liberar(port, 'port', a, 'ATA1111', 'SEGREDO-A', { extra }));
  }
  await assertFails(liberar(port, 'port', a, 'ATA1111', 'SEGREDO-A', { quando: horas(2) }));
  await assertFails(liberar(port, 'port', a, 'ATA1111', 'SEGREDO-A', { quando: horas(-24 * 8) }));
  await assertSucceeds(liberar(port, 'port', a, 'ATA1111', 'segredo-a'));
  for (const uid of ['port', 'bal', 'adm']) {
    await assertFails(updateDoc(doc(como(uid), 'saidas', a), { status: 'pendente', saida_em: null, saida_por: null }));
  }
  await assertFails(cancelar(bal, 'bal', a, 'ATA1111', 'voltou'));
});

test('cancelamento: motivo obrigatório, só balança/admin', async () => {
  const bal = como('bal');
  const id = await novaSaida(bal, 'bal', 'CAN1234');
  await assertFails(cancelar(como('port'), 'port', id, 'CAN1234', 'veículo voltou'));
  await assertFails(cancelar(bal, 'bal', id, 'CAN1234', null));
  await assertFails(cancelar(bal, 'bal', id, 'CAN1234', 'ab'));
  await assertFails(cancelar(bal, 'bal', id, 'CAN1234', '  ab '));
  await assertFails(cancelar(bal, 'bal', id, 'CAN1234', 'a'.repeat(201)));
  await assertSucceeds(cancelar(bal, 'bal', id, 'CAN1234', 'lacre trocado'));
  await assertFails(cancelar(bal, 'bal', id, 'CAN1234', 'de novo'));
  await novaSaida(bal, 'bal', 'CAN1234'); // a placa ficou livre
});

test('apagar histórico: só com a permissão; auditoria só admin lê e ninguém altera', async () => {
  const bal = como('bal');
  const adm = como('adm');
  const ids = [];
  for (let i = 0; i < 25; i++) {
    const placa = `APG${1000 + i}`;
    const id = await novaSaida(bal, 'bal', placa);
    await assertSucceeds(cancelar(bal, 'bal', id, placa, 'teste'));
    ids.push(id);
  }
  const pendente = await novaSaida(bal, 'bal', 'PEN1234');
  await assertFails(deleteDoc(doc(adm, 'saidas', ids[0])));
  await assertFails(updateDoc(doc(adm, 'perfis', 'adm'), { pode_apagar_historico: true }));

  const apaga = como('apaga');
  const b = writeBatch(apaga);
  for (const id of ids) {
    b.delete(doc(apaga, 'saidas', id));
    b.delete(doc(apaga, 'saidas_lacre', id));
  }
  b.set(doc(apaga, 'auditoria', 'a1'), auditoria('apaga', 'apagar_historico', ids.length, { incluiu_pendentes: false }));
  await assertSucceeds(b.commit());

  await assertFails(deleteDoc(doc(apaga, 'saidas', pendente))); // sem soltar a trava
  const c = writeBatch(apaga);
  c.delete(doc(apaga, 'saidas', pendente));
  c.delete(doc(apaga, 'saidas_lacre', pendente));
  c.delete(doc(apaga, 'placas_pendentes', 'PEN1234'));
  await assertSucceeds(c.commit());

  // lote cheio de pendentes: 9 (19 dos 20 acessos)
  const nove = [];
  for (let i = 0; i < 9; i++) nove.push([await novaSaida(bal, 'bal', `NOV${1000 + i}`), `NOV${1000 + i}`]);
  const d = writeBatch(apaga);
  for (const [id, placa] of nove) {
    d.delete(doc(apaga, 'saidas', id));
    d.delete(doc(apaga, 'saidas_lacre', id));
    d.delete(doc(apaga, 'placas_pendentes', placa));
  }
  d.set(doc(apaga, 'auditoria', 'a9'), auditoria('apaga', 'apagar_historico', 9, { incluiu_pendentes: true }));
  await assertSucceeds(d.commit());

  // ids chegada_* são reservados
  for (const nome of ['chegada_editar_1_1', 'chegada_apagar_1']) {
    await assertFails(setDoc(doc(apaga, 'auditoria', nome), auditoria('apaga', 'apagar_historico', 1, {})));
    await assertFails(setDoc(doc(como('port'), 'auditoria', nome), auditoria('port', 'erro_finalizar_chegada', 0, {})));
  }

  await assertSucceeds(getDoc(doc(adm, 'auditoria', 'a1')));
  await assertFails(getDoc(doc(bal, 'auditoria', 'a1')));
  await assertFails(updateDoc(doc(adm, 'auditoria', 'a1'), { quantos: 0 }));
  await assertFails(deleteDoc(doc(adm, 'auditoria', 'a1')));
  await assertFails(setDoc(doc(adm, 'auditoria', 'a2'), auditoria('adm', 'x', 1, {})));
  await assertFails(setDoc(doc(como('apaga'), 'auditoria', 'a3'), { ...auditoria('apaga', 'apagar_historico', 1, {}), quem_nome: 'Outro' }));
});

test('sem login, sem perfil ou sem acesso: não lê nem grava nada, nem cria o próprio perfil', async () => {
  const id = await novaSaida(como('bal'), 'bal', 'ANO1234', 'L1');
  for (const uid of ['ninguem', 'estranho', 'semAcesso']) {
    const db = como(uid);
    for (const caminho of [['saidas', id], ['saidas_lacre', id], ['placas_pendentes', 'ANO1234'], ['auditoria', 'a1'],
      ['chegadas', '1'], ['chegadas_privado', '1'], ['chegada_aberta', 'ANO1234'], ['chegada_ativas', 'carregamento']]) {
      await assertFails(getDoc(doc(db, ...caminho)));
    }
    await assertFails(getDocs(collection(db, 'saidas')));
    await assertFails(getDocs(collection(db, 'perfis')));
    await assertFails(criarSaida(db, uid, 'ANO9999', 'L1'));
    await assertFails(setDoc(doc(db, 'contadores', 'chegada'), { ultimo: 1 }));
    await assertFails(setDoc(doc(db, 'perfis', uid), perfil('Eu', 'admin')));
  }
  await assertFails(getDoc(doc(como('estranho'), 'perfis', 'bal')));
});

test('perfis: ninguém muda o próprio papel nem pode_apagar_historico; admin gerencia os demais', async () => {
  const adm = como('adm');
  const bal = como('bal');
  await assertSucceeds(getDoc(doc(bal, 'perfis', 'bal')));
  await assertFails(updateDoc(doc(bal, 'perfis', 'bal'), { papel: 'admin' }));
  await assertFails(updateDoc(doc(bal, 'perfis', 'bal'), { pode_apagar_historico: true }));
  await assertFails(updateDoc(doc(bal, 'perfis', 'bal'), { nome: 'Outra' }));
  await assertFails(updateDoc(doc(adm, 'perfis', 'adm'), { papel: null }));
  await assertFails(updateDoc(doc(adm, 'perfis', 'adm'), { papel: 'balança' }));
  await assertFails(updateDoc(doc(adm, 'perfis', 'bal'), { pode_apagar_historico: true }));
  await assertFails(setDoc(doc(adm, 'perfis', 'novo'), perfil('N', 'portaria', true)));
  await assertFails(deleteDoc(doc(adm, 'perfis', 'bal')));
  await assertSucceeds(setDoc(doc(adm, 'perfis', 'novo'), { ...perfil('Novo', 'portaria'), trocar_senha: true }));
  await assertSucceeds(updateDoc(doc(como('novo'), 'perfis', 'novo'), { trocar_senha: false }));
  await assertFails(updateDoc(doc(como('novo'), 'perfis', 'novo'), { trocar_senha: true }));
  await assertSucceeds(updateDoc(doc(adm, 'perfis', 'novo'), { papel: null }));
  await assertFails(getDocs(collection(como('novo'), 'saidas')));
  await semRegras(env, (db) => setDoc(doc(db, 'perfis', 'novo'), perfil('Novo', 'portaria', true)));
  await assertFails(updateDoc(doc(adm, 'perfis', 'novo'), { papel: null }));
  await assertSucceeds(updateDoc(doc(adm, 'perfis', 'novo'), { papel: null, pode_apagar_historico: false }));
});
