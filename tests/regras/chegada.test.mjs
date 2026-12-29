// Porta de tests/chegada.test.mjs (garantias do servidor) + ataques. Busca, filtros e ordem são do app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  ambiente, ler, novaSaida, liberar, ficha, MOT, registrar, editar, apagarChegada, iniciarImportacao,
  gravarParte, concluirImportacao, auditoria, horas, assertFails, assertSucceeds, doc, getDoc, setDoc, updateDoc,
  deleteDoc, writeBatch, serverTimestamp, deleteField, collection, getDocs,
} from './apoio.mjs';

let env;
let como;
before(async () => { ({ env, como } = await ambiente()); });
after(() => env.cleanup());

const reg = (f, opcoes, uid = 'bal') => registrar(env, como(uid), uid, f, opcoes);
const status = async (id) => (await ler(env, 'chegadas', String(id))).ficha.status;
async function saidaDe(placa) {
  return novaSaida(como('bal'), 'bal', placa, 'L1');
}
const sair = (id, placa, opcoes) => liberar(como('port'), 'port', id, placa, 'L1', opcoes);

test('registro: autor vem do login; campos, CPF e lacre nos lugares certos', async () => {
  const id = await reg(ficha({ viagem: 'SPE1', op: '9' }), { fluxo: 'recebimento', lacre: 'L1' });
  assert.equal((await ler(env, 'chegadas', String(id))).registrado_por_nome, 'Ana');
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { extra: { registrado_por_nome: 'x' } }));
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { extra: { registrado_por: 'adm' } }));
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { extra: { registrado_em: horas(-1) } }));
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { seq: id + 5 }));
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { seq: id }));
  await assertFails(reg(ficha({ viagem: 'SPE2' }), { privado: false }));
});

test('quem acessa: portaria nada; comercial/logística só leem, sem CPF/lacre', async () => {
  const id = String(await reg(ficha({ viagem: 'ACE1' }), { fluxo: 'recebimento', lacre: 'SEGREDO' }));
  const port = como('port');
  await assertFails(getDoc(doc(port, 'chegadas', id)));
  await assertFails(getDocs(collection(port, 'chegadas')));
  await assertFails(getDoc(doc(port, 'chegadas_privado', id)));
  await assertFails(reg(ficha({ viagem: 'ACE2' }), {}, 'port'));
  for (const uid of ['com', 'log']) {
    const db = como(uid);
    const lida = (await assertSucceeds(getDoc(doc(db, 'chegadas', id)))).data();
    assert.ok(!('cpf' in lida.ficha) && !('lacre' in lida.ficha));
    await assertSucceeds(getDocs(collection(db, 'chegadas')));
    await assertFails(getDoc(doc(db, 'chegadas_privado', id)));
    await assertFails(getDocs(collection(db, 'chegadas_privado')));
    await assertFails(getDocs(collection(db, 'saidas')));
    await assertFails(updateDoc(doc(db, 'chegadas', id), { 'ficha.status': 'Finalizado' }));
    await assertFails(reg(ficha({ viagem: 'ACE3' }), {}, uid));
  }
  await assertFails(reg(ficha({ viagem: 'ACE4', cpf: '12345678901' })));
  await assertFails(reg(ficha({ viagem: 'ACE5', lacre: 'L' })));
});

test('validação da ficha', async () => {
  const ruim = (extra, opcoes) => assertFails(reg(ficha({ viagem: 'VAL1', ...extra }), opcoes));
  await ruim({ hack: 'x' });
  await ruim({ motorista: 'a'.repeat(151) });
  await ruim({ destino: 5 });
  await ruim({ observacoes: 'a'.repeat(2001) });
  await ruim({ pesoAberto: 'Talvez' });
  await ruim({ tipoTruck: 'Y' });
  await ruim({ paletes03: '3,5' });
  await ruim({ status: 'Qualquer' });
  await ruim({ chegada: 'ontem' });
  await ruim({ carreta: '' });
  await ruim({ motorista: ' ' });
  await ruim({ telefone: '123' });
  await ruim({}, { cpf: '123' });
  await ruim({}, { fluxo: 'recebimento', lacre: ' ' });
  await assertSucceeds(reg(ficha({ viagem: 'VAL2', observacoes: 'a'.repeat(2000), pesoAberto: 'Não', tipoCarreta: 'X' })));
});

