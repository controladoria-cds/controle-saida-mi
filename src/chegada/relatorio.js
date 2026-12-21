// Leitura dos relatórios XLSX (Programação e Trânsito) no navegador, e funções puras da Chegada.
// O exceljs só é baixado quando alguém importa ou exporta (import dinâmico).
import { EM_TRANSITO, FLUXOS } from './campos.js';
export const textKey = (v) => String(v ?? '').trim().toLocaleUpperCase('pt-BR');
export const plateKey = (v = '') => textKey(v).replace(/[^A-Z0-9]/g, '');
export const NOMES_RELATORIO = { carregamento: 'Programação de Carregamento', recebimento: 'Trânsito Gerencial Geral', ravex: 'Base Ravex' };
export const LIMITE_ARQUIVO = 8 * 1024 * 1024;

export const COLUNAS_PATIO = [
  ['chegada', 'Data de chegada', 22], ['filial', 'Código da Filial', 17], ['tipo', 'Tipo', 17], ['destino', 'Origem/Destino', 32],
  ['cavalo', 'Placa Cavalo', 15], ['carreta', 'Placa Carreta', 15], ['viagem', 'SPE', 16], ['motorista', 'Motorista', 26], ['telefone', 'Telefone', 18],
  ['pedido', 'Pedido', 16], ['codigo', 'Código Item', 15], ['item', 'Nome Item', 35],
  ['aclimatacao', 'Aclimatação', 18], ['quantidade', 'Quantidade', 16],
  ['saida', 'Data de saída', 22], ['status', 'Status da viagem', 20],
];

/** Título da coluna de destino: Recebimento mostra Origem, Expedição Destino, Todas Origem/Destino. */
export const tituloDestino = (fluxo = '') => ({ recebimento: 'Origem', carregamento: 'Destino' })[fluxo] ?? 'Origem/Destino';
export const colunasPatio = (fluxo = '') => COLUNAS_PATIO.map(([k, t, w]) => [k, k === 'destino' ? tituloDestino(fluxo) : t, w]);
// Cabeçalhos de cada relatório. Proveniência: reports.mjs do projeto antigo (App Chegada Veiculo).
const CABECALHOS = {
  carregamento: {
    destino: ['Destino'], viagem: ['SPE'], cavalo: ['Placa Cavalo', 'Placa Dianteira'],
    carreta: ['Placa Carreta', 'Placa Carroceira'], pedido: ['Pedido', 'Pedido de Venda'],
    codigo: ['Cod Item'], item: ['Nome Item'], aclimatacao: ['Aclimatação'], quantidade: ['Quantidade'],
    embarque: ['Dt Embarque'], dias: ['Dias em Transito'],
    // Na Programação há duas colunas "Filial": a primeira (C) é o código da filial de embarque.
    filial: ['Filial'],
  },
  recebimento: {
    // Segundo nome de cada lista = layout antigo do BBOG6314. O novo não traz data, dias nem aclimatação.
    destino: ['Filial Origem', 'Destino'], viagem: ['Cd Viagem Transporte'],
    carreta: ['Placa Carreta Ajus', 'Cd Placa Veiculo'], cavalo: ['Placa Cavalo'],
    filial: ['Codigo Filial Destino', 'CD Destino'], cntr: ['Nr Container Ajus', 'CNTR'],
    codigo: ['Codigo Item'], item: ['Nome Item', 'Ds Item'], aclimatacao: ['Nm Tipo Aclimatação'],
    quantidade: ['Qnt Item', 'Kg Transito'], embarque: ['Faturamento'], dias: ['Dias em Transito'],
  },
};
const EXTRAS = {
  motorista: ['Motorista', 'Nome Motorista', 'Nome do Motorista', 'Nm Motorista'],
  cpf: ['CPF Motorista', 'CPF do Motorista'], telefone: ['Telefone Motorista', 'Telefone do Motorista'],
  transportadora: ['Transportadora'], cntr: ['CNTR'], op: ['OP'], oe: ['OE'], lacre: ['Lacre'],
};
const CAMPOS_VEICULO = ['viagem', 'destino', 'carreta', 'cavalo', 'filial', ...Object.keys(EXTRAS)];
export const CAMPOS_ITEM = ['pedido', 'codigo', 'item', 'aclimatacao', 'quantidade', 'embarque', 'dias'];

const normalizarCabecalho = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function diaValido(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false;
  const d = new Date(v);
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}

