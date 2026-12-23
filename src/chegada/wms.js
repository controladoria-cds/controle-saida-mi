// Lançamento da chegada no WMS (stvapl) pela extensão do navegador (pasta extensao-wms/).
// O app não controla outra página: manda a ordem por postMessage, a extensão faz o serviço e responde.
// A chegada nunca depende disto: sem extensão, a ficha fica "Não lançado" e dá para lançar depois.
import { api } from '../api.js';
import { aviso } from '../util.js';
import { plateKey } from './relatorio.js';

const LIMITE_MS = 150_000;
const emAndamento = new Set(); // ids em lançamento: evita lançar em dobro (Registrar e Bases ao mesmo tempo)
export const emLancamento = (id) => emAndamento.has(Number(id));

export const wmsDisponivel = () => document.documentElement.dataset.wmsExt === '1';
// Ensaio: faz tudo, menos o último clique (REGISTRAR CHEGADA). Ligar: localStorage['csmi-wms-ensaio'] = '1'.
const ensaio = () => { try { return localStorage.getItem('csmi-wms-ensaio') === '1'; } catch { return false; } };

/** Texto de erro antes de tentar, ou '' se a ficha tem o que o WMS pede. */
export function faltaParaWms(fluxo, ficha) {
  if (!plateKey(ficha.carreta) && !plateKey(ficha.cavalo)) return 'Informe a placa da carreta ou do cavalo.';
  if (fluxo === 'recebimento' && !ficha.lacre) return 'Informe o lacre para lançar o Recebimento no WMS.';
  return '';
}

const pendentes = new Set(); // reqIds que ainda esperam resposta
/** id -> { placa, msg }: erros que o Registrar mantém à vista. */
export const errosWms = new Map();
function marcarErro(id, ficha, r) {
  if (r.ok) errosWms.delete(id);
  else errosWms.set(id, { placa: plateKey(ficha.carreta) || plateKey(ficha.cavalo) || errosWms.get(id)?.placa || '', msg: r.msg });
  window.dispatchEvent(new Event('csmi-wms'));
}
export const avisoWms = (r) => aviso(r.ok ? 'Chegada lançada no WMS.' : `Erro ao dar chegada no WMS: ${r.msg}`, r.ok ? undefined : 'erro');

async function gravar(id, r) {
  try { await api.chegada.wms(id, r.ok ? 'Lançada' : 'Erro', r.msg); return r; } catch (e) { return { ...r, msg: `${r.msg} (status não gravado: ${e.message})` }; }
}

// Resposta que chegou depois de o app desistir de esperar: ainda assim grava na ficha.
if (typeof window !== 'undefined') {
  window.addEventListener('message', async (ev) => {
    const d = ev.data;
    if (ev.source !== window || d?.csmi !== 'wms-resultado' || !d.id || pendentes.has(d.reqId) || ensaio()) return;
    const r = await gravar(Number(d.id), { ok: !!d.ok, msg: d.msg || '' });
    marcarErro(Number(d.id), {}, r);
    avisoWms(r);
  });
}

function pedirExtensao(ordem) {
  return new Promise((resolve) => {
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pendentes.add(reqId);
    const fim = (r) => { clearTimeout(t); window.removeEventListener('message', ouvir); setTimeout(() => pendentes.delete(reqId)); resolve(r); };
    const ouvir = (ev) => {
      const d = ev.data;
      if (ev.source === window && d?.csmi === 'wms-resultado' && d.reqId === reqId) fim({ ok: !!d.ok, msg: d.msg || '', incerto: !!d.incerto });
    };
    const t = setTimeout(() => fim({ ok: false, msg: 'O WMS não respondeu a tempo. Confira no WMS antes de tentar de novo.' }), LIMITE_MS);
    window.addEventListener('message', ouvir);
    window.postMessage({ csmi: 'wms-lancar', reqId, ...ordem }, window.location.origin);
  });
}

/**
 * Lança no WMS e grava o resultado na ficha. Nunca lança exceção: devolve { ok, msg, incerto }.
 * A extensão guarda o resultado por chegada e responde o que já sabe em vez de lançar de novo;
 * `forcar` só depois de a pessoa conferir no WMS um resultado incerto.
 */
export async function lancarNoWms(id, fluxo, ficha, { forcar = false } = {}) {
  if (emAndamento.has(id)) return { ok: false, msg: 'Este lançamento já está em andamento.' };
  emAndamento.add(id);
  try { return await lancar(id, fluxo, ficha, forcar); } finally { emAndamento.delete(id); }
}

async function lancar(id, fluxo, ficha, forcar) {
  const falta = faltaParaWms(fluxo, ficha);
  if (!wmsDisponivel()) return { ok: false, msg: 'Extensão do WMS não instalada neste navegador.', semExtensao: true };
  let r = falta ? { ok: false, msg: falta } : await pedirExtensao({
    id, forcar, placa: plateKey(ficha.carreta) || plateKey(ficha.cavalo), tipo: fluxo === 'recebimento' ? 'RECEBIMENTO' : 'EXPEDICAO', lacre: ficha.lacre || '', ensaio: ensaio(),
  });
  // Ensaio não lança de verdade: não marca a ficha como lançada.
  if (!(r.ok && ensaio())) r = await gravar(id, r);
  marcarErro(id, ficha, r);
  return r;
}
