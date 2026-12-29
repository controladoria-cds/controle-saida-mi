// Camada de dados da Chegada de Veículo: Firestore (contrato em docs/modelo-firestore.md, regras de
// negócio de supabase/chegada.sql) ou demonstração em localStorage. Só online: não passa pela fila offline.
import {
  Timestamp, collection, deleteDoc, deleteField, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer,
  onSnapshot, query, runTransaction, serverTimestamp, where,
} from 'firebase/firestore';
import { normalizarPlaca, semConexao } from '../util.js';
import { FLUXOS, STATUS, agoraLocal, faltaNaFicha, normalizarFicha } from './campos.js';
import { linhaDoPatio, ordenarPorStatus, plateKey, resumoDoGrupo, textKey, viagemEmTransito } from './relatorio.js';

const PARTE = 500000; // teto da regra para o JSON de cada parte do relatório
const PAGINA = 500;
const JANELA = 90; // dias de chegadas mantidos em escuta (cota diária de leituras)
/** Chegada do Patiamento: os dados da ficha + uma linha por item. */
const chegadaDoPatio = ({ id, fluxo, ficha, itens }) => ({
  ...linhaDoPatio({ id, fluxo, ficha }),
  itens: (itens || []).filter((i) => i.dados).map((i) => linhaDoPatio({ id, fluxo, ficha, dados: i.dados })),
});
/** Linhas do Excel: viagens em trânsito e chegadas, uma linha por item (ou uma sem item). */
const linhasDoExcel = (transito, chegadas) => ordenarPorStatus([
  ...transito.flatMap((g) => g.itens), ...chegadas.flatMap((c) => (c.itens.length ? c.itens : [c])),
]);
/** Busca de PAGINA em PAGINA até vir uma página incompleta. */
export async function todasAsPaginas(pedir) {
  const tudo = [];
  for (;;) {
    const p = (await pedir(PAGINA, tudo.length)) || [];
    tudo.push(...p);
    if (p.length < PAGINA) return tudo;
  }
}

// ---------------------------------------------------------------- filtros em memória (Firestore e demonstração)
// db = { chegadas: [{ id, fluxo, ficha, itens: [{ origem, dados }] }], importacoes, grupos: [{ id, importacao, chaves, registros }] }
const ativa = (db, fluxo) => db.importacoes.filter((i) => i.fluxo === fluxo && i.concluida).at(-1);
const bateFicha = (c, b) => `${c.ficha.viagem || ''} ${c.ficha.carreta || ''} ${c.ficha.cavalo || ''}`.toUpperCase().includes(textKey(b));
const bateItens = (c, b) => c.itens.some((i) => Object.values(i.dados || {}).join(' ').toUpperCase().includes(textKey(b)));
const noPeriodo = (c, de, ate) => (!de || c.ficha.chegada.slice(0, 10) >= de) && (!ate || c.ficha.chegada.slice(0, 10) <= ate);
const chegadasDoPatio = (db, fluxo, b, de, ate) => db.chegadas
  .filter((c) => (!fluxo || c.fluxo === fluxo) && (bateFicha(c, b) || bateItens(c, b)) && noPeriodo(c, de, ate))
  .sort((x, y) => y.id - x.id).map(chegadaDoPatio);