function valorDaCelula(cell, campo) {
  let v = cell.value;
  if (v && typeof v === 'object' && 'result' in v) v = v.result;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') {
    if (campo === 'quantidade' || campo === 'dias') return v;
    if (/^0{2,}$/.test(cell.numFmt || '')) return String(v).padStart(cell.numFmt.length, '0');
  }
  if (typeof v === 'object') v = v.text || v.richText?.map((p) => p.text).join('') || '';
  const r = String(v).trim().slice(0, 150);
  if (campo === 'embarque') {
    const local = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(r);
    const iso = local ? `${local[3]}-${local[2]}-${local[1]}` : r.slice(0, 10);
    return diaValido(iso) ? iso : '';
  }
  return r;
}

// Datagrid da Ravex: colunas fixas D (Programação de Transporte = SPE), X, AA, AB, AC, AD, AK. Só consulta.
const COLUNAS_RAVEX = { viagem: 4, cavalo: 24, carreta: 27, motorista: 28, telefone: 29, transportadora: 30, destino: 37 };
function lerRavex(wb) {
  for (const aba of wb.worksheets) {
    for (let i = 1; i <= Math.min(20, aba.rowCount); i++) {
      if (!normalizarCabecalho(aba.getRow(i).getCell(COLUNAS_RAVEX.viagem).text).includes('programacao')) continue;
      const grupos = new Map();
      let ignoradas = 0;
      let linhas = 0;
      aba.eachRow((row, n) => {
        if (n <= i) return;
        const v = Object.fromEntries(Object.entries(COLUNAS_RAVEX).map(([k, c]) => [k, valorDaCelula(row.getCell(c), k)]));
        if (!Object.values(v).some((x) => x !== '')) return;
        if (!v.viagem) { ignoradas++; return; }
        const chave = textKey(v.viagem);
        if (!grupos.has(chave)) grupos.set(chave, { keys: new Set([`V:${chave}`]), rows: [] });
        const g = grupos.get(chave);
        for (const p of [v.cavalo, v.carreta].map(plateKey).filter(Boolean)) g.keys.add(`P:${p}`);
        g.rows.push(v);
        linhas++;
      });
      if (!linhas) throw new Error('O relatório não possui linhas com SPE.');
      return { grupos: [...grupos.values()].map((g) => ({ keys: [...g.keys], rows: g.rows })), linhas, ignoradas };
    }
  }
  throw new Error('O arquivo não parece o Datagrid: a coluna D deve ser "Programação de Transporte".');
}

/** Lê o XLSX e agrupa as linhas por viagem (ou placa). Lança Error com mensagem para a tela. */
export async function lerRelatorio(fluxo, buffer) {
  if (buffer.byteLength > LIMITE_ARQUIVO) throw new Error('O arquivo passa de 8 MB.');
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch {
    throw new Error('Não foi possível ler este XLSX. Verifique o arquivo e tente novamente.');
  }
  if (fluxo === 'ravex') return lerRavex(wb);
  const mapa = { ...EXTRAS, ...CABECALHOS[fluxo] };
  for (const aba of wb.worksheets) {
    for (let i = 1; i <= Math.min(20, aba.rowCount); i++) {
      const nomes = new Map();
      // Cabeçalho repetido vale pela primeira coluna (ex.: "Filial" aparece duas vezes na Programação).
      aba.getRow(i).eachCell((cell, n) => { const k = normalizarCabecalho(cell.text); if (!nomes.has(k)) nomes.set(k, n); });
      const campos = Object.entries(mapa).map(([k, rotulos]) => [k, rotulos.map((r) => nomes.get(normalizarCabecalho(r))).find(Boolean)]);
      const col = Object.fromEntries(campos);
      const reconhecido = fluxo === 'carregamento' ? col.viagem && col.codigo && col.embarque : col.carreta && col.quantidade && col.codigo;
      if (!reconhecido || !col.destino) continue;
      const grupos = new Map();
      let ignoradas = 0;
      let linhas = 0;
      aba.eachRow((row, n) => {
        if (n <= i) return;
        const v = Object.fromEntries(campos.map(([k, c]) => [k, c ? valorDaCelula(row.getCell(c), k) : '']));
        if (!Object.values(v).some((x) => x !== '')) return;
        // "0" e "AAA0000" são o preenchimento do relatório para veículo sem placa.
        for (const k of ['carreta', 'cavalo']) if (['0', 'AAA0000'].includes(plateKey(v[k]))) v[k] = '';
        const placas = [v.carreta, v.cavalo].map(plateKey).filter(Boolean);
        if (!v.viagem && !placas.length) { ignoradas++; return; }
        const chave = JSON.stringify(v.viagem ? ['viagem', textKey(v.viagem)] : ['placa', placas[0], textKey(v.destino), v.embarque]);
        if (!grupos.has(chave)) grupos.set(chave, { keys: new Set(), rows: [] });
        const g = grupos.get(chave);
        if (v.viagem) g.keys.add(`V:${textKey(v.viagem)}`);
        for (const p of placas) g.keys.add(`P:${p}`);
        g.rows.push(v);
        linhas++;
      });
      if (!linhas) throw new Error('O relatório não possui linhas com SPE ou placa utilizável.');
      return { grupos: [...grupos.values()].map((g) => ({ keys: [...g.keys], rows: g.rows })), linhas, ignoradas };
    }
  }
  throw new Error(`O arquivo não tem os cabeçalhos de ${NOMES_RELATORIO[fluxo]}.`);
}

