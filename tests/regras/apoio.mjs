// Ambiente e operações como o app deve gravar (docs/modelo-firestore.md). Roda só no emulador.
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, deleteField, Timestamp,
  collection, getDocs,
} from 'firebase/firestore';
import { normalizarLacre, normalizarPlaca } from '../../src/util.js';

export {
  assertFails, assertSucceeds, doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp,
  deleteField, Timestamp, collection, getDocs, randomUUID,
};

export const PESSOAS = {
  bal: ['Ana', 'balança'], port: ['Beto', 'portaria'], port2: ['Caio', 'portaria'], adm: ['Dono', 'admin'],
  com: ['Eva', 'comercial'], log: ['Fabi', 'logística'], semAcesso: ['Gil', null],
  apaga: ['Hugo', 'balança', true],
};
export const perfil = (nome, papel, apaga = false) => ({ nome, papel, pode_apagar_historico: apaga });
export const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
export const horas = (h) => Timestamp.fromMillis(Date.now() + h * 3600e3);

export async function ambiente() {
  const env = await initializeTestEnvironment({
    projectId: 'demo-csmi',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
  });
  await env.clearFirestore();
  await semRegras(env, async (db) => {
    for (const [uid, dados] of Object.entries(PESSOAS)) await setDoc(doc(db, 'perfis', uid), perfil(...dados));
  });
  const dbs = {};
  /** Firestore visto pelo login; "ninguem" = sem login. */
  const como = (uid) => (dbs[uid] ||= (uid === 'ninguem' ? env.unauthenticatedContext() : env.authenticatedContext(uid)).firestore());
  return { env, como };
}

export async function semRegras(env, fn) {
  let r;
  await env.withSecurityRulesDisabled(async (ctx) => { r = await fn(ctx.firestore()); });
  return r;
}
export const ler = (env, ...caminho) => semRegras(env, async (db) => (await getDoc(doc(db, ...caminho))).data());

// ------------------------------------------------------------------ saídas
export function docSaida(uid, id, placa, lacre, extra = {}) {
  const sal = randomUUID();
  return {
    placa, observacao: null, status: 'pendente',
    lacre_vazio: normalizarLacre(lacre) === 'VAZIO', lacre_sal: sal, lacre_hash: sha(sal + normalizarLacre(lacre)).slice(0, 3),
    id_cliente: id, criado_em: serverTimestamp(), criado_por: uid, criado_por_nome: PESSOAS[uid]?.[0] ?? 'X',
    saida_em: null, saida_por: null, saida_por_nome: null,
    cancelado_em: null, cancelado_por: null, cancelado_por_nome: null, motivo_cancelamento: null,
    ...extra,
  };
}

export function criarSaida(db, uid, placa, lacre = 'L 77', { id = randomUUID(), extra = {}, trava = true, guardar = true } = {}) {
  const b = writeBatch(db);
  b.set(doc(db, 'saidas', id), docSaida(uid, id, placa, lacre, extra));
  if (guardar) b.set(doc(db, 'saidas_lacre', id), { lacre: lacre.trim() });
  if (trava) b.set(doc(db, 'placas_pendentes', placa), { saida: id });
  const p = b.commit();
  p.id = id;
  return p;
}
export async function novaSaida(db, uid, placa, lacre, opcoes) {
  const p = criarSaida(db, uid, placa, lacre, opcoes);
  await assertSucceeds(p);
  return p.id;
}

/** Lote da portaria. `chegada` = id numérico a finalizar. */
export function liberar(db, uid, id, placa, lacre, { quando = serverTimestamp(), extra = {}, conferir = id, chegada = null } = {}) {
  const b = writeBatch(db);
  b.update(doc(db, 'saidas', id), {
    status: 'liberado', saida_em: quando, saida_por: uid, saida_por_nome: PESSOAS[uid][0], ...extra,
  });
  if (conferir) {
    b.update(doc(db, 'saidas_lacre', conferir), { conferido: lacre, conferido_em: serverTimestamp(), conferido_por: uid });
  }
  b.delete(doc(db, 'placas_pendentes', placa));
  if (chegada !== null) {
    b.update(doc(db, 'chegadas', String(chegada)), { 'ficha.status': 'Finalizado', 'ficha.saida': quando, saida_id: id });
    b.delete(doc(db, 'chegada_aberta', placa));
  }
  return b.commit();
}

export function cancelar(db, uid, id, placa, motivo, { quando = serverTimestamp() } = {}) {
  const b = writeBatch(db);
  b.update(doc(db, 'saidas', id), {
    status: 'cancelado', cancelado_em: quando, cancelado_por: uid, cancelado_por_nome: PESSOAS[uid][0], motivo_cancelamento: motivo,
  });
  b.delete(doc(db, 'placas_pendentes', placa));
  return b.commit();
}

export const auditoria = (uid, acao, quantos, detalhe) => ({
  quando: serverTimestamp(), quem: uid, quem_nome: PESSOAS[uid][0], acao, quantos, detalhe,
});