// Viagem do relatório ativo sem chegada: por SPE; grupo só de placa, pela placa de uma chegada na data de
// embarque do grupo ou depois (sem data no relatório, vale o dia da importação).
const emTransito = (db, fluxo, b) => Object.keys(FLUXOS).filter((f) => !fluxo || f === fluxo).flatMap((f) => {
  const imp = ativa(db, f);
  if (!imp) return [];
  const importadoEm = imp.criado_em ? agoraLocal(new Date(imp.criado_em)).slice(0, 10) : '';
  return db.grupos.filter((g) => g.importacao === imp.id && !db.chegadas.some((c) => c.fluxo === f
    && (g.chaves.includes(`V:${textKey(c.ficha.viagem)}`) || (!g.chaves.some((k) => k.startsWith('V:'))
      && c.ficha.chegada.slice(0, 10) >= (g.registros[0]?.embarque || importadoEm)
      && [c.ficha.carreta, c.ficha.cavalo].some((p) => plateKey(p) && g.chaves.includes(`P:${plateKey(p)}`)))))
    && g.registros.some((r) => Object.values(r).join(' ').toUpperCase().includes(textKey(b))))
    .map((g) => ({ id: g.id, fluxo: f, registros: g.registros }));
}).sort((x, y) => y.id - x.id);
function listarDe(db, { fluxo = '', busca = '', de = '', ate = '', pagina = 0, porPagina = 25 } = {}) {
  const todas = db.chegadas.filter((c) => (!fluxo || c.fluxo === fluxo) && bateFicha(c, busca) && noPeriodo(c, de, ate))
    .sort((x, y) => y.id - x.id);
  return {
    linhas: todas.slice(pagina * porPagina, (pagina + 1) * porPagina).map((c) => ({
      id: c.id, fluxo: c.fluxo, viagem: c.ficha.viagem, carreta: c.ficha.carreta, cavalo: c.ficha.cavalo,
      status: c.ficha.status, chegada: c.ficha.chegada, saida: c.ficha.saida, destino: c.ficha.destino, wms: c.ficha.wms?.status,
    })),
    temMais: todas.length > (pagina + 1) * porPagina,
  };
}
function patioDe(db, { fluxo = '', busca = '', de = '', ate = '', limite = 200 } = {}) {
  const todas = chegadasDoPatio(db, fluxo, busca, de, ate);
  return { chegadas: todas.slice(0, limite), temMais: todas.length > limite };
}
function transitoDe(db, { fluxo = '', busca = '', limite = 200 } = {}) {
  const todas = emTransito(db, fluxo, busca).map(viagemEmTransito);
  return { viagens: todas.slice(0, limite), temMais: todas.length > limite };
}
/** Tudo para o Excel, sempre expandido. Com filtro de data não há "em trânsito" (ainda não chegou). */
function excelDe(db, { fluxo = '', busca = '', de = '', ate = '' } = {}) {
  const transito = de || ate ? [] : emTransito(db, fluxo, busca).map(viagemEmTransito);
  return linhasDoExcel(transito, chegadasDoPatio(db, fluxo, busca, de, ate));
}
function buscarDe(db, viagem, placas = []) {
  const chaves = [];
  if (textKey(viagem)) chaves.push(`V:${textKey(viagem)}`);
  for (const p of placas) if (plateKey(p)) chaves.push(`P:${plateKey(p)}`);
  if (!chaves.length) return [];
  return Object.keys(FLUXOS).flatMap((f) => {
    const imp = ativa(db, f);
    return imp ? db.grupos.filter((g) => g.importacao === imp.id && g.chaves.some((c) => chaves.includes(c)))
      .sort((x, y) => x.id - y.id).map((g) => resumoDoGrupo({ id: g.id, fluxo: f, registros: g.registros })) : [];
  }).slice(0, 20);
}
function ravexDe(db, busca) {
  const imp = ativa(db, 'ravex');
  return imp ? db.grupos.filter((g) => g.importacao === imp.id && g.registros.some((r) => textKey(Object.values(r).join(' ')).includes(textKey(busca))))
    .map((g) => g.registros).slice(0, 50) : [];
}

// ---------------------------------------------------------------- Firestore
const erroCom = (msg, codigo) => Object.assign(new Error(msg), { codigo });
const naoAchou = () => new Error('Chegada não encontrada.');
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
export const placasDe = (f) => [...new Set([f.carreta, f.cavalo].map((p) => normalizarPlaca(p || '')).filter(Boolean))];
const horaDaChegada = (f) => Timestamp.fromDate(new Date(`${f.chegada}-03:00`));
const chaveDaPlaca = async (fluxo, placa, f) => `${fluxo}_p_${await sha(`${placa}:${f.chegada.slice(0, 10)}`)}`;
export const chaveDaFicha = async (fluxo, f) => (textKey(f.viagem)
  ? `${fluxo}_v_${await sha(f.viagem.trim().toUpperCase())}`
  : chaveDaPlaca(fluxo, placasDe(f)[0], f));
/** Sem SPE, a mesma placa no mesmo dia é duplicada mesmo se uma ficha usou a carreta e a outra o cavalo. */
const chavesProprias = async (fluxo, f, chave) => [...new Set([chave,
  ...(textKey(f.viagem) ? [] : await Promise.all(placasDe(f).map((p) => chaveDaPlaca(fluxo, p, f))))])];
/** Grupos -> textos JSON de até PARTE caracteres, partes e privado em paralelo (mesmo id e índice de linha). */
export function dividir(importacao, grupos) {
  const publico = [];
  const privado = [];
  grupos.forEach((g, i) => {
    const id = importacao * 100000 + i;
    const rows = g.rows.map(({ cpf, lacre, ...r }) => r);
    const ocultos = g.rows.map(({ cpf, lacre }) => ({ ...(cpf && { cpf }), ...(lacre && { lacre }) }));
    publico.push(JSON.stringify({ id, keys: g.keys, rows }));
    if (ocultos.some((o) => Object.keys(o).length)) privado.push(JSON.stringify({ id, rows: ocultos }));
  });
  const juntar = (itens) => {
    const partes = [];
    let atual = [];
    let tamanho = 2;
    for (const item of itens) {
      // shortcut: um grupo sozinho não é dividido; se uma viagem passar de 500 mil caracteres, repartir por linhas.
      if (item.length + 2 > PARTE) throw new Error('O relatório tem uma viagem grande demais para importar.');
      if (atual.length && tamanho + item.length + 1 > PARTE) { partes.push(`[${atual.join(',')}]`); atual = []; tamanho = 2; }
      atual.push(item);
      tamanho += item.length + 1;
    }
    if (atual.length) partes.push(`[${atual.join(',')}]`);
    return partes;
  };
  return { partes: juntar(publico), privado: juntar(privado) };
}
/** Ficha gravada -> formato da tela (saída em hora de Brasília, wms.em em ISO). */
function fichaDaTela(ficha) {
  const f = { ...ficha };
  if (f.saida?.toDate) f.saida = agoraLocal(f.saida.toDate());
  if (f.wms) f.wms = { ...f.wms, em: f.wms.em?.toDate?.().toISOString() || '' };
  return f;
}
const chegadaLida = (d) => ({
  id: d.seq, fluxo: d.fluxo, ficha: fichaDaTela(d.ficha), itens: (d.itens || []).map((dados) => ({ origem: d.origem, dados })),
});

