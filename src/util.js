// Funções pequenas usadas pelas telas e pela camada de dados.

/** Placa só com letras e números, em maiúsculas ("abc-1d23" -> "ABC1D23"). */
export function normalizarPlaca(texto) {
  return String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Placa brasileira: antiga (ABC1234) ou Mercosul (ABC1D23). */
export function placaValida(placa) {
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa);
}

/** Placa para exibir: antiga com hífen (ABC-1234), Mercosul sem (ABC1D23). */
export function formatarPlaca(placa) {
  return /^[A-Z]{3}[0-9]{4}$/.test(placa) ? `${placa.slice(0, 3)}-${placa.slice(3)}` : placa;
}

/** Lacre para comparar: maiúsculas, sem espaços, sem zeros à esquerda. Mesma regra de normLacre (firestore.rules). */
export function normalizarLacre(texto) {
  return String(texto || '').toUpperCase().replace(/[ \t\n\r\f\v]+/g, '').replace(/^0+(?=.)/, '');
}

/**
 * sha256(sal + lacre normalizado) em hexa: o mesmo cálculo de hash_lacre (schema.sql). Serve para
 * conferir o lacre sem rede sem guardar o valor em claro. Precisa de crypto.subtle (https/localhost).
 */
export async function hashLacre(sal, lacre) {
  if (!globalThis.crypto?.subtle) throw new Error('Este aparelho não consegue conferir o lacre sem internet.');
  const bytes = new TextEncoder().encode(`${sal}${normalizarLacre(lacre)}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Registro tem o lacre cadastrado "VAZIO" (a portaria só confirma)? Vale com ou sem o lacre em claro. */
export const lacreVazio = (r) => !!r.lacre_vazio || normalizarLacre(r.lacre) === 'VAZIO';

const fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

/** "14:05" se for hoje, "23/11 14:05" se for outro dia. */
export function dataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const hoje = new Date();
  const mesmoDia = d.toDateString() === hoje.toDateString();
  return mesmoDia ? fmtHora.format(d) : `${fmtData.format(d)} ${fmtHora.format(d)}`;
}

/** Início do dia local (00:00) de uma data "AAAA-MM-DD", em ISO. */
export function inicioDoDia(aaaammdd) {
  const [a, m, d] = aaaammdd.split('-').map(Number);
  return new Date(a, m - 1, d).toISOString();
}

/** Data de hoje no formato do <input type="date">. */
export function hojeISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Escapa texto para colocar dentro de HTML. */
export function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

let timerAviso;
/** Aviso flutuante no rodapé. tipo: 'ok' | 'erro'. */
export function aviso(msg, tipo = 'ok') {
  let el = document.getElementById('aviso');
  if (!el) {
    el = document.createElement('div');
    el.id = 'aviso';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.setAttribute('aria-live', tipo === 'erro' ? 'assertive' : 'polite');
  el.textContent = msg;
  el.className = `aviso ${tipo} visivel`;
  const duracao = Math.max(tipo === 'erro' ? 5000 : 2800, 1800 + msg.length * 45);
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => el.classList.remove('visivel'), duracao);
}

/** Erro de rede: a sessão/os dados continuam salvos, só não deu para falar com o servidor. */
export class SemConexao extends Error {}
export const semConexao = (msg = 'Sem conexão com o servidor.') => new SemConexao(msg);

/** O erro veio da falta de rede (e não de uma regra do servidor)? */
export function ehErroDeRede(e) {
  if (e instanceof SemConexao) return true;
  return /Sem conexão|Failed to fetch|NetworkError|Load failed|Network request failed|tempo esgotado/i
    .test(e?.message || String(e || ''));
}

/** Recusa com causa identificada pelo app: a única que tira uma operação da fila. */
export const recusa = (msg) => Object.assign(new Error(msg), { recusa: true });

const TEXTO_DO_CODIGO = {
  'permission-denied': 'O servidor não autorizou. Confira seu login.',
  unauthenticated: 'O servidor não reconheceu seu login.',
  'resource-exhausted': 'Limite diário do servidor atingido.',
};

/**
 * Erro do Firebase (ou inesperado) -> SemConexao ou temporário. Nunca vira recusa: o código
 * (inclusive permission-denied) não diz o motivo, e perder um registro é o pior erro.
 */
export function traduzirErro(e) {
  if (e?.recusa || e instanceof SemConexao) return e;
  const code = String(e?.code || '').replace(/^(firestore|auth)\//, '');
  if (['unavailable', 'deadline-exceeded', 'network-request-failed'].includes(code)
    || /client is offline/i.test(e?.message || '')) return semConexao();
  return Object.assign(new Error(TEXTO_DO_CODIGO[code] || 'Servidor indisponível no momento.'), { temporario: true, code, cause: e });
}

/**
 * Lacre por id, lido uma vez (nunca muda). ler(id) devolve o valor, ou undefined se não existe.
 * Permissão negada também é lembrada, para não repetir a leitura a cada atualização da lista.
 */
export async function lacreDe(cache, id, ler) {
  if (!cache.has(id)) {
    try {
      const v = await ler(id);
      if (v !== undefined) cache.set(id, v);
    } catch (e) {
      if (e.code === 'permission-denied') cache.set(id, null); // outro erro (rede): tenta na próxima
    }
  }
  return cache.get(id) ?? null;
}

/** Falha que pode passar sozinha (rede, 5xx, tempo esgotado no banco, login vencido): a operação fica na fila. */
export const ehTemporario = (e) => ehErroDeRede(e) || !!e?.temporario;

/** Coluna de data que o filtro de período usa em cada status. */
export const campoDaData = (status) => ({ liberado: 'saida_em', cancelado: 'cancelado_em' })[status] || 'criado_em';

/** CSV para o Excel pt-BR: ";", BOM UTF-8 e células que virariam fórmula (= + - @) neutralizadas com apóstrofo. */
export const gerarCsv = (linhas) => `\uFEFF${linhas.map((l) => l.map((c) => {
  const v = String(c ?? '');
  return `"${(/^\s*[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
}).join(';')).join('\r\n')}`;

/** Confere placa e lacre de um cadastro novo (as mesmas regras do banco). */
export function validarNovo({ placa, lacre }) {
  const p = normalizarPlaca(placa);
  if (!placaValida(p)) throw new Error('Placa inválida. Use ABC1234 ou ABC1D23.');
  const l = String(lacre || '').trim();
  if (!l) throw new Error('Informe o lacre.');
  if (l.length > 40) throw new Error('Lacre muito longo (máximo 40 caracteres).');
  return { placa: p, lacre: l };
}

/** Motivo do cancelamento: obrigatório, de 3 a 200 caracteres (mesma regra do schema.sql). */
export function validarMotivo(motivo) {
  const m = String(motivo || '').trim();
  if (m.length < 3) throw new Error('Informe o motivo do cancelamento (pelo menos 3 caracteres).');
  if (m.length > 200) throw new Error('Motivo muito longo (máximo 200 caracteres).');
  return m;
}

/** Roda no app Android (Capacitor) e não no navegador. */
export function ehApp() {
  return !!window.Capacitor?.isNativePlatform?.();
}
