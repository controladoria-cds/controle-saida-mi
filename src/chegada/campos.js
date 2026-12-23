// Campos da ficha de chegada. Regra espelhada no banco (supabase/chegada.sql): mudar nos dois.
export const FLUXOS = { carregamento: 'Expedição', recebimento: 'Recebimento' };
// Relatórios importáveis. A Base Ravex é só de consulta: não é fluxo de ficha, por isso fica fora de FLUXOS.
export const IMPORTAVEIS = { ...FLUXOS, ravex: 'Base Ravex' };
export const STATUS = ['Aguardando pátio', 'Finalizado'];
// "Em trânsito" não é gravado: é a viagem do relatório importado que ainda não tem chegada.
export const EM_TRANSITO = 'Em trânsito';
export const RASCUNHO = 'csmi-chegada-rascunho'; // a ficha parcial sobrevive à troca de aba (só nesta sessão do navegador)

// [nome, rótulo, tipo]. tipo: text | tel | number | datetime-local | textarea | checkbox | [opções]
export const GRUPOS = [
  ['Veículo', [
    ['viagem', 'SPE / Viagem', 'text'],
    ['carreta', 'Placa da carreta', 'text'],
    ['cavalo', 'Placa do cavalo', 'text'],
    ['filial', 'Filial embarque', 'text'],
  ]],
  ['Chegada', [
    ['chegada', 'Data e hora de chegada', 'datetime-local'],
    ['status', 'Status', STATUS],
    ['destino', 'Destino', 'text'],
  ]],
  ['Motorista e transporte', [
    ['motorista', 'Motorista', 'text'],
    ['cpf', 'CPF do motorista', 'text'],
    ['telefone', 'Telefone', 'tel'],
    ['transportadora', 'Transportadora', 'text'],
    ['lacre', 'Lacre', 'text'],
  ]],
  ['Mais dados do veículo', [
    ['cntr', 'CNTR', 'text'],
    ['tipoCarreta', 'Carreta', 'checkbox'],
    ['tipoTruck', 'Truck', 'checkbox'],
  ]],
  ['Carga e observações', [
    ['op', 'OP', 'text'],
    ['oe', 'OE', 'text'],
    ['pesoAberto', 'Peso aberto', ['Sim', 'Não']],
    ['nfPalete', 'NF palete', 'text'],
    ['cnpj01', 'CNPJ 01', 'text'],
    ['paletes01', 'Paletes 01', 'number'],
    ['cnpj03', 'CNPJ 03', 'text'],
    ['paletes03', 'Paletes 03', 'number'],
    ['observacoes', 'Observações', 'textarea'],
  ]],
];

export const CAMPOS = GRUPOS.flatMap(([, g]) => g);

/** Data e hora de agora em Brasília, no formato do campo datetime-local. */
export function agoraLocal(quando = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(quando).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** "2026-12-04T09:30:00" -> "04/12/26 09:30" (a ficha guarda a hora de Brasília, sem fuso). */
export function mostrarChegada(v) {
  const m = /^\d\d(\d\d)-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(v || '');
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : '';
}

export const LIMITE_PATIO_H = 12; // acima disto a espera no pátio ganha destaque
const duracao = (min) => (min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} d ${Math.floor(min / 60) % 24} h`);
/**
 * Tempo de pátio de uma ficha (horas de Brasília). Aguardando: desde a chegada até agora; com data de saída: a duração.
 * Devolve { texto, atrasado } ou null.
 */
export function tempoNoPatio({ status, chegada, saida } = {}, agora = agoraLocal()) {
  const fim = saida || (status === STATUS[0] ? agora : '');
  const min = Math.floor((Date.parse(`${fim}Z`) - Date.parse(`${chegada}Z`)) / 60000);
  if (!Number.isFinite(min) || min < 0) return null;
  if (saida) return { texto: `ficou ${duracao(min)}`, atrasado: false };
  const atrasado = min > LIMITE_PATIO_H * 60;
  return { texto: `no pátio há ${duracao(min)}${atrasado ? ` · acima de ${LIMITE_PATIO_H} h` : ''}`, atrasado };
}

const digitos = (v, max) => String(v || '').replace(/\D/g, '').slice(0, max);
/** "12345678901" -> "123.456.789-01" (aceita parcial, para a máscara enquanto digita). */
export function formatarCpf(v) {
  const d = digitos(v, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2');
}
/** "11987654321" -> "(11) 98765-4321"; fixo de 10 dígitos -> "(11) 8765-4321". */
export function formatarTelefone(v) {
  const d = digitos(v, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  const ddd = `(${d.slice(0, 2)}) `;
  return d.length <= 10 ? ddd + d.slice(2).replace(/^(\d{4})(\d)/, '$1-$2') : `${ddd}${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Campos que a chegada exige. A saída da portaria acha a chegada pela placa; motorista, CPF e telefone dizem quem chegou; lacre só no Recebimento. Regra espelhada no banco. */
export function faltaNaFicha(ficha, fluxo = '') {
  if (!/[A-Z0-9]/i.test(ficha.carreta || '') && !/[A-Z0-9]/i.test(ficha.cavalo || '')) return 'Informe a placa da carreta ou do cavalo.';
  if (!ficha.motorista) return 'Informe o nome do motorista.';
  // shortcut: só confere os 11 dígitos, sem dígito verificador; validar se aparecer CPF digitado errado.
  if (!/^\d{11}$/.test((ficha.cpf || '').replace(/[^A-Za-z0-9]/g, ''))) return 'Informe o CPF do motorista com 11 dígitos.';
  if (!/^\d{10,11}$/.test((ficha.telefone || '').replace(/\D/g, ''))) return 'Informe o telefone do motorista com DDD (10 ou 11 dígitos).';
  if (fluxo === 'recebimento' && !ficha.lacre) return 'Informe o lacre: é obrigatório no Recebimento.';
  return '';
}
/** Valida e limpa a ficha antes de enviar. Devolve { ficha } ou { erro }. */
export function normalizarFicha(entrada, fluxo = '') {
  const ficha = {};
  for (const [nome, rotulo, tipo] of CAMPOS) {
    let v = entrada[nome] ?? '';
    if (nome === 'status') v = v || STATUS[0];
    if (nome === 'chegada') v ||= agoraLocal();
    if (typeof v !== 'string' || v.length > (tipo === 'textarea' ? 2000 : 150)) return { erro: `Revise o campo ${rotulo}.` };
    v = v.trim();
    if (nome === 'carreta' || nome === 'cavalo') v = v.toLocaleUpperCase('pt-BR');
    if (v && Array.isArray(tipo) && !tipo.includes(v)) return { erro: `Opção inválida em ${rotulo}.` };
    if (v && tipo === 'checkbox' && v !== 'X') return { erro: 'Tipo de veículo inválido.' };
    if (v && tipo === 'number' && !/^\d{1,9}$/.test(v)) return { erro: `Informe uma quantidade inteira válida em ${rotulo}.` };
    if (v && tipo === 'datetime-local'
      && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(v) || new Date(`${v}Z`).toISOString().slice(0, v.length) !== v)) {
      return { erro: 'Informe uma data e hora de chegada válidas.' };
    }
    ficha[nome] = v;
  }
  const falta = faltaNaFicha(ficha, fluxo);
  return falta ? { erro: falta } : { ficha };
}
