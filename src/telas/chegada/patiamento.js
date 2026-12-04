// Chegada > Patiamento: uma linha por item da carga, com filtro, busca e exportação para Excel.
import { api } from '../../api.js';
import { FLUXOS, mostrarChegada } from '../../chegada/campos.js';
import { COLUNAS_PATIO, exportarPatio } from '../../chegada/relatorio.js';
import { aviso, esc, hojeISO } from '../../util.js';

export function telaPatiamento(corpo) {
  corpo.className = 'chegada chg-patio';
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo">
        <nav class="filtro" aria-label="Operação">
          <button data-f="" class="ativa">Todas</button>
          <button data-f="carregamento">Expedição</button>
          <button data-f="recebimento">Recebimento</button>
        </nav>
        <div class="ferramentas">
          <input type="search" name="busca" aria-label="Buscar" id="busca" placeholder="Buscar SPE ou placa" spellcheck="false">
          <button class="btn sec" id="exportar" disabled>Exportar Excel</button>
        </div>
      </div>
      <div class="tabela-rolagem patio"><table>
        <thead><tr>${COLUNAS_PATIO.map(([k, t]) => `<th${k === 'quantidade' || k === 'dias' || k === 'deadline' ? ' class="num"' : ''}>${t}</th>`).join('')}</tr></thead>
        <tbody id="linhas"><tr class="esqueleto" aria-hidden="true"><td colspan="${COLUNAS_PATIO.length}"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="${COLUNAS_PATIO.length}"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="${COLUNAS_PATIO.length}"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="${COLUNAS_PATIO.length}"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="${COLUNAS_PATIO.length}"><span></span></td></tr></tbody>
      </table></div>
      <p class="rodape-lista" id="resumo"></p>
    </section>`;

  const $ = (s) => corpo.querySelector(s);
  let fluxo = '';
  let linhas = [];
  let timer;
  const celula = (k, v) => {
    if (k === 'chegada') return mostrarChegada(v);
    if (k === 'status') return `<span class="status ${v === 'Finalizado' ? 'liberado' : 'pendente'}">${esc(v || '')}</span>`;
    return esc(v ?? '');
  };

  async function carregar() {
    try {
      linhas = await api.chegada.patio({ fluxo, busca: $('#busca').value });
      const MAX = 200; // a tela mostra as primeiras; a exportação leva todas
      $('#linhas').innerHTML = linhas.length ? linhas.slice(0, MAX).map((l) => `<tr>${COLUNAS_PATIO.map(([k]) =>
        `<td${['quantidade', 'dias', 'deadline', 'chegada', 'embarque'].includes(k) ? ' class="num"' : ''}>${celula(k, l[k])}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${COLUNAS_PATIO.length}" class="vazio">Nenhum item no Patiamento.</td></tr>`;
      $('#resumo').textContent = `${linhas.length.toLocaleString('pt-BR')} ${linhas.length === 1 ? 'linha' : 'linhas'} · ${linhas.filter((l) => l.status !== 'Finalizado').length.toLocaleString('pt-BR')} no pátio${
        linhas.length > MAX ? ` · mostrando as ${MAX} mais recentes; o Excel leva todas` : ''}`;
      $('#exportar').disabled = !linhas.length;
    } catch (e) { $('#linhas').innerHTML = `<tr><td colspan="${COLUNAS_PATIO.length}" class="vazio"><span class="erro">${esc(e.message)}</span> <button class="btn-link" data-retry>Tentar de novo</button></td></tr>`; }
  }

  corpo.querySelectorAll('.filtro button').forEach((b) => {
    b.onclick = () => {
      corpo.querySelectorAll('.filtro button').forEach((x) => x.classList.toggle('ativa', x === b));
      fluxo = b.dataset.f; carregar();
    };
  });
  $('#busca').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(carregar, 300); });
  $('#exportar').onclick = async () => {
    const botao = $('#exportar');
    botao.disabled = true;
    try {
      const blob = await exportarPatio(linhas);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `patiamento-${hojeISO()}${fluxo ? `-${FLUXOS[fluxo].toLowerCase()}` : ''}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { aviso(e.message, 'erro'); } finally { botao.disabled = !linhas.length; }
  };
  $('#linhas').addEventListener('click', (ev) => { if (ev.target.closest('[data-retry]')) carregar(); });
  carregar();
  return () => { clearTimeout(timer); };
}