function traduzir(e) {
  if (e?.code === 'permission-denied') return new Error('Sem permissão para a Chegada de Veículo.');
  if (e?.code === 'unavailable') return semConexao();
  return e;
}

/** `injetado` ({ auth, db }) serve aos testes no emulador; sem ele usa src/firebase.js. */
export function criarChegadaFirebase(injetado) {
  const escutas = new Map(); // nome -> { pronto, snap, parar }
  const lidas = new Map(); // partes de uma importação não mudam depois de concluída
  let inst;
  const limpar = () => { for (const e of escutas.values()) e.parar?.(); escutas.clear(); lidas.clear(); antigas = null; };
  // Import sob demanda: firebase.js lê import.meta.env, que não existe nos testes em Node da demonstração.
  async function preparar() {
    if (inst) return;
    const novo = injetado || (await import('../firebase.js')).firebase();
    if (inst) return;
    inst = novo;
    let uid = inst.auth.currentUser?.uid;
    inst.auth.onAuthStateChanged?.((u) => { if (u?.uid !== uid) { uid = u?.uid; limpar(); } });
  }
  const fb = () => inst;
  const ref = (...c) => doc(fb().db, ...c);
  const eu = () => fb().auth.currentUser.uid;

  /** Último snapshot confirmado pelo servidor de um onSnapshot que fica aberto (não relê a cada tela). */
  function ouvir(nome, alvo) {
    let e = escutas.get(nome);
    if (!e) {
      e = {};
      escutas.set(nome, e);
      e.pronto = new Promise((ok, falha) => {
        const desistir = (erro) => { clearTimeout(prazo); e.parar?.(); if (escutas.get(nome) === e) escutas.delete(nome); falha(erro); };
        const prazo = setTimeout(() => desistir(semConexao()), 20000);
        e.parar = onSnapshot(alvo, { includeMetadataChanges: true }, (s) => {
          if (s.metadata.fromCache) return;
          clearTimeout(prazo);
          e.snap = s;
          ok();
        }, (erro) => { desistir(erro); });
      });
    }
    return e.pronto.then(() => e.snap);
  }
  /** Depois de gravar por transação: uma leitura no servidor põe as escutas abertas em dia antes de a tela reler. */
  const emDia = (r) => { antigas = null; return getDocFromServer(r).catch(() => {}); };
  /** A regra recusa um contador que outra pessoa acabou de avançar: relê e tenta de novo. */
  async function transacao(fn) {
    for (let n = 1; ; n++) {
      try { return await runTransaction(fb().db, fn); } catch (e) {
        if (e.code !== 'permission-denied' || n >= 3) throw e;
      }
    }
  }

  const corte = () => agoraLocal(new Date(Date.now() - JANELA * 864e5)).slice(0, 10);
  const inicioDe = (dia) => Timestamp.fromDate(new Date(`${dia}T00:00:00-03:00`));
  const lerLista = (s) => s.docs.map((d) => chegadaLida(d.data()));
  let janela = { corte: '', inicio: '' };
  let antigas = null; // última consulta avulsa: trocar de página ou buscar não relê tudo
  /** Escuta as chegadas desde `minimo` (no máximo JANELA dias atrás); só alarga, e volta ao normal no dia seguinte. */
  async function chegadas(minimo) {
    const hoje = corte();
    let inicio = minimo && minimo < hoje ? minimo : hoje;
    if (janela.corte === hoje && janela.inicio < inicio) inicio = janela.inicio;
    janela = { corte: hoje, inicio };
    const nome = `chegadas:${inicio}`;
    for (const [n, e] of escutas) if (n !== nome && n.startsWith('chegadas:') && e.snap) { e.parar(); escutas.delete(n); }
    return lerLista(await ouvir(nome, query(collection(fb().db, 'chegadas'), where('chegada_em', '>=', inicioDe(inicio)))));
  }
  /** Lista e Patiamento: a janela; filtro de data anterior a ela vira uma consulta avulsa (sem escuta). */
  async function doPeriodo({ de = '', ate = '' } = {}) {
    const hoje = corte();
    if (!(de ? de < hoje : ate && ate < hoje)) return chegadas();
    const chave = `${de}|${ate}`;
    if (antigas?.chave !== chave || Date.now() - antigas.em > 3e5) {
      const filtros = [
        de && where('chegada_em', '>=', inicioDe(de)),
        ate && where('chegada_em', '<=', Timestamp.fromDate(new Date(`${ate}T23:59:59.999-03:00`))),
      ].filter(Boolean);
      const lista = lerLista(await getDocsFromServer(query(collection(fb().db, 'chegadas'), ...filtros)));
      antigas = { chave, lista, em: Date.now() };
    }
    return antigas.lista;
  }
  async function ativas(fluxos) {
    const lista = await Promise.all(fluxos.map(async (fluxo) => {
      const s = await ouvir(`ativa:${fluxo}`, ref('chegada_ativas', fluxo));
      if (!s.exists()) return null;
      const d = s.data({ serverTimestamps: 'estimate' });
      return {
        id: d.importacao, fluxo, concluida: true, arquivo: d.arquivo, linhas: d.linhas, ignoradas: d.ignoradas,
        criado_em: d.criado_em?.toDate().toISOString(),
      };
    }));
    return lista.filter(Boolean);
  }
  function parte(id, sub) {
    const nome = `${id}/${sub}`;
    if (!lidas.has(nome)) {
      const p = getDocsFromServer(collection(fb().db, 'chegada_importacoes', String(id), sub))
        .then((s) => s.docs.flatMap((d) => JSON.parse(d.data().dados)));
      p.catch(() => lidas.delete(nome));
      lidas.set(nome, p);
    }
    return lidas.get(nome);
  }
  /** Grupos dos relatórios ativos. `privado` junta CPF/lacre (só balança/admin conseguem ler). */
  async function relatorios(fluxos, privado = false) {
    const importacoes = await ativas(fluxos);
    const grupos = await Promise.all(importacoes.map(async ({ id }) => {
      const [partes, ocultos] = await Promise.all([parte(id, 'partes'), privado ? parte(id, 'privado') : []]);
      const porId = new Map(ocultos.map((g) => [g.id, g.rows]));
      return partes.map((g) => ({
        id: g.id, importacao: id, chaves: g.keys, registros: g.rows.map((r, i) => ({ ...r, ...porId.get(g.id)?.[i] })),
      }));
    }));
    return { importacoes, grupos: grupos.flat(), chegadas: [] };
  }
  /** Em trânsito: a janela recua até o embarque mais antigo dos relatórios ativos, senão viagem já chegada reapareceria. */
  const patioDb = async () => {
    const rel = await relatorios(Object.keys(FLUXOS));
    const datas = [
      ...rel.importacoes.map((i) => i.criado_em && agoraLocal(new Date(i.criado_em)).slice(0, 10)),
      ...rel.grupos.map((g) => g.registros[0]?.embarque),
    ].filter((d) => /^\d{4}-\d\d-\d\d$/.test(d || '')).sort();
    return { ...rel, chegadas: await chegadas(datas[0]) };
  };

  /** Lê o índice chegada_aberta das placas e a chegada apontada (antes de qualquer gravação da transação). */
  const lerAbertas = (t, placas) => Promise.all(placas.map(async (placa) => {
    const r = ref('chegada_aberta', placa);
    const s = await t.get(r);
    const id = s.exists() ? s.data().id : null;
    const alvo = id === null ? null : (await t.get(ref('chegadas', String(id)))).data();
    return { placa, r, id, alvo };
  }));
  /** Aponta a placa para esta chegada, salvo se o índice já aponta para outra aguardando e mais recente. */
  const apontar = (t, a, id, chegadaEm) => {
    if (a.id === id || !a.alvo || a.alvo.ficha.status !== STATUS[0] || a.alvo.chegada_em.toMillis() <= chegadaEm.toMillis()) {
      t.set(a.r, { id });
    }
  };
  const lerChegada = async (t, id) => {
    const s = await t.get(ref('chegadas', String(id)));
    if (!s.exists()) throw naoAchou();
    return s.data();
  };
  /** A auditoria de editar e apagar leva o CPF/lacre como estavam (a regra compara com o documento). */
  const lerPrivado = async (t, id) => (await t.get(ref('chegadas_privado', String(id)))).data();
  const auditar = async (t, nomeId, acao, detalhe) => {
    const nome = (await t.get(ref('perfis', eu()))).data()?.nome;
    return () => t.set(ref('auditoria', nomeId), { quando: serverTimestamp(), quem: eu(), quem_nome: nome, acao, quantos: 1, detalhe });
  };

  async function iniciarImportacao(fluxo, arquivo) {
    return transacao(async (t) => {
      const contador = ref('contadores', 'importacao');
      const s = await t.get(contador);
      const seq = (s.exists() ? s.data().ultimo : 0) + 1;
      t.set(contador, { ultimo: seq });
      t.set(ref('chegada_importacoes', String(seq)), {
        seq, fluxo, arquivo: String(arquivo || '').trim().slice(0, 200) || 'relatório', concluida: false,
        criado_em: serverTimestamp(), criado_por: eu(),
      });
      return seq;
    });
  }
  /** Só as 2 últimas importações concluídas de cada fluxo ficam; envio abandonado há mais de 1 dia também sai. */
  async function limparImportacoes(fluxo) {
    const todas = (await getDocs(collection(fb().db, 'chegada_importacoes'))).docs.map((d) => d.data()).filter((i) => i.fluxo === fluxo);
    const guardar = new Set(todas.filter((i) => i.concluida).map((i) => i.seq).sort((a, b) => b - a).slice(0, 2));
    const ontem = Date.now() - 864e5;
    for (const i of todas) {
      if (guardar.has(i.seq) || (!i.concluida && !(i.criado_em?.toMillis() < ontem))) continue;
      for (const sub of ['partes', 'privado']) {
        for (const d of (await getDocs(collection(fb().db, 'chegada_importacoes', String(i.seq), sub))).docs) await deleteDoc(d.ref);
      }
      await deleteDoc(ref('chegada_importacoes', String(i.seq)));
    }
  }
  const api = {
    async importacoes() { return ativas([...Object.keys(FLUXOS), 'ravex']); },
    async importar(fluxo, arquivo, { grupos, linhas, ignoradas }, aoProgresso = () => {}) {
      if (!grupos.length) throw new Error('O relatório não tem linhas utilizáveis.');
      dividir(99999, grupos); // falha antes de gastar um número de importação
      const id = await iniciarImportacao(fluxo, arquivo);
      const { partes, privado } = dividir(id, grupos);
      const envios = [...partes.map((dados, n) => ['partes', n, dados]), ...privado.map((dados, n) => ['privado', n, dados])];
      // Por transação: sem rede falha na hora, em vez de ficar na fila do cache.
      for (const [i, [sub, n, dados]] of envios.entries()) {
        await transacao(async (t) => { t.set(ref('chegada_importacoes', String(id), sub, String(n)), { dados }); });
        aoProgresso(Math.round(((i + 1) / envios.length) * grupos.length), grupos.length);
      }
      const ativaRef = ref('chegada_ativas', fluxo);
      await transacao(async (t) => {
        const s = await t.get(ativaRef);
        if (s.exists() && s.data().importacao > id) {
          throw new Error('Já existe uma importação mais nova deste relatório. Importe o arquivo de novo.');
        }
        const imp = ref('chegada_importacoes', String(id));
        const dados = (await t.get(imp)).data();
        const n = { linhas: Math.max(Math.trunc(linhas) || 0, 0), ignoradas: Math.max(Math.trunc(ignoradas) || 0, 0) };
        t.update(imp, { concluida: true, ...n });
        t.set(ativaRef, { importacao: id, arquivo: dados.arquivo, ...n, criado_em: serverTimestamp() });
      });
      await emDia(ativaRef);
      await limparImportacoes(fluxo).catch((e) => console.warn('Limpeza das importações antigas:', e));
    },
    async ravex(busca) {
      if (textKey(busca).length < 3) return [];
      return ravexDe(await relatorios(['ravex']), busca);
    },
    async buscar(viagem, placas = []) {
      if (!textKey(viagem) && !placas.some((p) => plateKey(p))) return [];
      return buscarDe(await relatorios(Object.keys(FLUXOS), true), viagem, placas);
    },
    async registrar({ fluxo, ficha, itens = [], origem = null, confirmarOutraBase = false }) {
      if (!FLUXOS[fluxo]) throw new Error('Selecione um fluxo e informe os dados da ficha.');
      const revise = 'Revise os itens da carga e a origem do relatório.';
      if (!Array.isArray(itens) || itens.length > 3000) throw new Error(revise);
      const n = normalizarFicha(ficha, fluxo);
      if (n.erro) throw new Error(n.erro);
      const { cpf, lacre, ...publica } = n.ficha;
      const chave = await chaveDaFicha(fluxo, publica);
      const proprias = await chavesProprias(fluxo, publica, chave);
      const outro = Object.keys(FLUXOS).find((f) => f !== fluxo);
      const sujeito = publica.viagem ? 'Esta SPE/Viagem' : 'Esta placa, na mesma data,';
      const chegadaEm = horaDaChegada(publica);
      const id = await transacao(async (t) => {
        const contador = ref('contadores', 'chegada');
        const c = await t.get(contador);
        const seq = (c.exists() ? c.data().ultimo : 0) + 1;
        for (const k of proprias) {
          if ((await t.get(ref('chegada_chaves', k))).exists()) {
            throw erroCom(`${sujeito} já está na Base de ${FLUXOS[fluxo]}.`, 'duplicada');
          }
        }
        if (!confirmarOutraBase && (await t.get(ref('chegada_chaves', chave.replace(fluxo, outro)))).exists()) {
          throw erroCom(`${sujeito} já está na Base de ${FLUXOS[outro]}. Deseja registrá-la também neste fluxo?`, 'outra-base');
        }
        if (origem !== null && (await t.get(ref('chegada_ativas', fluxo))).data()?.importacao !== Math.floor(origem / 100000)) {
          throw new Error(revise);
        }
        const nome = (await t.get(ref('perfis', eu()))).data()?.nome;
        const abertas = publica.status === STATUS[0] ? await lerAbertas(t, placasDe(publica)) : [];
        t.set(contador, { ultimo: seq });
        t.set(ref('chegadas', String(seq)), {
          seq, fluxo, ficha: publica, chave_id: chave, itens, origem, chegada_em: chegadaEm,
          registrado_em: serverTimestamp(), registrado_por: eu(), registrado_por_nome: nome, revisao: 0,
        });
        t.set(ref('chegadas_privado', String(seq)), { cpf, lacre });
        t.set(ref('chegada_chaves', chave), { chegada: seq });
        for (const a of abertas) apontar(t, a, seq, chegadaEm);
        return seq;
      });
      await emDia(ref('chegadas', String(id)));
      return id;
    },
    async editar(id, mudancas) {
      if (!mudancas || typeof mudancas !== 'object') throw new Error('Informe os dados da ficha.');
      const r = ref('chegadas', String(id));
      await transacao(async (t) => {
        const antes = await lerChegada(t, id);
        const oculto = await lerPrivado(t, id);
        const junto = { ...antes.ficha, ...oculto, ...mudancas };
        if (!String(junto.chegada || '').trim()) junto.chegada = antes.ficha.chegada; // vazia viraria "agora"
        const n = normalizarFicha(junto, antes.fluxo);
        if (n.erro) throw new Error(n.erro);
        const { cpf, lacre, status, ...campos } = n.ficha;
        const depois = { ...antes.ficha, ...campos }; // status, saída e WMS ficam como estavam
        const chave = await chaveDaFicha(antes.fluxo, depois);
        for (const k of await chavesProprias(antes.fluxo, depois, chave)) {
          const s = await t.get(ref('chegada_chaves', k));
          if (s.exists() && s.data().chegada !== antes.seq) {
            throw erroCom(`Já existe outra chegada com esta SPE/placa na Base de ${FLUXOS[antes.fluxo]}.`, 'duplicada');
          }
        }
        const chegadaEm = horaDaChegada(depois);
        const novas = depois.status === STATUS[0] ? placasDe(depois) : [];
        const mudouPlaca = String(placasDe(antes.ficha)) !== String(placasDe(depois));
        const mexer = mudouPlaca || antes.ficha.chegada !== depois.chegada;
        const abertas = mexer ? await lerAbertas(t, [...new Set([...placasDe(antes.ficha), ...novas])]) : [];
        const revisao = antes.revisao + 1;
        const gravarAuditoria = await auditar(t, `chegada_editar_${id}_${revisao}`, 'chegada_editar',
          { id: antes.seq, revisao, antes: antes.ficha, depois, privado_antes: oculto });
        t.update(r, { ficha: depois, chave_id: chave, revisao, chegada_em: chegadaEm });
        if (cpf !== oculto.cpf || lacre !== oculto.lacre) t.set(ref('chegadas_privado', String(id)), { cpf, lacre });
        if (chave !== antes.chave_id) {
          t.delete(ref('chegada_chaves', antes.chave_id));
          t.set(ref('chegada_chaves', chave), { chegada: antes.seq });
        }
        gravarAuditoria();
        for (const a of abertas) {
          if (novas.includes(a.placa)) apontar(t, a, antes.seq, chegadaEm);
          else if (a.id === antes.seq) t.delete(a.r);
        }
      });
      await emDia(r);
    },
    async mudarStatus(id, de, para) {
      if (!STATUS.includes(para)) throw new Error('Status inválido.');
      const r = ref('chegadas', String(id));
      await transacao(async (t) => {
        const c = await lerChegada(t, id);
        if ((c.ficha.status || '') !== (de || '')) throw erroCom('O status foi alterado por outra pessoa. Atualize a ficha.', 'conflito');
        const abertas = await lerAbertas(t, placasDe(c.ficha));
        const voltou = para === STATUS[0];
        t.update(r, { 'ficha.status': para, ...(voltou && { 'ficha.saida': deleteField() }) });
        for (const a of abertas) {
          if (voltou) apontar(t, a, c.seq, c.chegada_em);
          else if (a.id === c.seq) t.delete(a.r);
        }
      });
      await emDia(r);
      return para;
    },
    async wms(id, status, msg = '') {
      if (!['Lançada', 'Erro'].includes(status)) throw new Error('Status do WMS inválido.');
      const r = ref('chegadas', String(id));
      await transacao(async (t) => {
        const c = await lerChegada(t, id);
        if (status === 'Erro' && c.ficha.wms?.status === 'Lançada') return; // um Erro atrasado não apaga um sucesso
        t.update(r, { 'ficha.wms': { status, msg: String(msg || '').slice(0, 300), em: serverTimestamp() } });
      });
      await emDia(r);
    },
    async apagar(id) {
      const r = ref('chegadas', String(id));
      await transacao(async (t) => {
        if ((await t.get(ref('perfis', eu()))).data()?.pode_apagar_historico !== true) {
          throw new Error('Seu usuário não tem permissão para apagar chegadas.');
        }
        const c = await lerChegada(t, id);
        const oculto = await lerPrivado(t, id);
        const abertas = await lerAbertas(t, placasDe(c.ficha));
        const gravarAuditoria = await auditar(t, `chegada_apagar_${id}`, 'chegada_apagar',
          { id: c.seq, fluxo: c.fluxo, ficha: c.ficha, privado_antes: oculto });
        t.delete(r);
        t.delete(ref('chegadas_privado', String(id)));
        t.delete(ref('chegada_chaves', c.chave_id));
        for (const a of abertas) if (a.id === c.seq) t.delete(a.r);
        gravarAuditoria();
      });
      await emDia(r);
    },
    async obter(id) {
      const [c, p] = await Promise.all([getDoc(ref('chegadas', String(id))), getDoc(ref('chegadas_privado', String(id)))]);
      if (!c.exists()) throw naoAchou();
      const d = chegadaLida(c.data());
      return { id: d.id, fluxo: d.fluxo, ficha: { ...d.ficha, ...p.data() }, itens: d.itens.map((i) => i.dados) };
    },
    async listar(filtro) { return listarDe({ chegadas: await doPeriodo(filtro) }, filtro); },
    async patio(filtro) { return patioDe({ chegadas: await doPeriodo(filtro) }, filtro); },
    async transito(filtro) { return transitoDe(await patioDb(), filtro); },
    async patioCompleto(filtro) {
      // Com data não há "em trânsito": basta o período.
      return excelDe(filtro?.de || filtro?.ate ? { chegadas: await doPeriodo(filtro) } : await patioDb(), filtro);
    },
  };
  return Object.fromEntries(Object.entries(api).map(([nome, fn]) => [nome, async (...a) => {
    try { await preparar(); return await fn(...a); } catch (e) { throw traduzir(e); }
  }]));
}