// ------------------------------------------------------------------ chegada
export const MOT = { motorista: 'João da Silva', telefone: '11999990000' };
export const ficha = (extra = {}) => ({
  viagem: 'SPE100', carreta: 'AAA1A11', chegada: '2026-12-01T08:00:00', status: 'Aguardando pátio', ...MOT, ...extra,
});
export function chaveId(fluxo, f) {
  const viagem = (f.viagem || '').trim().toUpperCase();
  const placa = normalizarPlaca(f.carreta) || normalizarPlaca(f.cavalo);
  return viagem ? `${fluxo}_v_${sha(viagem)}` : `${fluxo}_p_${sha(`${placa}:${f.chegada.slice(0, 10)}`)}`;
}
const horaDaFicha = (f) => Timestamp.fromDate(new Date(`${f.chegada}-03:00`));
const ultimo = async (env, nome) => (await ler(env, 'contadores', nome))?.ultimo ?? 0;

export async function registrar(env, db, uid, f = ficha(), {
  fluxo = 'carregamento', itens = [], origem = null, cpf = '12345678901', lacre = '', extra = {}, seq = null, privado = true,
} = {}) {
  seq ??= (await ultimo(env, 'chegada')) + 1;
  const id = String(seq);
  const chave_id = chaveId(fluxo, f);
  const b = writeBatch(db);
  b.set(doc(db, 'contadores', 'chegada'), { ultimo: seq });
  b.set(doc(db, 'chegadas', id), {
    seq, fluxo, ficha: f, chave_id, itens, origem, chegada_em: horaDaFicha(f), registrado_em: serverTimestamp(),
    registrado_por: uid, registrado_por_nome: PESSOAS[uid]?.[0] ?? 'X', revisao: 0, ...extra,
  });
  if (privado) b.set(doc(db, 'chegadas_privado', id), { cpf, lacre });
  b.set(doc(db, 'chegada_chaves', chave_id), { chegada: seq });
  if (f.status === 'Aguardando pátio') {
    for (const p of new Set([f.carreta, f.cavalo].map(normalizarPlaca).filter(Boolean))) {
      b.set(doc(db, 'chegada_aberta', p), { id: seq });
    }
  }
  await b.commit();
  return seq;
}

/** Edição: relê a ficha, grava a revisão seguinte, a auditoria e troca a trava se a chave mudou. */
export async function editar(env, db, uid, seq, mudancas, { cpf = null, auditar = true, privadoAntes = null } = {}) {
  const id = String(seq);
  const antes = await ler(env, 'chegadas', id);
  privadoAntes ??= await ler(env, 'chegadas_privado', id);
  const depois = { ...antes.ficha, ...mudancas };
  const chave_id = chaveId(antes.fluxo, depois);
  const revisao = antes.revisao + 1;
  const b = writeBatch(db);
  b.update(doc(db, 'chegadas', id), { ficha: depois, chave_id, revisao, chegada_em: horaDaFicha(depois) });
  if (cpf !== null) b.set(doc(db, 'chegadas_privado', id), { cpf, lacre: '' });
  if (chave_id !== antes.chave_id) {
    b.delete(doc(db, 'chegada_chaves', antes.chave_id));
    b.set(doc(db, 'chegada_chaves', chave_id), { chegada: seq });
  }
  if (auditar) {
    b.set(doc(db, 'auditoria', `chegada_editar_${id}_${revisao}`),
      auditoria(uid, 'chegada_editar', 1, { id: seq, revisao, antes: antes.ficha, depois, privado_antes: privadoAntes }));
  }
  return b.commit();
}

export async function apagarChegada(env, db, uid, seq, { auditar = true, privadoAntes = null } = {}) {
  const id = String(seq);
  const c = await ler(env, 'chegadas', id);
  privadoAntes ??= await ler(env, 'chegadas_privado', id);
  const b = writeBatch(db);
  b.delete(doc(db, 'chegadas', id));
  b.delete(doc(db, 'chegadas_privado', id));
  b.delete(doc(db, 'chegada_chaves', c.chave_id));
  if (auditar) {
    b.set(doc(db, 'auditoria', `chegada_apagar_${id}`), auditoria(uid, 'chegada_apagar', 1, { id: seq, fluxo: c.fluxo, ficha: c.ficha, privado_antes: privadoAntes }));
  }
  return b.commit();
}

export async function iniciarImportacao(env, db, uid, fluxo, arquivo = 'x.xlsx') {
  const seq = (await ultimo(env, 'importacao')) + 1;
  const b = writeBatch(db);
  b.set(doc(db, 'contadores', 'importacao'), { ultimo: seq });
  b.set(doc(db, 'chegada_importacoes', String(seq)), {
    seq, fluxo, arquivo, concluida: false, criado_em: serverTimestamp(), criado_por: uid,
  });
  await assertSucceeds(b.commit());
  return seq;
}
export const gravarParte = (db, imp, grupos, n = 0, sub = 'partes') =>
  setDoc(doc(db, 'chegada_importacoes', String(imp), sub, String(n)), { dados: JSON.stringify(grupos) });
export function concluirImportacao(db, imp, fluxo, linhas = 1) {
  const b = writeBatch(db);
  b.update(doc(db, 'chegada_importacoes', String(imp)), { concluida: true, linhas, ignoradas: 0 });
  b.set(doc(db, 'chegada_ativas', fluxo), { importacao: imp, arquivo: 'x.xlsx', linhas, ignoradas: 0, criado_em: serverTimestamp() });
  return b.commit();
}
