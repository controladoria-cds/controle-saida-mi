// Camada de dados da Chegada de Veículo: Supabase (funções chegada_* de supabase/chegada.sql)
// ou demonstração em localStorage. Só online: não passa pela fila offline.
import { FLUXOS, STATUS, agoraLocal, faltaNaFicha } from './campos.js';
import { linhaDoPatio, ordenarPorStatus, plateKey, resumoDoGrupo, textKey, viagemEmTransito } from './relatorio.js';

const LOTE = 300; // grupos por envio ao importar
const PAGINA = 500; // exportação: abaixo do teto de linhas do PostgREST
const semVazios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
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

/** Erros do banco que a tela trata à parte: "[duplicada] ...", "[outra-base] ...", "[conflito] ...". */
function erroDaChegada(error) {
  const msg = error?.message || 'Erro desconhecido.';
  const m = /^\[(duplicada|outra-base|conflito)\]\s*(.*)$/s.exec(msg);
  const e = new Error(m ? m[2] : msg);
  if (m) e.codigo = m[1];
  return e;
}

export function criarChegadaSupabase(sb) {
  const rpc = async (nome, args) => {
    const { data, error } = await sb.rpc(nome, args);
    if (error) {
      if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
        throw new Error('A Chegada ainda não foi instalada no Supabase. Rode supabase/chegada.sql no SQL Editor.');
      }
      throw erroDaChegada(error);
    }
    return data;
  };
  return {
    async importacoes() { return (await rpc('chegada_importacoes_ativas')) || []; },
    async importar(fluxo, arquivo, { grupos, linhas, ignoradas }, aoProgresso = () => {}) {
      const id = await rpc('chegada_importar_iniciar', { p_fluxo: fluxo, p_arquivo: arquivo });
      for (let i = 0; i < grupos.length; i += LOTE) {
        await rpc('chegada_importar_lote', { p_id: id, p_grupos: grupos.slice(i, i + LOTE) });
        aoProgresso(Math.min(i + LOTE, grupos.length), grupos.length);
      }
      await rpc('chegada_importar_concluir', { p_id: id, p_linhas: linhas, p_ignoradas: ignoradas });
    },
    async ravex(busca) {
      return ((await rpc('chegada_ravex_consultar', { p_busca: busca || '' })) || []).map((x) => x.registros);
    },
    async buscar(viagem, placas = []) {
      const lista = await rpc('chegada_buscar', { p_viagem: viagem || '', p_placas: placas });
      return (lista || []).map(resumoDoGrupo);
    },
    async registrar({ fluxo, ficha, itens = [], origem = null, confirmarOutraBase = false }) {
      return rpc('chegada_registrar', {
        p_fluxo: fluxo, p_ficha: ficha, p_itens: itens, p_origem: origem, p_confirmar_outra_base: confirmarOutraBase,
      });
    },
    async mudarStatus(id, de, para) { return rpc('chegada_mudar_status', { p_id: id, p_de: de, p_para: para }); },
    async apagar(id) { return rpc('chegada_apagar', { p_id: id }); },
    async wms(id, status, msg = '') { return rpc('chegada_wms_status', { p_id: id, p_status: status, p_msg: msg }); },
    async listar({ fluxo = '', busca = '', de = '', ate = '', pagina = 0, porPagina = 25 } = {}) {
      const linhas = (await rpc('chegada_listar', {
        p_fluxo: fluxo, p_busca: busca, p_limite: porPagina + 1, p_deslocamento: pagina * porPagina, ...semVazios({ p_de: de, p_ate: ate }),
      })) || [];
      return { linhas: linhas.slice(0, porPagina), temMais: linhas.length > porPagina };
    },
    async editar(id, ficha) { return rpc('chegada_editar', { p_id: id, p_ficha: ficha }); },
    async obter(id) {
      const [r] = (await rpc('chegada_obter', { p_id: id })) || [];
      if (!r) throw new Error('Chegada não encontrada.');
      return r;
    },
    async patio({ fluxo = '', busca = '', de = '', ate = '', limite = 200 } = {}) {
      const lista = (await rpc('chegada_patio2', {
        p_fluxo: fluxo, p_busca: busca, p_limite: limite + 1, p_deslocamento: 0, ...semVazios({ p_de: de, p_ate: ate }),
      })) || [];
      return { chegadas: lista.slice(0, limite).map(chegadaDoPatio), temMais: lista.length > limite };
    },
    async transito({ fluxo = '', busca = '', limite = 200 } = {}) {
      const lista = (await rpc('chegada_transito', { p_fluxo: fluxo, p_busca: busca, p_limite: limite + 1 })) || [];
      return { viagens: lista.slice(0, limite).map(viagemEmTransito), temMais: lista.length > limite };
    },
    /** Tudo para o Excel, sempre expandido. Com filtro de data não há "em trânsito" (ainda não chegou). */
    async patioCompleto({ fluxo = '', busca = '', de = '', ate = '' } = {}) {
      const filtro = { p_fluxo: fluxo, p_busca: busca };
      const transito = de || ate ? [] : await todasAsPaginas((n, d) => rpc('chegada_transito', { ...filtro, p_limite: n, p_deslocamento: d }));
      const patio = await todasAsPaginas((n, d) => rpc('chegada_patio2', { ...filtro, p_limite: n, p_deslocamento: d, ...semVazios({ p_de: de, p_ate: ate }) }));
      return linhasDoExcel(transito.map(viagemEmTransito), patio.map(chegadaDoPatio));
    },
  };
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
  const ativa = (db, fluxo) => db.importacoes.filter((i) => i.fluxo === fluxo && i.concluida).at(-1);
  const chaveDePlaca = (p, f) => `\u0001placa:${p}:${f.chegada.slice(0, 10)}`;
  const chaveDe = (f) => {
    const placa = plateKey(f.carreta) || plateKey(f.cavalo);
    return f.viagem ? textKey(f.viagem) : `\u0001placa:${placa}:${f.chegada.slice(0, 10)}`;
  };
  const busca = (c, b) => `${c.ficha.viagem || ''} ${c.ficha.carreta || ''} ${c.ficha.cavalo || ''}`.toUpperCase().includes(textKey(b))
    || c.itens.some((i) => Object.values(i.dados || {}).join(' ').toUpperCase().includes(textKey(b)));
  // Viagem do relatório ativo sem chegada: por SPE; grupo só de placa, pela placa de uma chegada registrada depois da importação.
  const noPeriodo = (c, de, ate) => (!de || c.ficha.chegada.slice(0, 10) >= de) && (!ate || c.ficha.chegada.slice(0, 10) <= ate);
  const chegadasDoPatio = (db, fluxo, b, de, ate) => db.chegadas
    .filter((c) => (!fluxo || c.fluxo === fluxo) && busca(c, b) && noPeriodo(c, de, ate)).sort((x, y) => y.id - x.id).map(chegadaDoPatio);
  const emTransito = (db, fluxo, b) => Object.keys(FLUXOS).filter((f) => !fluxo || f === fluxo).flatMap((f) => {
    const imp = ativa(db, f);
    return imp ? db.grupos.filter((g) => g.importacao === imp.id && !db.chegadas.some((c) => c.fluxo === f
      && (g.chaves.includes(`V:${c.chave}`) || (!g.chaves.some((k) => k.startsWith('V:')) && c.ficha.chegada.slice(0, 10) >= (g.registros[0]?.embarque || '')
        && [c.ficha.carreta, c.ficha.cavalo].some((p) => plateKey(p) && g.chaves.includes(`P:${plateKey(p)}`)))))
      && g.registros.some((r) => Object.values(r).join(' ').toUpperCase().includes(textKey(b))))
      .map((g) => ({ id: g.id, fluxo: f, registros: g.registros })) : [];
  });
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
      const b = textKey(busca);
      if (!b) return [];
      const db = exigir();
      const imp = ativa(db, 'ravex');
      return imp ? db.grupos.filter((g) => g.importacao === imp.id && g.registros.some((r) => textKey(Object.values(r).join(' ')).includes(b)))
        .map((g) => g.registros).slice(0, 50) : [];
    },
    async buscar(viagem, placas = []) {
      const db = exigir();
      const chaves = [];
      if (textKey(viagem)) chaves.push(`V:${textKey(viagem)}`);
      for (const p of placas) if (plateKey(p)) chaves.push(`P:${plateKey(p)}`);
      if (!chaves.length) return [];
      const ids = Object.fromEntries(Object.keys(FLUXOS).map((f) => [ativa(db, f)?.id, f]));
      return db.grupos.filter((g) => ids[g.importacao] && g.chaves.some((c) => chaves.includes(c)))
        .map((g) => resumoDoGrupo({ id: g.id, fluxo: ids[g.importacao], registros: g.registros })).slice(0, 20);
    },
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
    async listar({ fluxo = '', busca: b = '', de = '', ate = '', pagina = 0, porPagina = 25 } = {}) {
      const db = exigir();
      const todas = db.chegadas.filter((c) => (!fluxo || c.fluxo === fluxo) && busca(c, b) && noPeriodo(c, de, ate)).sort((x, y) => y.id - x.id);
      return {
        linhas: todas.slice(pagina * porPagina, (pagina + 1) * porPagina).map((c) => ({
          id: c.id, fluxo: c.fluxo, viagem: c.ficha.viagem, carreta: c.ficha.carreta, cavalo: c.ficha.cavalo,
          status: c.ficha.status, chegada: c.ficha.chegada, saida: c.ficha.saida, destino: c.ficha.destino, wms: c.ficha.wms?.status,
        })),
        temMais: todas.length > (pagina + 1) * porPagina,
      };
    },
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
    async patio({ fluxo = '', busca = '', de = '', ate = '', limite = 200 } = {}) {
      const todas = chegadasDoPatio(exigir('comercial', 'logística'), fluxo, busca, de, ate);
      return { chegadas: todas.slice(0, limite), temMais: todas.length > limite };
    },
    async transito({ fluxo = '', busca: b = '', limite = 200 } = {}) {
      const todas = emTransito(exigir('comercial', 'logística'), fluxo, b).map(viagemEmTransito);
      return { viagens: todas.slice(0, limite), temMais: todas.length > limite };
    },
    async patioCompleto({ fluxo = '', busca: b = '', de = '', ate = '' } = {}) {
      const db = exigir('comercial', 'logística');
      const transito = de || ate ? [] : emTransito(db, fluxo, b).map(viagemEmTransito);
      return linhasDoExcel(transito, chegadasDoPatio(db, fluxo, b, de, ate));
    },
  };
}
