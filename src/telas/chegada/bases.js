// Chegada > Bases de viagens: tabela com busca, filtros, paginação e ficha (troca de status e edição).
import { api } from '../../api.js';
import {
  CAMPOS, FLUXOS, GRUPOS, STATUS, formatarCpf, formatarTelefone, mostrarChegada, normalizarFicha,
} from '../../chegada/campos.js';
import { avisoWms, emLancamento, lancarNoWms, wmsDisponivel } from '../../chegada/wms.js';
import { aviso, esc, formatarPlaca } from '../../util.js';
import {
  ativar, atualizarSozinho, consulta, dialogoComAcao, esperar, esqueleto, filtroOperacao, ligarTentarDeNovo, linhaErro, linhaVazia, prepararFiltros, sequencia,
} from '../comum.js';
import { filtroPeriodo, repintar, tempoHtml } from './lista.js';
import { campoHtml } from './registrar.js';

const COLUNAS = 9;

export function telaBases(corpo, perfil) {
  corpo.className = 'chegada';
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo">
        ${filtroOperacao()}
        ${filtroPeriodo()}
        <div class="ferramentas"><input type="search" name="busca" aria-label="Buscar SPE ou placa" id="busca" placeholder="Buscar SPE ou placa" spellcheck="false" autocomplete="off"></div>
      </div>
      <div class="tabela-rolagem"><table>
        <thead><tr><th>Operação</th><th>SPE</th><th>Carreta</th><th>Cavalo</th><th>Destino</th><th>Chegada</th><th>Status</th><th>WMS</th><th><span class="so-leitor">Ações</span></th></tr></thead>
        <tbody id="linhas">${esqueleto(COLUNAS)}</tbody>
      </table></div>
      <div class="paginacao"><button class="btn sec" id="ant">Anterior</button><span id="pag"></span><button class="btn sec" id="prox">Próxima</button></div>
    </section>
    <dialog id="dlg-ficha" class="cartao ficha-dlg" aria-labelledby="ficha-titulo"></dialog>`;

  const $ = consulta(corpo);
  const guarda = sequencia();
  let fluxo = '';
  let pagina = 0;
  let temMais = false;

  const selo = (s) => `<span class="status ${s === 'Finalizado' ? 'liberado' : 'pendente'}">${esc(s || '')}</span>`;

  // Etiqueta só no erro; o resto é texto, para não ter duas etiquetas por linha.
  const seloWms = (s) => (s === 'Erro' ? '<span class="status cancelado">Erro</span>' : `<small>${esc(s || 'Não lançado')}</small>`);

  let pintado = false; // já há lista na tela: falha da atualização automática não a apaga
  async function carregar(silencioso = false) {
    const minha = guarda.nova();
    try {
      const r = await api.chegada.listar({ fluxo, busca: $('#busca').value, de: $('#de').value, ate: $('#ate').value, pagina });
      if (!guarda.vale(minha)) return;
      temMais = r.temMais;
      const vazio = fluxo || $('#busca').value || $('#de').value || $('#ate').value
        ? linhaVazia(COLUNAS, 'Nenhuma chegada encontrada com esse filtro.')
        : linhaVazia(COLUNAS, 'Nenhuma chegada registrada ainda.', '<a class="btn-link" href="#/chegada/registrar">Registrar uma chegada</a>');
      repintar($('#linhas'), r.linhas.length ? r.linhas.map((l0) => { const l = l0.status === 'Finalizado' ? { ...l0, wms: 'Lançada' } : l0; // Finalizado = já lançada: sem Erro nem Tentar de novo
        return `<tr>
        <td>${esc(FLUXOS[l.fluxo])}</td><td class="mono" translate="no">${esc(l.viagem || '—')}</td>
        <td>${l.carreta ? `<span class="placa" translate="no">${esc(formatarPlaca(l.carreta))}</span>` : '—'}</td>
        <td>${l.cavalo ? `<span class="placa" translate="no">${esc(formatarPlaca(l.cavalo))}</span>` : '—'}</td>
        <td>${esc(l.destino || '')}</td><td class="num">${mostrarChegada(l.chegada)}</td><td>${selo(l.status)}${tempoHtml(l)}</td>
        <td>${seloWms(l.wms)}${l.wms !== 'Lançada' && wmsDisponivel() && !emLancamento(l.id) ? ` <button class="btn-link" data-wms="${esc(l.id)}">${l.wms === 'Erro' ? 'Tentar de novo' : 'Lançar no WMS'}</button>` : ''}</td>
        <td class="acoes-linha"><button class="btn-link" data-id="${esc(l.id)}" aria-label="Abrir ficha de ${esc(l.viagem || l.carreta || l.cavalo || 'chegada')}">Abrir ficha</button></td></tr>`; }).join('')
        : vazio);
      pintado = true;
      $('#ant').disabled = pagina === 0;
      $('#prox').disabled = !temMais;
      $('#pag').textContent = `Página ${pagina + 1}`;
    } catch (e) {
      if (!guarda.vale(minha) || (silencioso && pintado)) return;
      pintado = false;
      $('#linhas')._html = null;
      $('#linhas').innerHTML = linhaErro(COLUNAS, e.message);
    }
  }

  const botoes = [...corpo.querySelectorAll('.filtro button')];
  botoes.forEach((b) => {
    b.onclick = () => { ativar(botoes, b); fluxo = b.dataset.f; pagina = 0; carregar(); };
  });
  const buscar = esperar(() => { pagina = 0; carregar(); }, 300);
  $('#busca').addEventListener('input', buscar);
  ['#de', '#ate'].forEach((s) => $(s).addEventListener('change', () => { pagina = 0; carregar(); }));
  $('#ant').onclick = () => { pagina = Math.max(0, pagina - 1); carregar(); };
  $('#prox').onclick = () => { if (temMais) { pagina++; carregar(); } };
  ligarTentarDeNovo(corpo, () => carregar());
  $('#linhas').addEventListener('click', async (ev) => {
    const w = ev.target.closest('[data-wms]');
    if (w) {
      w.disabled = true;
      try {
        const { fluxo: fx, ficha } = await api.chegada.obter(Number(w.dataset.wms));
        let r = await lancarNoWms(Number(w.dataset.wms), fx, ficha);
        if (!r.ok && r.incerto && window.confirm(`${r.msg}\n\nVocê conferiu no WMS que a chegada NÃO entrou e quer lançar de novo?`)) {
          r = await lancarNoWms(Number(w.dataset.wms), fx, ficha, { forcar: true });
        }
        avisoWms(r);
      } catch (e) { aviso(e.message, 'erro'); }
      carregar();
      return;
    }
    const b = ev.target.closest('[data-id]');
    if (b) abrirFicha(Number(b.dataset.id)); // a demonstração compara o id como número
  });

  function editarFicha(id, fx, ficha) {
    const dlg = $('#dlg-ficha');
    dlg.innerHTML = `
      <h3 id="ficha-titulo">Editar ficha · ${esc(FLUXOS[fx])}</h3>
      <form method="dialog" class="ficha" autocomplete="off" novalidate>
        ${GRUPOS.map(([titulo, campos]) => `<section class="grupo"><h3>${titulo}</h3><div class="grade">${
    campos.filter(([n]) => n !== 'status').map(campoHtml).join('')}</div></section>`).join('')}
        <p class="erro" id="erro-edicao" role="alert" hidden></p>
        <div class="acoes"><button class="btn" value="sim">Salvar ficha</button>
          <button class="btn sec" type="button" id="cancelar-edicao">Cancelar</button></div>
      </form>`;
    const form = dlg.querySelector('form');
    for (const [n] of CAMPOS) {
      const el = form.elements[n];
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = ficha[n] === 'X'; else el.value = ficha[n] || '';
    }
    const ast = dlg.querySelector('#ast-lacre');
    if (ast) ast.hidden = fx !== 'recebimento';
    form.elements.cpf.addEventListener('input', (ev) => { ev.target.value = formatarCpf(ev.target.value); });
    form.elements.telefone.addEventListener('input', (ev) => { ev.target.value = formatarTelefone(ev.target.value); });
    dlg.querySelector('#cancelar-edicao').onclick = () => abrirFicha(id);
    dialogoComAcao(dlg, dlg.querySelector('#erro-edicao'), async () => {
      const dados = Object.fromEntries([...new FormData(form)]);
      const { ficha: nova, erro } = normalizarFicha({ ...dados, chegada: dados.chegada || ficha.chegada }, fx);
      if (erro) throw new Error(erro);
      delete nova.status; // o status só muda pelo campo próprio
      await api.chegada.editar(Number(id), nova);
      aviso('Ficha salva.');
    }, carregar);
    form.elements.viagem.focus();
  }

  async function abrirFicha(id) {
    const dlg = $('#dlg-ficha');
    try {
      const { fluxo: fx, ficha, itens } = await api.chegada.obter(id);
      const dados = CAMPOS.filter(([n]) => ficha[n] && n !== 'status').map(([n, rot, tipo]) =>
        `<div><dt>${rot}</dt><dd>${esc(tipo === 'datetime-local' ? mostrarChegada(ficha[n]) : ficha[n])}</dd></div>`).join('')
        + (ficha.saida ? `<div><dt>Data de saída</dt><dd>${esc(mostrarChegada(ficha.saida))}</dd></div>` : '')
        + (tempoHtml(ficha) ? `<div><dt>Tempo de pátio</dt><dd>${tempoHtml(ficha)}</dd></div>` : '');
      dlg.innerHTML = `
        <h3 id="ficha-titulo" tabindex="-1" autofocus>${esc(FLUXOS[fx])} · ${esc(ficha.viagem || 'sem SPE')}</h3>
        <dl class="dados">${dados}</dl>
        <p><button class="btn sec" type="button" id="editar-ficha">Editar ficha</button></p>
        ${itens.length ? `<p><b>${itens.length} ${itens.length === 1 ? 'item' : 'itens'} da carga</b></p>
          <div class="tabela-rolagem"><table class="compacta"><thead><tr><th>Cód.</th><th>Item</th><th class="num">Qtd.</th><th>Embarque</th></tr></thead>
          <tbody>${itens.map((i) => `<tr><td>${esc(i.codigo)}</td><td>${esc(i.item)}</td><td class="num">${esc(i.quantidade)}</td><td>${esc(i.embarque)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <form method="dialog" class="status-form">
          <label>Status<select name="status">${STATUS.map((s) => `<option${s === ficha.status ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
          <p class="erro" id="erro-status" role="alert" hidden></p>
          <div class="acoes"><button class="btn" value="sim">Salvar status</button>
            <button class="btn sec" value="nao" formnovalidate>Fechar</button></div>
          ${perfil?.pode_apagar_historico ? '<p><button class="btn-link" type="button" id="apagar-chegada">Apagar esta chegada</button></p>' : ''}
        </form>`;
      dlg.querySelector('#editar-ficha').onclick = () => editarFicha(id, fx, ficha);
      const apagar = dlg.querySelector('#apagar-chegada');
      if (apagar) {
        apagar.onclick = async () => {
          if (!window.confirm(`Apagar a chegada ${ficha.viagem || ficha.carreta || ficha.cavalo || ''}? Não tem volta.`)) return;
          apagar.disabled = true;
          try { await api.chegada.apagar(id); dlg.close(); aviso('Chegada apagada.'); carregar(); } catch (e) { apagar.disabled = false; aviso(e.message, 'erro'); }
        };
      }
      dialogoComAcao(dlg, dlg.querySelector('#erro-status'), async (f) => {
        await api.chegada.mudarStatus(id, ficha.status, f.status.value);
        aviso('Status salvo.');
      }, carregar);
    } catch (e) { aviso(e.message, 'erro'); }
  }

  prepararFiltros(corpo);
  carregar();
  const parar = atualizarSozinho(api, () => carregar(true));
  return () => { buscar.cancelar(); parar(); };
}
