// Peças que as telas repetiam: seletor, guarda de resposta antiga, filtros, estados de lista, diálogo com ação e tempo real.
import { FLUXOS } from '../chegada/campos.js';
import { aviso, esc } from '../util.js';

/** `const $ = consulta(corpo)` -> $('#id') procura dentro da tela. */
export const consulta = (raiz) => (seletor) => raiz.querySelector(seletor);

/** Guarda de sequência: uma resposta lenta e antiga não sobrescreve a mais nova. */
export function sequencia() {
  let n = 0;
  return { nova: () => ++n, vale: (id) => id === n };
}

/** Filtro em botões: só um fica ativo; a classe e o estado para o leitor de tela andam juntos. */
export function ativar(botoes, ativo) {
  botoes.forEach((b) => {
    const on = b === ativo;
    b.classList.toggle('ativa', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

/** Dá `role=group` ao filtro e `aria-pressed` aos botões, a partir de quem já está com `.ativa`. */
export function prepararFiltros(raiz) {
  raiz.querySelectorAll('.filtro').forEach((f) => {
    f.setAttribute('role', 'group');
    if (!f.hasAttribute('aria-label')) f.setAttribute('aria-label', 'Filtrar lista');
    f.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('ativa'))));
  });
}

/** Só reescreve se o conteúdo mudou: a atualização automática não derruba o foco nem engole um toque. */
export function pintar(el, html) {
  if (el._html === html && el.childElementCount) return false;
  el._html = html;
  el.innerHTML = html;
  return true;
}

/** Linhas de esqueleto para a tabela enquanto carrega. */
export const esqueleto = (colunas, linhas = 5) => `<tr class="esqueleto" aria-hidden="true"><td colspan="${colunas}"><span></span></td></tr>`.repeat(linhas);

/** Linha de erro com "Tentar de novo" (`[data-retry]`: ligue com ligarTentarDeNovo). */
export const linhaErro = (colunas, mensagem) => `<tr><td colspan="${colunas}" class="vazio"><span class="erro" role="alert">${esc(mensagem)}</span> <button class="btn-link" data-retry>Tentar de novo</button></td></tr>`;

/** Linha de lista vazia; `acao` é HTML opcional (ex.: um link para o próximo passo). */
export const linhaVazia = (colunas, texto, acao = '') => `<tr><td colspan="${colunas}" class="vazio">${esc(texto)}${acao ? `<br>${acao}` : ''}</td></tr>`;

/** Clique em `[data-retry]` dentro de `raiz` chama `recarregar`. */
export function ligarTentarDeNovo(raiz, recarregar) {
  raiz.addEventListener('click', (ev) => { if (ev.target.closest('[data-retry]')) recarregar(); });
}

/** Diálogo que só fecha quando a ação dá certo; o erro aparece dentro dele. `Voltar` fecha normal. */
export function dialogoComAcao(dlg, erroEl, acao, depois = () => {}) {
  const f = dlg.querySelector('form');
  erroEl.hidden = true;
  const vez = (dlg._vez = (dlg._vez || 0) + 1); // resposta antiga não mexe no diálogo reaberto
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== 'sim') return;
    ev.preventDefault();
    const botao = ev.submitter;
    botao.disabled = true;
    botao.setAttribute('aria-busy', 'true');
    erroEl.hidden = true;
    try {
      await acao(f);
      if (dlg._vez === vez) dlg.close();
      depois();
    } catch (e) {
      if (dlg.open && dlg._vez === vez) { erroEl.setAttribute('role', 'alert'); erroEl.textContent = e.message; erroEl.hidden = false; } else aviso(e.message, 'erro');
    } finally {
      botao.disabled = false;
      botao.removeAttribute('aria-busy');
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

/** Atualiza a tela quando o servidor avisa (tempo real) e, por garantia, a cada `intervalo` ms. Devolve a função que para tudo. */
export function atualizarSozinho(api, recarregar, intervalo = 60000) {
  let espera;
  const agendar = () => { clearTimeout(espera); espera = setTimeout(recarregar, 250); };
  const parar = api.assinar(agendar);
  const relogio = setInterval(recarregar, intervalo);
  return () => { parar(); clearInterval(relogio); clearTimeout(espera); };
}

/** Executa `fn` só depois de `ms` sem novas chamadas. */
export function esperar(fn, ms = 150) {
  let t;
  const chamar = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  chamar.cancelar = () => clearTimeout(t);
  return chamar;
}

/** Botões Todas / Expedição / Recebimento (gerados de FLUXOS); `data-f` traz o fluxo ('' = todas). */
export const filtroOperacao = () => `<nav class="filtro" aria-label="Operação">
  <button data-f="" class="ativa">Todas</button>${Object.entries(FLUXOS).map(([k, v]) => `<button data-f="${k}">${v}</button>`).join('')}
</nav>`;

/** Menus `<details class="menu-linha">` dentro de tabela com rolagem: abrem em posição fixa, sem serem cortados. */
export function ligarMenusDeLinha(raiz) {
  fecharMenusFora();
  raiz.addEventListener('toggle', (ev) => {
    const d = ev.target;
    if (!d.matches?.('.menu-linha') || !d.open) return;
    const caixa = d.querySelector('div');
    // Lê tudo antes de escrever (um só cálculo de layout).
    const r = d.querySelector('summary').getBoundingClientRect();
    const alt = caixa.offsetHeight;
    const direita = document.documentElement.clientWidth - r.right;
    // Sem espaço embaixo, abre para cima.
    const cabe = r.bottom + 4 + alt <= window.innerHeight;
    caixa.style.position = 'fixed';
    caixa.style.top = `${cabe ? r.bottom + 4 : r.top - 4 - alt}px`;
    caixa.style.right = `${direita}px`;
    const fechar = () => { d.removeAttribute('open'); window.removeEventListener('scroll', fechar, true); };
    window.addEventListener('scroll', fechar, true);
  }, true);
}

let menusLigados = false;
/** Menus suspensos fecham com Esc e com clique fora (um só ouvinte para o app todo). */
export function fecharMenusFora() {
  if (menusLigados) return;
  menusLigados = true;
  const fechar = (menos) => document.querySelectorAll('.menu-linha[open], .colunas[open]')
    .forEach((d) => { if (!d.contains(menos)) d.removeAttribute('open'); });
  document.addEventListener('click', (ev) => fechar(ev.target));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fechar(null); });
}