test('duplicidade: SPE por fluxo; sem SPE, placa + dia (carreta ou cavalo)', async () => {
  await assertSucceeds(reg(ficha({ viagem: 'SPE200' })));
  await assertFails(reg(ficha({ viagem: ' spe200 ' })));
  await assertSucceeds(reg(ficha({ viagem: 'SPE200' }), { fluxo: 'recebimento', lacre: 'L2' })); // outra base: o app confirma antes
  const sem = (extra) => ({ chegada: '2026-12-03T08:00:00', status: 'Aguardando pátio', ...MOT, ...extra });
  await assertSucceeds(reg(sem({ carreta: 'DUA1A11', cavalo: 'DUB2B22' })));
  await assertFails(reg(sem({ carreta: 'dua-1a11', chegada: '2026-12-03T17:00:00' })));
  await assertFails(reg(sem({ cavalo: 'DUA1A11' })));
  await assertFails(reg(sem({ carreta: 'NOV1A11', cavalo: 'DUA1A11' })));
  await assertSucceeds(reg(sem({ carreta: 'DUA1A11', chegada: '2026-12-04T08:00:00' })));
});

test('status e WMS', async () => {
  const id = String(await reg(ficha({ viagem: 'STA1', carreta: 'STA1A11' })));
  const bal = como('bal');
  const ref = doc(bal, 'chegadas', id);
  await assertFails(updateDoc(ref, { 'ficha.status': 'Outro' }));
  await assertFails(updateDoc(ref, { 'ficha.status': 'Finalizado', 'ficha.saida': serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, { 'ficha.status': 'Finalizado' }));
  await assertSucceeds(updateDoc(ref, { 'ficha.status': 'Aguardando pátio', 'ficha.saida': deleteField() }));
  const wms = (s, msg = '') => updateDoc(ref, { 'ficha.wms': { status: s, msg, em: serverTimestamp() } });
  await assertFails(wms('Outro'));
  await assertSucceeds(wms('Erro', 'Linha não encontrada'));
  await assertSucceeds(wms('Lançada'));
  await assertFails(wms('Erro', 'atrasado'));
  await assertFails(updateDoc(doc(como('port'), 'chegadas', id), { 'ficha.wms': { status: 'Lançada', msg: '', em: serverTimestamp() } }));
});

test('saída da portaria finaliza a chegada apontada, inclusive pelo cavalo', async () => {
  const id = await reg(ficha({ viagem: 'FIM1', carreta: 'FIM1A11', cavalo: 'FIM2B22' }));
  const s = await saidaDe('FIM2B22');
  await assertSucceeds(getDoc(doc(como('port'), 'chegada_aberta', 'FIM2B22')));
  await assertSucceeds(sair(s, 'FIM2B22', { chegada: id }));
  const f = (await ler(env, 'chegadas', String(id))).ficha;
  assert.equal(f.status, 'Finalizado');
  assert.equal(f.saida.toMillis(), (await ler(env, 'saidas', s)).saida_em.toMillis());
});

test('ataques à chegada pela portaria', async () => {
  const id = await reg(ficha({ viagem: 'ATQ1', carreta: 'ATQ1A11' }));
  const outra = await reg(ficha({ viagem: 'ATQ2', carreta: 'ATQ2B22' }));
  const port = como('port');
  const ref = doc(port, 'chegadas', String(id));
  await assertFails(updateDoc(ref, { 'ficha.status': 'Finalizado' }));
  await assertFails(deleteDoc(doc(port, 'chegada_aberta', 'ATQ1A11')));
  await assertFails(setDoc(doc(port, 'chegada_aberta', 'ATQ1A11'), { id: outra }));
  const s = await saidaDe('ATQ1A11');
  await assertFails(sair(s, 'ATQ1A11', { chegada: outra }));
  const lote = (mudancas) => {
    const b = writeBatch(port);
    b.update(doc(port, 'saidas', s), { status: 'liberado', saida_em: serverTimestamp(), saida_por: 'port', saida_por_nome: 'Beto' });
    b.update(doc(port, 'saidas_lacre', s), { conferido: 'L1', conferido_em: serverTimestamp(), conferido_por: 'port' });
    b.delete(doc(port, 'placas_pendentes', 'ATQ1A11'));
    b.update(ref, { 'ficha.status': 'Finalizado', 'ficha.saida': serverTimestamp(), saida_id: s, ...mudancas });
    b.delete(doc(port, 'chegada_aberta', 'ATQ1A11'));
    return b.commit();
  };
  await assertFails(lote({ 'ficha.motorista': 'Outro' }));
  await assertFails(lote({ 'ficha.saida': horas(-3) }));
  await assertFails(lote({ fluxo: 'recebimento' }));
  assert.equal(await status(id), 'Aguardando pátio');
  await assertSucceeds(lote({}));
  assert.equal(await status(outra), 'Aguardando pátio');
});

test('saída anterior à chegada não finaliza; o app repete sem a chegada e a portaria segue', async () => {
  const id = await reg(ficha({ viagem: 'FUT1', carreta: 'FUT1A11', chegada: '2099-01-01T00:00:00' }));
  const s = await saidaDe('FUT1A11');
  await assertFails(sair(s, 'FUT1A11', { chegada: id }));
  await assertSucceeds(sair(s, 'FUT1A11'));
  await assertSucceeds(setDoc(doc(como('port'), 'auditoria', 'erro1'),
    auditoria('port', 'erro_finalizar_chegada', 0, { saida: s, placa: 'FUT1A11', erro: 'x' })));
  assert.equal(await status(id), 'Aguardando pátio');
});

test('editar: valida, preserva status/saída/WMS, move a trava e exige auditoria', async () => {
  const id = await reg(ficha({ viagem: 'EDI1', carreta: 'EDI1A11' }));
  await reg(ficha({ viagem: 'EDI2', carreta: 'EDI2B22' }));
  const bal = como('bal');
  await assertFails(editar(env, como('port'), 'port', id, { op: '8' }));
  await assertFails(editar(env, bal, 'bal', id, { op: '8' }, { auditar: false }));
  await assertFails(editar(env, bal, 'bal', id, { op: '8' }, { privadoAntes: { cpf: '00000000000', lacre: '' } }));
  await assertFails(editar(env, bal, 'bal', id, { motorista: '' }));
  await assertFails(editar(env, bal, 'bal', id, { carreta: '' }));
  await assertFails(editar(env, bal, 'bal', id, { status: 'Finalizado' }));
  await assertFails(editar(env, bal, 'bal', id, { viagem: ' edi2 ' }));
  await assertFails(editar(env, bal, 'bal', id, {}, { cpf: '123' }));
  await assertFails(setDoc(doc(bal, 'chegadas_privado', String(id)), { cpf: '123', lacre: '' }));
  await assertSucceeds(editar(env, bal, 'bal', id, { viagem: 'EDI3', carreta: 'EDI3C33' }, { cpf: '10987654321' }));
  await assertFails(reg(ficha({ viagem: 'EDI3' })));
  await assertSucceeds(reg(ficha({ viagem: 'EDI1', carreta: 'OUT1A11' })));
});

test('apagar chegada: só com a permissão e com auditoria', async () => {
  const id = await reg(ficha({ viagem: 'DEL1', carreta: 'DEL1A11' }));
  await assertFails(apagarChegada(env, como('bal'), 'bal', id));
  await assertFails(apagarChegada(env, como('apaga'), 'apaga', id, { auditar: false }));
  await assertFails(apagarChegada(env, como('apaga'), 'apaga', id, { privadoAntes: { cpf: '00000000000', lacre: '' } }));
  await assertSucceeds(apagarChegada(env, como('apaga'), 'apaga', id));
  await assertSucceeds(getDoc(doc(como('adm'), 'auditoria', `chegada_apagar_${id}`)));
  await assertSucceeds(reg(ficha({ viagem: 'DEL1', carreta: 'DEL1A11' })));
});

test('importação: só vale concluída, só anda para frente, sem CPF/lacre nas partes', async () => {
  const bal = como('bal');
  const a = await iniciarImportacao(env, bal, 'bal', 'recebimento');
  const b = await iniciarImportacao(env, bal, 'bal', 'recebimento');
  const grupos = [{ keys: ['V:X1'], rows: [{ viagem: 'X1', item: 'A' }] }];
  await assertFails(concluirImportacao(bal, a, 'recebimento')); // sem partes
  await assertFails(gravarParte(como('adm'), a, grupos));
  await assertFails(gravarParte(bal, a, [{ keys: ['V:X1'], rows: [{ cpf: '1' }] }]));
  await assertFails(gravarParte(bal, a, [{ keys: ['V:X1'], rows: [{ lacre: '1' }] }]));
  for (const imp of [a, b]) await assertSucceeds(gravarParte(bal, imp, grupos));
  await assertSucceeds(gravarParte(bal, b, [{ cpf: '1' }], 0, 'privado'));
  await assertSucceeds(concluirImportacao(bal, b, 'recebimento'));
  await assertFails(concluirImportacao(bal, a, 'recebimento'));
  await assertFails(gravarParte(bal, b, grupos, 1)); // já concluída
  await assertFails(deleteDoc(doc(bal, 'chegada_importacoes', String(b), 'partes', '0')));
  await assertSucceeds(deleteDoc(doc(bal, 'chegada_importacoes', String(a), 'partes', '0')));
  await assertSucceeds(deleteDoc(doc(bal, 'chegada_importacoes', String(a))));

  await assertSucceeds(getDoc(doc(como('com'), 'chegada_ativas', 'recebimento')));
  await assertSucceeds(getDocs(collection(como('com'), 'chegada_importacoes', String(b), 'partes')));
  await assertFails(getDocs(collection(como('com'), 'chegada_importacoes', String(b), 'privado')));
  await assertFails(getDoc(doc(como('port'), 'chegada_ativas', 'recebimento')));

  // origem: precisa ser do relatório ativo do mesmo fluxo
  const origem = b * 100000;
  await assertFails(reg(ficha({ viagem: 'ORI1' }), { origem }));
  await assertSucceeds(reg(ficha({ viagem: 'ORI1' }), { fluxo: 'recebimento', lacre: 'L', origem, itens: [{ item: 'A' }] }));
});

test('Base Ravex: só balança/admin', async () => {
  const bal = como('bal');
  const id = await iniciarImportacao(env, bal, 'bal', 'ravex');
  await assertSucceeds(gravarParte(bal, id, [{ keys: ['V:R1'], rows: [{ motorista: 'João' }] }]));
  await assertSucceeds(concluirImportacao(bal, id, 'ravex'));
  await assertSucceeds(getDocs(collection(como('adm'), 'chegada_importacoes', String(id), 'partes')));
  for (const uid of ['com', 'log', 'port']) {
    await assertFails(getDoc(doc(como(uid), 'chegada_ativas', 'ravex')));
    await assertFails(getDocs(collection(como(uid), 'chegada_importacoes', String(id), 'partes')));
  }
});
