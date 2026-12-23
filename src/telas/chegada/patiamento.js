// Chegada > Patiamento: chegadas e viagens em trânsito, itens recolhidos,
// com filtros, busca e exportação para Excel (sempre com todos os itens).
import { api } from '../../api.js';
import { EM_TRANSITO, FLUXOS, RASCUNHO, mostrarChegada } from '../../chegada/campos.js';
import { CAMPOS_ITEM, colunasPatio, exportarPatio, textKey } from '../../chegada/relatorio.js';
import { aviso, esc, hojeISO } from '../../util.js';
import {
  ativar, atualizarSozinho, consulta, esperar, esqueleto, filtroOperacao, ligarTentarDeNovo, linhaErro, linhaVazia, prepararFiltros, sequencia,
} from '../comum.js';
import { filtroPeriodo, repintar, tempoHtml } from './lista.js';
const num = new Intl.NumberFormat('pt-BR');
const LIMITE_TELA = 200; // a tela mostra as mais recentes; a exportação leva todas
const NUMERICAS = ['quantidade', 'chegada', 'saida'];
const OCULTAS = ['pedido', 'aclimatacao', 'saida']; // só na tela; o Excel leva todas as colunas
const FIXAS = ['viagem', 'status']; // no começo e presas na rolagem, junto do botão de itens
const COLUNAS_DA_VIAGEM = ['tipo', 'filial', 'destino', 'cavalo', 'carreta', 'viagem', 'motorista', 'telefone', 'status', 'chegada']; // o resto é do item
const chave = (v) => v.k || `${v.fluxo}-${v.id}`;
const bateItem = (item, termo) => Boolean(termo) && CAMPOS_ITEM.some((c) => textKey(item[c]).includes(termo));
const classeDoStatus = (s) => (s === 'Finalizado' ? 'liberado' : s === EM_TRANSITO ? 'transito' : 'pendente');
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
  try { sessionStorage.removeItem(`${RASCUNHO}-vinc`); sessionStorage.setItem(RASCUNHO, JSON.stringify(rascunho)); } catch { /* sem storage: a ficha abre vazia */ }
  location.hash = '#/chegada/registrar';
}
export function telaPatiamento(corpo, perfil) {
  const opera = ['balança', 'admin'].includes(perfil.papel); // Comercial e Logística só consultam
  corpo.className = 'chegada';
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo junto">
        ${filtroOperacao()}
        ${filtroPeriodo()}
        <div class="ferramentas">
          <input type="search" name="busca" aria-label="Buscar SPE, placa ou item" id="busca" placeholder="Buscar SPE, placa ou item" spellcheck="false" autocomplete="off" size="26">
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
  let chegadas = [];
  let viagens = [];
  let abertas = new Set(); // viagens com os itens à mostra
  let temMaisChegadas = false;
  let pintado = false;
  let temMaisViagens = false;
  const colunas = () => {
    const c = colunasPatio(fluxo).filter(([k]) => !OCULTAS.includes(k));
    return [...FIXAS.map((f) => c.find(([k]) => k === f)), ...c.filter(([k]) => !FIXAS.includes(k))];
  };
  const celula = (k, v) => {
    if (k === 'chegada' || k === 'saida') return mostrarChegada(v);
    if (k === 'status') return `<span class="status ${classeDoStatus(v)}">${esc(v || '')}</span>`;
    if (k === 'viagem' || k === 'cavalo' || k === 'carreta') return `<span translate="no">${esc(v ?? '')}</span>`;
    return esc(typeof v === 'number' ? num.format(v) : (v ?? ''));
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
      cols.map(([c]) => td(c, COLUNAS_DA_VIAGEM.includes(c) ? celula(c, v[c]) + (c === 'status' && v.status !== EM_TRANSITO ? tempoHtml(v) : '') : '')).join('')}
      <td>${opera && v.status === EM_TRANSITO ? `<button class="btn-link" type="button" data-chegada="${k}" aria-label="Dar chegada na viagem ${esc(nome)}">Dar chegada</button>` : ''}</td></tr>${itens}`;
  }
  const comPeriodo = () => Boolean($('#de').value || $('#ate').value);
  function desenhar() {
    const cols = colunas();
    cabecalho();
    const noPatio = chegadas.filter((l) => l.status !== 'Finalizado');
    const finalizadas = chegadas.filter((l) => l.status === 'Finalizado');
    const tem = viagens.length || chegadas.length;
    repintar($('#linhas'), tem
      ? [...noPatio, ...viagens, ...finalizadas].map((v) => linhaDaViagem(v, cols)).join('')
      : comPeriodo() ? linhaVazia(cols.length + 2, 'Nenhuma chegada nesse período.')
        : linhaVazia(cols.length + 2, 'Nenhuma viagem em trânsito nem item no Patiamento.', opera ? '<a class="btn-link" href="#/chegada/importar">Importar relatórios</a>' : ''));
    $('#resumo').textContent = `${comPeriodo() ? '' : `${num.format(viagens.length)}${temMaisViagens ? '+' : ''} em trânsito · `}${
      num.format(chegadas.length)}${temMaisChegadas ? '+' : ''} ${chegadas.length === 1 ? 'chegada' : 'chegadas'} · ${
      num.format(noPatio.length)} aguardando pátio${temMaisChegadas || temMaisViagens ? ` · mostrando as ${LIMITE_TELA} mais recentes; o Excel leva tudo` : ''}`;
    $('#exportar').disabled = !tem;
    pintado = true;
  }
  async function carregar(silencioso = false) {
    const minha = guarda.nova();
    const busca = $('#busca').value;
    const de = $('#de').value;
    const ate = $('#ate').value;
    try {
      const [t, p] = await Promise.all([
        de || ate ? { viagens: [], temMais: false } : api.chegada.transito({ fluxo, busca, limite: LIMITE_TELA }),
        api.chegada.patio({ fluxo, busca, de, ate, limite: LIMITE_TELA }),
      ]);
      if (!guarda.vale(minha)) return;
      viagens = t.viagens;
      chegadas = p.chegadas.map((c) => ({ ...c, k: `c-${c.id}` }));
      temMaisViagens = t.temMais;
      temMaisChegadas = p.temMais;
      // Item que bate com a busca abre a viagem, mesmo recolhida. Na atualização automática, fica como a pessoa deixou.
      const termo = textKey(busca);
      if (!silencioso) abertas = new Set([...abertas, ...[...viagens, ...chegadas].filter((v) => v.itens.some((i) => bateItem(i, termo))).map(chave)]);
      desenhar();
    } catch (e) {
      if (!guarda.vale(minha) || (silencioso && pintado)) return;
      pintado = false;
      $('#linhas')._html = null;
      $('#linhas').innerHTML = linhaErro(colunas().length + 2, e.message);
      $('#resumo').textContent = '';
      $('#exportar').disabled = true;
    }
  }
  const botoes = [...corpo.querySelectorAll('.filtro button')];
  botoes.forEach((b) => {
    b.onclick = () => {
      ativar(botoes, b);
      fluxo = b.dataset.f;
      carregar();
    };
  });
  ['#de', '#ate'].forEach((x) => $(x).addEventListener('change', () => carregar()));
  const buscar = esperar(() => carregar(), 300);
  $('#busca').addEventListener('input', buscar);
  ligarTentarDeNovo(corpo, () => carregar());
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
  $('#exportar').onclick = async () => {
    const botao = $('#exportar');
    botao.disabled = true;
    botao.textContent = 'Exportando…';
    try {
      const todas = await api.chegada.patioCompleto({ fluxo, busca: $('#busca').value, de: $('#de').value, ate: $('#ate').value });
      const blob = await exportarPatio(todas, fluxo);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `patiamento-${hojeISO()}${fluxo ? `-${FLUXOS[fluxo].toLowerCase()}` : ''}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { aviso(e.message, 'erro'); } finally { botao.textContent = 'Exportar Excel'; botao.disabled = !viagens.length && !chegadas.length; }
  };
  prepararFiltros(corpo);
  cabecalho();
  carregar();
  const parar = atualizarSozinho(api, () => carregar(true));
  return () => { buscar.cancelar(); parar(); };
}
