// Chegada > Patiamento: uma linha por item da carga, com filtro, busca, escolha de colunas e exportação para Excel.
import { api } from '../../api.js';
import { FLUXOS, mostrarChegada } from '../../chegada/campos.js';
import { COLUNAS_PATIO, exportarPatio } from '../../chegada/relatorio.js';
import { aviso, esc, hojeISO } from '../../util.js';
import {
  ativar, consulta, esperar, esqueleto, filtroOperacao, ligarTentarDeNovo, linhaErro, linhaVazia, prepararFiltros, sequencia,
} from '../comum.js';

const LIMITE_TELA = 200; // a tela mostra as mais recentes; a exportação leva todas
const NUMERICAS = ['quantidade', 'dias', 'deadline', 'chegada', 'embarque'];
const OCULTAS_POR_PADRAO = ['pedido', 'codigo', 'aclimatacao']; // o Excel sempre leva todas as colunas
const CHAVE_COLUNAS = 'csmi-patio-colunas';

function colunasVisiveis() {
  try {
    const salvas = JSON.parse(localStorage.getItem(CHAVE_COLUNAS));
    if (Array.isArray(salvas)) return salvas;
  } catch { /* sem storage ou JSON ruim */ }
  return COLUNAS_PATIO.map(([k]) => k).filter((k) => !OCULTAS_POR_PADRAO.includes(k));
}

export function telaPatiamento(corpo) {
  corpo.className = 'chegada chg-patio';
  let visiveis = colunasVisiveis();
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo">
        ${filtroOperacao()}
        <div class="ferramentas">
          <input type="search" name="busca" aria-label="Buscar SPE ou placa" id="busca" placeholder="Buscar SPE ou placa…" spellcheck="false">
          <details class="colunas"><summary class="btn sec">Colunas</summary>
            <div>${COLUNAS_PATIO.map(([k, t]) => `<label class="linha-check"><input type="checkbox" value="${k}"${visiveis.includes(k) ? ' checked' : ''}> ${t}</label>`).join('')}</div>
          </details>
          <button class="btn sec" id="exportar" disabled>Exportar Excel</button>
        </div>
      </div>
      <div class="tabela-rolagem patio"><table>
        <thead id="cabecalho"></thead>
        <tbody id="linhas">${esqueleto(8)}</tbody>
      </table></div>
      <p class="rodape-lista" id="resumo"></p>
    </section>`;

  const $ = consulta(corpo);
  const guarda = sequencia();
  let fluxo = '';
  let linhas = [];
  let carregado = false;
  let temMaisAtual = false;
  const colunas = () => COLUNAS_PATIO.filter(([k]) => visiveis.includes(k));
  const celula = (k, v) => {
    if (k === 'chegada') return mostrarChegada(v);
    if (k === 'status') return `<span class="status ${v === 'Finalizado' ? 'liberado' : 'pendente'}">${esc(v || '')}</span>`;
    if (k === 'viagem' || k === 'cavalo' || k === 'carreta') return `<span translate="no">${esc(v ?? '')}</span>`;
    return esc(typeof v === 'number' ? v.toLocaleString('pt-BR') : (v ?? ''));
  };

  function cabecalho() {
    $('#cabecalho').innerHTML = `<tr>${colunas().map(([k, t]) => `<th${NUMERICAS.includes(k) ? ' class="num"' : ''}>${t}</th>`).join('')}</tr>`;
  }

  function desenhar(total, temMais) {
    const cols = colunas();
    cabecalho();
    $('#linhas').innerHTML = linhas.length
      ? linhas.map((l) => `<tr>${cols.map(([k]) => `<td${NUMERICAS.includes(k) ? ' class="num"' : ''}>${celula(k, l[k])}</td>`).join('')}</tr>`).join('')
      : linhaVazia(cols.length, 'Nenhum item no Patiamento.', '<a class="btn-link" href="#/chegada/registrar">Registrar uma chegada</a>');
    $('#resumo').textContent = `${linhas.length.toLocaleString('pt-BR')}${temMais ? '+' : ''} ${linhas.length === 1 ? 'linha' : 'linhas'} · ${
      linhas.filter((l) => l.status !== 'Finalizado').length.toLocaleString('pt-BR')} no pátio${temMais ? ` · mostrando as ${LIMITE_TELA} mais recentes; o Excel leva todas` : ''}`;
    $('#exportar').disabled = !linhas.length;
  }

  async function carregar() {
    const minha = guarda.nova();
    try {
      const r = await api.chegada.patio({ fluxo, busca: $('#busca').value, limite: LIMITE_TELA });
      if (!guarda.vale(minha)) return;
      linhas = r.linhas;
      carregado = true;
      temMaisAtual = r.temMais;
      desenhar(r.linhas.length, r.temMais);
    } catch (e) {
      if (guarda.vale(minha)) $('#linhas').innerHTML = linhaErro(colunas().length, e.message);
    }
  }

  const botoes = [...corpo.querySelectorAll('.filtro button')];
  botoes.forEach((b) => { b.onclick = () => { ativar(botoes, b); fluxo = b.dataset.f; carregar(); }; });
  const buscar = esperar(carregar, 300);
  $('#busca').addEventListener('input', buscar);
  ligarTentarDeNovo(corpo, carregar);
  $('.colunas').addEventListener('change', () => {
    visiveis = [...corpo.querySelectorAll('.colunas input:checked')].map((i) => i.value);
    try { localStorage.setItem(CHAVE_COLUNAS, JSON.stringify(visiveis)); } catch { /* ok */ }
    if (carregado) desenhar(linhas.length, temMaisAtual); else cabecalho();
  });
  $('#exportar').onclick = async () => {
    const botao = $('#exportar');
    botao.disabled = true;
    try {
      const todas = await api.chegada.patioCompleto({ fluxo, busca: $('#busca').value });
      const blob = await exportarPatio(todas);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `patiamento-${hojeISO()}${fluxo ? `-${FLUXOS[fluxo].toLowerCase()}` : ''}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { aviso(e.message, 'erro'); } finally { botao.disabled = !linhas.length; }
  };

  prepararFiltros(corpo);
  cabecalho();
  carregar();
  return () => buscar.cancelar();
}
