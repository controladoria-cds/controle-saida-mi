// Peças comuns de Bases e Patiamento: filtro por data, atualização sem roubar o foco e tempo de pátio.
import { tempoNoPatio } from '../../chegada/campos.js';
import { pintar } from '../comum.js';

export const filtroPeriodo = () => `<div class="periodo" role="group" aria-label="Data de chegada">
  <label>De <input type="date" id="de"></label><label>Até <input type="date" id="ate"></label></div>`;

/** Reescreve só se mudou e devolve o foco ao mesmo controle. */
export function repintar(el, html) {
  const foco = el.contains(document.activeElement) && [...document.activeElement.attributes].find((a) => a.name.startsWith('data-'));
  if (pintar(el, html) && foco) el.querySelector(`[${foco.name}="${CSS.escape(foco.value)}"]`)?.focus({ preventScroll: true });
}

export function tempoHtml(ficha) {
  const t = tempoNoPatio(ficha);
  return t ? `<small class="tempo${t.atrasado ? ' atrasado' : ''}">${t.texto}</small>` : '';
}