/** Resumo de um grupo do relatório para pré-preencher a ficha: só campos sem conflito. */
export function resumoDoGrupo({ id, fluxo, registros }) {
  const ficha = {};
  for (const c of CAMPOS_VEICULO) {
    const distintos = [...new Set(registros.map((r) => r[c]).filter(Boolean))];
    if (distintos.length === 1) ficha[c] = distintos[0];
  }
  return {
    id, fluxo, ficha, total: registros.length, embarque: registros[0]?.embarque,
    itens: registros.map((r) => Object.fromEntries(CAMPOS_ITEM.map((c) => [c, r[c] ?? '']))),
  };
}

/** Pátio primeiro, depois em trânsito, depois finalizados (sort estável: mantém a ordem dentro de cada grupo). */
const ORDEM_STATUS = { 'Aguardando pátio': 0, [EM_TRANSITO]: 1, Finalizado: 2 };
export const ordenarPorStatus = (linhas) => [...linhas].sort((a, b) => (ORDEM_STATUS[a.status] ?? 0) - (ORDEM_STATUS[b.status] ?? 0));

/** Linha do Patiamento: item da carga + dados da ficha. */
export function linhaDoPatio({ id, fluxo, ficha, dados }) {
  const item = dados || {};
  return {
    id, ...item, chegada: ficha.chegada, tipo: FLUXOS[fluxo],
    destino: ficha.destino, filial: ficha.filial, cavalo: ficha.cavalo, carreta: ficha.carreta, viagem: ficha.viagem,
    motorista: ficha.motorista, telefone: ficha.telefone, saida: ficha.saida, status: ficha.status,
  };
}
/** Viagem do relatório sem chegada: cabeçalho da viagem + uma linha por item (dados da viagem repetidos, formato plano). */
export function viagemEmTransito({ id, fluxo, registros }) {
  const { ficha, itens } = resumoDoGrupo({ id, fluxo, registros });
  return {
    id, fluxo, tipo: FLUXOS[fluxo], status: EM_TRANSITO, ficha, ...Object.fromEntries(['viagem', 'carreta', 'cavalo', 'destino', 'filial', 'motorista', 'telefone'].map((k) => [k, ficha[k] ?? ''])),
    itens: registros.map((r, i) => ({
      ...itens[i], chegada: '', tipo: FLUXOS[fluxo], destino: r.destino, filial: r.filial, cavalo: r.cavalo, carreta: r.carreta, viagem: r.viagem,
      motorista: r.motorista, telefone: r.telefone, saida: '', status: EM_TRANSITO,
    })),
  };
}

/** Gera o XLSX do Patiamento e devolve um Blob. */
export async function exportarPatio(linhas, fluxo = '') {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const aba = wb.addWorksheet('Patiamento', { views: [{ state: 'frozen', ySplit: 1 }] });
  aba.columns = colunasPatio(fluxo).map(([key, header, width]) => ({ key, header, width }));
  aba.getColumn('chegada').numFmt = 'dd/mm/yyyy hh:mm';
  aba.getColumn('saida').numFmt = 'dd/mm/yyyy hh:mm';
  aba.autoFilter = { from: 'A1', to: { row: 1, column: COLUNAS_PATIO.length } };
  // Estilo por célula: no estilo da linha, o azul se estende até a última coluna da planilha.
  aba.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16385D' } };
  });
  for (const l of linhas) {
    aba.addRow({
      ...l,
      chegada: l.chegada ? new Date(`${l.chegada}Z`) : '',
      saida: l.saida ? new Date(`${l.saida}Z`) : '',
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
