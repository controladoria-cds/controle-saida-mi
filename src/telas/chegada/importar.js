// Chegada > Importar relatórios: Programação (Expedição) e Trânsito (Recebimento), lidos no navegador.
import { api } from '../../api.js';
import { FLUXOS } from '../../chegada/campos.js';
import { NOMES_RELATORIO, lerRelatorio } from '../../chegada/relatorio.js';
import { aviso, dataHora, esc } from '../../util.js';

export function telaImportar(corpo) {
  corpo.className = 'chegada chg-importar';
  corpo.innerHTML = `<div class="duas-colunas">${Object.keys(FLUXOS).map((f) => `
    <section class="cartao relatorio" data-fluxo="${f}">
      <h3>${NOMES_RELATORIO[f]}</h3>
      <p class="ativo" data-ativo>Carregando…</p>
      <label class="arquivo">Novo arquivo XLSX
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
      <progress hidden max="100" value="0"></progress>
      <p class="erro" role="alert" hidden></p>
    </section>`).join('')}</div>
    <p class="nota">Depois de importado, o relatório novo substitui o anterior nas buscas da ficha. Fichas já registradas não mudam.</p>`;

  const secao = (f) => corpo.querySelector(`[data-fluxo=${f}]`);

  async function mostrarAtivos() {
    try {
      const ativos = await api.chegada.importacoes();
      for (const f of Object.keys(FLUXOS)) {
        const a = ativos.find((x) => x.fluxo === f);
        secao(f).querySelector('[data-ativo]').innerHTML = a
          ? `Ativo: <b>${esc(a.arquivo)}</b><br><small>${a.linhas} linhas${a.ignoradas ? `, ${a.ignoradas} ignoradas` : ''} · importado ${dataHora(a.criado_em)}</small>`
          : 'Nenhum relatório importado ainda.';
      }
    } catch (e) {
      for (const f of Object.keys(FLUXOS)) secao(f).querySelector('[data-ativo]').innerHTML = `<span class="erro" role="alert">${esc(e.message)}</span>`;
    }
  }

  for (const f of Object.keys(FLUXOS)) {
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
  mostrarAtivos();
}
