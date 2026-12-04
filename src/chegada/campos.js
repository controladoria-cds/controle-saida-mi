// Campos da ficha de chegada. Regra espelhada no banco (supabase/chegada.sql): mudar nos dois.
export const FLUXOS = { carregamento: 'Expedição', recebimento: 'Recebimento' };
export const STATUS = ['No Pátio', 'Finalizado'];

// [nome, rótulo, tipo, obrigatório, só-expedição]. tipo: text | tel | number | datetime-local | textarea | checkbox | [opções]
export const GRUPOS = [
  ['Veículo', [
    ['viagem', 'SPE / Viagem', 'text'],
    ['carreta', 'Placa da carreta', 'text'],
    ['cavalo', 'Placa do cavalo', 'text'],
  ]],
  ['Chegada', [
    ['chegada', 'Data e hora de chegada', 'datetime-local'],
    ['status', 'Status', STATUS],
    ['destino', 'Destino', 'text'],
  ]],
  ['Motorista e transporte', [
    ['motorista', 'Motorista', 'text'],
    ['telefone', 'Telefone', 'tel'],
    ['transportadora', 'Transportadora', 'text'],
  ]],
  ['Mais dados do veículo', [
    ['cntr', 'CNTR', 'text'],
    ['cpf', 'CPF do motorista', 'text'],
    ['tipoCarreta', 'Carreta', 'checkbox'],
    ['tipoTruck', 'Truck', 'checkbox'],
  ]],
  ['Carga e observações', [
    ['op', 'OP', 'text', false, true],
    ['oe', 'OE', 'text', false, true],
    ['lacre', 'Lacre', 'text', false, true],
    ['pesoAberto', 'Peso aberto', ['Sim', 'Não']],
    ['nfPalete', 'NF palete', 'text', false, true],
    ['cnpj01', 'CNPJ 01', 'text', false, true],
    ['paletes01', 'Paletes 01', 'number', false, true],
    ['cnpj03', 'CNPJ 03', 'text', false, true],
    ['paletes03', 'Paletes 03', 'number', false, true],
    ['observacoes', 'Observações', 'textarea'],
  ]],
];

export const CAMPOS = GRUPOS.flatMap(([, g]) => g);

/** Data e hora de agora em Brasília, no formato do campo datetime-local. */
export function agoraLocal() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts().map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** "2026-12-04T09:30:00" -> "04/12 09:30" (a ficha guarda a hora de Brasília, sem fuso). */
export function mostrarChegada(v) {
  const m = /^\d{4}-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(v || '');
  return m ? `${m[2]}/${m[1]} ${m[3]}` : '';
}

/** Valida e limpa a ficha antes de enviar. Devolve { ficha } ou { erro }. */
export function normalizarFicha(fluxo, entrada) {
  const ficha = {};
  for (const [nome, rotulo, tipo, obrigatorio, soExpedicao] of CAMPOS) {
    let v = fluxo === 'recebimento' && soExpedicao ? '' : (entrada[nome] ?? '');
    if (nome === 'status') v = v === 'Aguardando Pátio' ? 'No Pátio' : (v || 'No Pátio');
    if (nome === 'chegada') v ||= agoraLocal();
    if (typeof v !== 'string' || v.length > (tipo === 'textarea' ? 2000 : 150)) return { erro: `Revise o campo ${rotulo}.` };
    v = v.trim();
    if (nome === 'carreta' || nome === 'cavalo') v = v.toLocaleUpperCase('pt-BR');
    if (obrigatorio && !v) return { erro: `Informe ${rotulo}.` };
    if (v && Array.isArray(tipo) && !tipo.includes(v)) return { erro: `Opção inválida em ${rotulo}.` };
    if (v && tipo === 'checkbox' && v !== 'X') return { erro: 'Tipo de veículo inválido.' };
    if (v && tipo === 'number' && !/^\d{1,9}$/.test(v)) return { erro: `Informe uma quantidade inteira válida em ${rotulo}.` };
    if (v && tipo === 'datetime-local'
      && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(v) || new Date(`${v}Z`).toISOString().slice(0, v.length) !== v)) {
      return { erro: 'Informe uma data e hora de chegada válidas.' };
    }
    ficha[nome] = v;
  }
  return { ficha };
}
