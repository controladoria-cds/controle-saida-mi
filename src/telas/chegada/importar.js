// Chegada > Importar relatórios: Programação (Expedição), Trânsito (Recebimento) e Base Ravex (só consulta), lidos no navegador.
import { api } from '../../api.js';
import { IMPORTAVEIS } from '../../chegada/campos.js';
import { NOMES_RELATORIO, lerRelatorio } from '../../chegada/relatorio.js';
import { aviso, dataHora, esc } from '../../util.js';
import { esperar } from '../comum.js';

export function telaImportar(corpo) {
  corpo.className = 'chegada';
  corpo.innerHTML = `<div class="duas-colunas">${Object.keys(IMPORTAVEIS).map((f) => `
    <section class="cartao relatorio" data-fluxo="${f}">
      <h2>${NOMES_RELATORIO[f]}</h2>
      <p class="ativo" data-ativo><span class="esqueleto" aria-hidden="true"><span></span></span></p>
      <label class="arquivo">Novo arquivo XLSX
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
      <progress hidden max="100" value="0" aria-label="Importando relatório"></progress>
      <p class="erro" role="alert" hidden></p>
    </section>`).join('')}</div>
    <p class="nota">O novo relatório substitui o anterior na busca. Fichas registradas não mudam.</p>
    <section class="cartao relatorio consulta">
      <h2>Consultar a Base Ravex</h2>
      <label>SPE, placa ou motorista (3 letras ou mais)<input type="search" data-ravex autocomplete="off" spellcheck="false"></label>
      <div data-ravex-lista aria-live="polite"></div>
    </section>`;

  const secao = (f) => corpo.querySelector(`[data-fluxo=${f}]`);

  async function mostrarAtivos() {
    try {
      const ativos = await api.chegada.importacoes();
      for (const f of Object.keys(IMPORTAVEIS)) {
        const a = ativos.find((x) => x.fluxo === f);
        secao(f).querySelector('[data-ativo]').innerHTML = a
          ? `Ativo: <b>${esc(a.arquivo)}</b><br><small>${a.linhas} linhas${a.ignoradas ? `, ${a.ignoradas} ignoradas` : ''} · importado ${dataHora(a.criado_em)}</small>`
          : 'Nenhum relatório importado ainda.';
      }
    } catch (e) {
      for (const f of Object.keys(IMPORTAVEIS)) secao(f).querySelector('[data-ativo]').innerHTML = `<span class="erro" role="alert">${esc(e.message)}</span>`;
    }
  }

  for (const f of Object.keys(IMPORTAVEIS)) {
    const s = secao(f);
    const entrada = s.querySelector('input[type=file]');
    const barra = s.querySelector('progress');
    const erro = s.querySelector('.erro');
    entrada.addEventListener('change', async () => {
      const arq = entrada.files[0];
      if (!arq) return;
      erro.hidden = true;
      const ativo = s.querySelector('[data-ativo] b');
      if (ativo && !window.confirm(`Importar “${arq.name}”? Ele substitui o relatório ativo (${ativo.textContent}) nas buscas da ficha.`)) {
        entrada.value = '';
        return;
      }
      entrada.disabled = true;
      barra.hidden = false;
      barra.removeAttribute('value'); // indeterminado enquanto lê o arquivo
      try {
        const dados = await lerRelatorio(f, await arq.arrayBuffer());
        barra.max = Math.max(dados.grupos.length, 1);
        barra.value = 0;
        await api.chegada.importar(f, arq.name, dados, (feito) => { barra.value = feito; });
        aviso(`${NOMES_RELATORIO[f]} importado: ${dados.linhas} linhas.`);
        await mostrarAtivos();
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
      } finally {
        entrada.value = '';
        entrada.disabled = false;
        barra.hidden = true;
      }
    });
  }
  // Base Ravex: só consulta (SPE, placas, motorista, telefone, transportadora, cidade destino).
  const busca = corpo.querySelector('[data-ravex]');
  const lista = corpo.querySelector('[data-ravex-lista]');
  let seq = 0;
  const consultar = esperar(async (n, t) => {
    try {
      const grupos = await api.chegada.ravex(t);
      if (n !== seq) return;
      const linhas = grupos.flatMap((g) => g);
      lista.innerHTML = linhas.length ? `<div class="tabela-rolagem"><table><thead><tr><th>SPE</th><th>Cavalo</th><th>Carreta</th><th>Motorista</th><th>Telefone</th><th>Transportadora</th><th>Cidade destino</th></tr></thead><tbody>${
        linhas.map((r) => `<tr>${['viagem', 'cavalo', 'carreta', 'motorista', 'telefone', 'transportadora', 'destino'].map((k) => `<td>${esc(r[k] || '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="nota">Nada encontrado.</p>';
    } catch (e) {
      if (n === seq) lista.innerHTML = `<p class="erro" role="alert">${esc(e.message)}</p>`;
    }
  }, 300);
  busca.addEventListener('input', () => {
    const n = ++seq; // invalida a consulta em voo
    const t = busca.value.trim();
    if (t.length < 3) { consultar.cancelar(); lista.innerHTML = ''; return; }
    lista.innerHTML = '<p class="nota">Buscando…</p>';
    consultar(n, t);
  });
  mostrarAtivos();
  return () => consultar.cancelar();
}
