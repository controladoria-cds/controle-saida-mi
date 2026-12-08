// Chegada > Patiamento: viagens em trânsito (itens recolhidos) e uma linha por item das chegadas,
// com filtro, busca, escolha de colunas e exportação para Excel (sempre com todos os itens).
import { api } from '../../api.js';
import { EM_TRANSITO, FLUXOS, RASCUNHO, mostrarChegada } from '../../chegada/campos.js';
import { CAMPOS_ITEM, COLUNAS_PATIO, colunasPatio, exportarPatio, textKey } from '../../chegada/relatorio.js';
import { aviso, esc, hojeISO } from '../../util.js';
import {
  ativar, consulta, esperar, esqueleto, filtroOperacao, ligarTentarDeNovo, linhaErro, linhaVazia, prepararFiltros, sequencia, fecharMenusFora,
} from '../comum.js';
const LIMITE_TELA = 200; // a tela mostra as mais recentes; a exportação leva todas
const NUMERICAS = ['quantidade', 'dias', 'deadline', 'chegada', 'embarque', 'saida'];
const OCULTAS_POR_PADRAO = ['pedido', 'aclimatacao', 'saida']; // o Excel sempre leva todas as colunas
const CHAVE_COLUNAS = 'csmi-patio-colunas-2'; // v2: Código da Filial e Código Item entram por padrão
const COLUNAS_DA_VIAGEM = ['tipo', 'filial', 'destino', 'cavalo', 'carreta', 'viagem', 'status']; // o resto é do item
const chave = (v) => `${v.fluxo}-${v.id}`;
const bateItem = (item, termo) => Boolean(termo) && CAMPOS_ITEM.some((c) => textKey(item[c]).includes(termo));
const classeDoStatus = (s) => (s === 'Finalizado' ? 'liberado' : s === EM_TRANSITO ? 'transito' : 'pendente');
function colunasVisiveis() {
  try {
    const salvas = JSON.parse(localStorage.getItem(CHAVE_COLUNAS));
    if (Array.isArray(salvas)) return salvas;
  } catch { /* sem storage ou JSON ruim */ }
  return COLUNAS_PATIO.map(([k]) => k).filter((k) => !OCULTAS_POR_PADRAO.includes(k));
}
/** "Dar chegada": leva a viagem para a ficha do Registrar, que busca o relatório e preenche o resto. */
function darChegada(v) {
  const dados = { viagem: v.viagem, carreta: v.carreta, cavalo: v.cavalo, destino: v.destino, filial: v.ficha.filial };
  const rascunho = Object.fromEntries(Object.entries(dados).filter(([, x]) => x));
  try {
    const atual = JSON.parse(sessionStorage.getItem(RASCUNHO) || 'null');
    // status e chegada vêm sempre preenchidos no formulário: não contam como ficha em andamento
    const digitado = Object.entries(atual || {}).some(([k, v]) => v && k !== 'status' && k !== 'chegada');
    if (digitado && !window.confirm('Substituir a ficha em andamento no Registrar?')) return;
  } catch { /* rascunho ilegível: sobrescreve */ }
  try { sessionStorage.setItem(RASCUNHO, JSON.stringify(rascunho)); } catch { /* sem storage: a ficha abre vazia */ }
  location.hash = '#/chegada/registrar';
}
export function telaPatiamento(corpo) {
  fecharMenusFora();
  corpo.className = 'chegada chg-patio';
  let visiveis = colunasVisiveis();
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo">
        ${filtroOperacao()}
        <div class="ferramentas">
          <input type="search" name="busca" aria-label="Buscar SPE, placa ou item" id="busca" placeholder="Buscar SPE, placa ou item…" spellcheck="false" autocomplete="off">
          <details class="colunas"><summary class="btn sec">Colunas</summary>
            <div>${COLUNAS_PATIO.map(([k, t]) => `<label class="linha-check"><input type="checkbox" value="${k}"${visiveis.includes(k) ? ' checked' : ''}> <span data-titulo="${k}">${t}</span></label>`).join('')}</div>
          </details>
          <button class="btn sec" id="exportar" disabled>Exportar Excel</button>
        </div>
      </div>
      <div class="tabela-rolagem patio"><table>
        <thead id="cabecalho"></thead>
        <tbody id="linhas">${esqueleto(8)}</tbody>
      </table></div>
      <p class="rodape-lista" id="resumo" aria-live="polite"></p>
    </section>`;
  const $ = consulta(corpo);
  const guarda = sequencia();
  let fluxo = '';
  let linhas = [];
  let viagens = [];
  let abertas = new Set(); // viagens com os itens à mostra
  let carregado = false;
  let temMaisLinhas = false;
  let temMaisViagens = false;
  const colunas = () => colunasPatio(fluxo).filter(([k]) => visiveis.includes(k));
  const celula = (k, v) => {
    if (k === 'chegada' || k === 'saida') return mostrarChegada(v);
    if (k === 'status') return `<span class="status ${classeDoStatus(v)}">${esc(v || '')}</span>`;
    if (k === 'viagem' || k === 'cavalo' || k === 'carreta') return `<span translate="no">${esc(v ?? '')}</span>`;
    return esc(typeof v === 'number' ? v.toLocaleString('pt-BR') : (v ?? ''));
  };
  const td = (k, html) => `<td${NUMERICAS.includes(k) ? ' class="num"' : ''}>${html}</td>`;
  function cabecalho() {
    $('#cabecalho').innerHTML = `<tr><th><span class="so-leitor">Itens da viagem</span></th>${
      colunas().map(([k, t]) => `<th${NUMERICAS.includes(k) ? ' class="num"' : ''}>${t}</th>`).join('')}<th><span class="so-leitor">Ações</span></th></tr>`;
  }
  function linhaDaViagem(v, cols) {
    const k = chave(v);
    const nome = v.viagem || v.carreta || v.cavalo || 'sem identificação';
    const itens = v.itens.map((i) => `<tr class="item-transito" data-viagem="${k}"${abertas.has(k) ? '' : ' hidden'}><td></td>${
      cols.map(([c]) => td(c, celula(c, i[c]))).join('')}<td></td></tr>`).join('');
    return `<tr class="viagem-transito"><td><button class="alternar" type="button" data-alternar="${k}" aria-expanded="${abertas.has(k)}"
        aria-label="${v.itens.length} ${v.itens.length === 1 ? 'item' : 'itens'} da viagem ${esc(nome)}"><span class="seta" aria-hidden="true"></span>${v.itens.length}</button></td>${
      cols.map(([c]) => td(c, COLUNAS_DA_VIAGEM.includes(c) ? celula(c, v[c]) : '')).join('')}
      <td><button class="btn-link" type="button" data-chegada="${k}" aria-label="Dar chegada na viagem ${esc(nome)}">Dar chegada</button></td></tr>${itens}`;
  }
  function desenhar() {
    const cols = colunas();
    cabecalho();
    $('#linhas').innerHTML = viagens.length || linhas.length
      ? viagens.map((v) => linhaDaViagem(v, cols)).join('') + linhas.map((l) => `<tr><td></td>${cols.map(([k]) => td(k, celula(k, l[k]))).join('')}<td></td></tr>`).join('')
      : linhaVazia(cols.length + 2, 'Nenhuma viagem em trânsito nem item no Patiamento.', '<a class="btn-link" href="#/chegada/importar">Importar relatórios</a>');
    const aguardando = linhas.filter((l) => l.status !== 'Finalizado').length;
    $('#resumo').textContent = `${viagens.length.toLocaleString('pt-BR')}${temMaisViagens ? '+' : ''} em trânsito · ${
      linhas.length.toLocaleString('pt-BR')}${temMaisLinhas ? '+' : ''} ${linhas.length === 1 ? 'linha' : 'linhas'} de chegadas · ${
      aguardando.toLocaleString('pt-BR')} aguardando pátio${temMaisLinhas || temMaisViagens ? ` · mostrando as ${LIMITE_TELA} mais recentes; o Excel leva tudo` : ''}`;
    $('#exportar').disabled = !viagens.length && !linhas.length;
  }
  async function carregar() {
    const minha = guarda.nova();
    const busca = $('#busca').value;
    try {
      const [t, p] = await Promise.all([
        api.chegada.transito({ fluxo, busca, limite: LIMITE_TELA }),
        api.chegada.patio({ fluxo, busca, limite: LIMITE_TELA }),
      ]);
      if (!guarda.vale(minha)) return;
      viagens = t.viagens;
      linhas = p.linhas;
      temMaisViagens = t.temMais;
      temMaisLinhas = p.temMais;
      // Item que bate com a busca abre a viagem, mesmo recolhida.
      const termo = textKey(busca);
      abertas = new Set([...abertas, ...viagens.filter((v) => v.itens.some((i) => bateItem(i, termo))).map(chave)]);
      carregado = true;
      desenhar();
    } catch (e) {
      if (guarda.vale(minha)) {
        $('#linhas').innerHTML = linhaErro(colunas().length + 2, e.message);
        $('#resumo').textContent = '';
        $('#exportar').disabled = true;
      }
    }
  }
  const botoes = [...corpo.querySelectorAll('.filtro button')];
  botoes.forEach((b) => {
    b.onclick = () => {
      ativar(botoes, b);
      fluxo = b.dataset.f;
      colunasPatio(fluxo).forEach(([k, t]) => { const el = corpo.querySelector(`[data-titulo="${k}"]`); if (el) el.textContent = t; });
      carregar();
    };
  });
  const buscar = esperar(carregar, 300);
  $('#busca').addEventListener('input', buscar);
  ligarTentarDeNovo(corpo, carregar);
  $('#linhas').addEventListener('click', (ev) => {
    const alternar = ev.target.closest('[data-alternar]');
    if (alternar) {
      const k = alternar.dataset.alternar;
      const abrir = !abertas.has(k);
      if (abrir) abertas.add(k); else abertas.delete(k);
      alternar.setAttribute('aria-expanded', String(abrir));
      corpo.querySelectorAll(`tr[data-viagem="${k}"]`).forEach((tr) => { tr.hidden = !abrir; });
      return;
    }
    const chegada = ev.target.closest('[data-chegada]');
    if (chegada) darChegada(viagens.find((v) => chave(v) === chegada.dataset.chegada));
  });
  $('.colunas').addEventListener('change', () => {
    visiveis = [...corpo.querySelectorAll('.colunas input:checked')].map((i) => i.value);
    try { localStorage.setItem(CHAVE_COLUNAS, JSON.stringify(visiveis)); } catch { /* ok */ }
    if (carregado) desenhar(); else cabecalho();
  });
  $('#exportar').onclick = async () => {
    const botao = $('#exportar');
    botao.disabled = true;
    botao.textContent = 'Exportando…';
    try {
      const todas = await api.chegada.patioCompleto({ fluxo, busca: $('#busca').value });
      const blob = await exportarPatio(todas, fluxo);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `patiamento-${hojeISO()}${fluxo ? `-${FLUXOS[fluxo].toLowerCase()}` : ''}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { aviso(e.message, 'erro'); } finally { botao.textContent = 'Exportar Excel'; botao.disabled = !viagens.length && !linhas.length; }
  };
  prepararFiltros(corpo);
  cabecalho();
  carregar();
  return () => buscar.cancelar();
}