// ---------------------------------------------------------------- demonstração
const CHAVE = 'csmi-chegada-demo-v1';
const migrar = (db) => { for (const c of db?.chegadas || []) if (c.ficha.status === 'No Pátio') c.ficha.status = STATUS[0]; return db; };
/** Demo da portaria: a saída liberada finaliza a chegada "Aguardando pátio" mais recente dessa placa (igual ao gatilho do banco). */
export function finalizarChegadaDemo(placa, saidaEm) {
  try {
    const db = migrar(JSON.parse(localStorage.getItem(CHAVE)));
    const saida = agoraLocal(new Date(saidaEm || Date.now()));
    const c = db?.chegadas.filter((x) => x.ficha.status === STATUS[0] && x.ficha.chegada <= saida && [x.ficha.carreta, x.ficha.cavalo].some((p) => plateKey(p) === placa))
      .sort((a, b) => b.ficha.chegada.localeCompare(a.ficha.chegada) || b.id - a.id)[0];
    if (!c) return;
    Object.assign(c.ficha, { status: 'Finalizado', saida });
    localStorage.setItem(CHAVE, JSON.stringify(db));
  } catch { /* demo: nunca trava a portaria */ }
}
export function criarChegadaDemo(papel) {
  const ler = () => {
    try { return migrar(JSON.parse(localStorage.getItem(CHAVE))) || { seq: 0, chegadas: [], importacoes: [], grupos: [] }; } catch {
      return { seq: 0, chegadas: [], importacoes: [], grupos: [] };
    }
  };
  const gravar = (db) => localStorage.setItem(CHAVE, JSON.stringify(db));
  const exigir = (...tambem) => {
    if (!['balança', 'admin', ...tambem].includes(papel())) throw new Error('Sem permissão para a Chegada de Veículo.');
    return ler();
  };
  const chaveDePlaca = (p, f) => `\u0001placa:${p}:${f.chegada.slice(0, 10)}`;
  const chaveDe = (f) => {
    const placa = plateKey(f.carreta) || plateKey(f.cavalo);
    return f.viagem ? textKey(f.viagem) : `\u0001placa:${placa}:${f.chegada.slice(0, 10)}`;
  };
  return {
    async importacoes() {
      const db = exigir();
      return [...Object.keys(FLUXOS), 'ravex'].map((f) => ativa(db, f)).filter(Boolean);
    },
    async importar(fluxo, arquivo, { grupos, linhas, ignoradas }, aoProgresso = () => {}) {
      const db = exigir();
      const id = ++db.seq;
      db.importacoes.push({ id, fluxo, arquivo, linhas, ignoradas, concluida: true, criado_em: new Date().toISOString() });
      db.grupos.push(...grupos.map((g, i) => ({ id: id * 100000 + i, importacao: id, chaves: g.keys, registros: g.rows })));
      gravar(db);
      aoProgresso(grupos.length, grupos.length);
    },
    async ravex(busca) {
      return textKey(busca) ? ravexDe(exigir(), busca) : [];
    },
    async buscar(viagem, placas = []) { return buscarDe(exigir(), viagem, placas); },
    async registrar({ fluxo, ficha, itens = [], origem = null, confirmarOutraBase = false }) {
      const db = exigir();
      if (!FLUXOS[fluxo]) throw new Error('Selecione um fluxo e informe os dados da ficha.');
      ficha = { ...ficha, viagem: textKey(ficha.viagem) ? ficha.viagem.trim() : '', chegada: ficha.chegada || agoraLocal() };
      if (!ficha.viagem && !plateKey(ficha.carreta) && !plateKey(ficha.cavalo)) throw new Error('Informe a SPE/Viagem ou uma placa.');
      const falta = faltaNaFicha(ficha, fluxo);
      if (falta) throw new Error(falta);
      const chave = chaveDe(ficha);
      const sujeito = ficha.viagem ? 'Esta SPE/Viagem' : 'Esta placa, na mesma data,';
      const existentes = db.chegadas.filter((c) => c.chave === chave);
      // Sem SPE, a mesma placa no mesmo dia é duplicada mesmo se uma ficha usou a carreta e a outra o cavalo.
      const cruzadas = ficha.viagem ? [] : [plateKey(ficha.carreta), plateKey(ficha.cavalo)].filter(Boolean).map((p) => chaveDePlaca(p, ficha));
      if (existentes.some((c) => c.fluxo === fluxo) || db.chegadas.some((c) => c.fluxo === fluxo && cruzadas.includes(c.chave))) {
        const e = new Error(`${sujeito} já está na Base de ${FLUXOS[fluxo]}.`); e.codigo = 'duplicada'; throw e;
      }
      if (existentes.length && !confirmarOutraBase) {
        const e = new Error(`${sujeito} já está na Base de ${FLUXOS[existentes[0].fluxo]}. Deseja registrá-la também neste fluxo?`);
        e.codigo = 'outra-base'; throw e;
      }
      const id = ++db.seq;
      db.chegadas.push({ id, fluxo, chave, ficha, registrado_em: new Date().toISOString(), itens: itens.map((dados) => ({ origem, dados })) });
      gravar(db);
      return id;
    },
    async mudarStatus(id, de, para) {
      const db = exigir();
      const c = db.chegadas.find((x) => x.id === id);
      if (!c) throw new Error('Chegada não encontrada.');
      if ((c.ficha.status || '') !== (de || '')) {
        const e = new Error('O status foi alterado por outra pessoa. Atualize a ficha.'); e.codigo = 'conflito'; throw e;
      }
      c.ficha.status = para;
      if (para === STATUS[0]) delete c.ficha.saida;
      gravar(db);
      return para;
    },
    async apagar(id) {
      const db = exigir();
      const i = db.chegadas.findIndex((x) => x.id === id);
      if (i < 0) throw new Error('Chegada não encontrada.');
      db.chegadas.splice(i, 1);
      gravar(db);
    },
    async wms(id, status, msg = '') {
      const db = exigir();
      const c = db.chegadas.find((x) => x.id === id);
      if (!c) throw new Error('Chegada não encontrada.');
      c.ficha.wms = { status, msg, em: new Date().toISOString() };
      gravar(db);
    },
    async listar(filtro) { return listarDe(exigir(), filtro); },
    async editar(id, ficha) {
      const db = exigir();
      const c = db.chegadas.find((x) => x.id === Number(id));
      if (!c) throw new Error('Chegada não encontrada.');
      const nova = { ...c.ficha, ...ficha, status: c.ficha.status };
      const falta = faltaNaFicha(nova, c.fluxo);
      if (falta) throw new Error(falta);
      const chave = chaveDe(nova);
      if (db.chegadas.some((x) => x !== c && x.fluxo === c.fluxo && x.chave === chave)) {
        const e = new Error(`Já existe outra chegada com esta SPE/placa na Base de ${FLUXOS[c.fluxo]}.`); e.codigo = 'duplicada'; throw e;
      }
      Object.assign(c, { ficha: nova, chave });
      gravar(db);
    },
    async obter(id) {
      const db = exigir();
      const c = db.chegadas.find((x) => x.id === id);
      if (!c) throw new Error('Chegada não encontrada.');
      return { id: c.id, fluxo: c.fluxo, ficha: c.ficha, itens: c.itens.map((i) => i.dados) };
    },
    async patio(filtro) { return patioDe(exigir('comercial', 'logística'), filtro); },
    async transito(filtro) { return transitoDe(exigir('comercial', 'logística'), filtro); },
    async patioCompleto(filtro) { return excelDe(exigir('comercial', 'logística'), filtro); },
  };
}
