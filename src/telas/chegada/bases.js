// Chegada > Bases de viagens: tabela com busca, filtro de operação, paginação e ficha com troca de status.
import { api } from '../../api.js';
import { CAMPOS, FLUXOS, STATUS, mostrarChegada } from '../../chegada/campos.js';
import { aviso, esc, formatarPlaca } from '../../util.js';

export function telaBases(corpo) {
  corpo.className = 'chegada chg-bases';
  corpo.innerHTML = `
    <section class="cartao lista">
      <div class="lista-topo">
        <nav class="filtro" aria-label="Operação">
          <button data-f="" class="ativa">Todas</button>
          <button data-f="carregamento">Expedição</button>
          <button data-f="recebimento">Recebimento</button>
        </nav>
        <div class="ferramentas"><input type="search" name="busca" aria-label="Buscar" id="busca" placeholder="Buscar SPE ou placa" spellcheck="false"></div>
      </div>
      <div class="tabela-rolagem"><table>
        <thead><tr><th>Operação</th><th>SPE</th><th>Carreta</th><th>Cavalo</th><th>Destino</th><th>Chegada</th><th>Status</th><th><span class="so-leitor">Ações</span></th></tr></thead>
        <tbody id="linhas"><tr class="esqueleto" aria-hidden="true"><td colspan="8"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="8"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="8"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="8"><span></span></td></tr><tr class="esqueleto" aria-hidden="true"><td colspan="8"><span></span></td></tr></tbody>
      </table></div>
      <div class="paginacao"><button class="btn sec" id="ant">Anterior</button><span id="pag"></span><button class="btn sec" id="prox">Próxima</button></div>
    </section>
    <dialog id="dlg-ficha" class="cartao ficha-dlg"></dialog>`;

  const $ = (s) => corpo.querySelector(s);
  let fluxo = '';
  let pagina = 0;
  let timer;
  let temMais = false;

  const selo = (s) => `<span class="status ${s === 'Finalizado' ? 'liberado' : 'pendente'}">${esc(s || '')}</span>`;

  async function carregar() {
    try {
      const r = await api.chegada.listar({ fluxo, busca: $('#busca').value, pagina });
      temMais = r.temMais;
      $('#linhas').innerHTML = r.linhas.length ? r.linhas.map((l) => `<tr>
        <td>${FLUXOS[l.fluxo]}</td><td class="mono">${esc(l.viagem || '—')}</td>
        <td>${l.carreta ? `<span class="placa">${esc(formatarPlaca(l.carreta))}</span>` : '—'}</td>
        <td>${l.cavalo ? `<span class="placa">${esc(formatarPlaca(l.cavalo))}</span>` : '—'}</td>
        <td>${esc(l.destino || '')}</td><td class="num">${mostrarChegada(l.chegada)}</td><td>${selo(l.status)}</td>
        <td class="acoes-linha"><button class="btn-link" data-id="${l.id}" aria-label="Abrir ficha de ${esc(l.viagem || l.carreta || l.cavalo || 'chegada')}">Abrir ficha</button></td></tr>`).join('')
        : '<tr><td colspan="8" class="vazio">Nenhuma chegada encontrada.</td></tr>';
      $('#ant').disabled = pagina === 0;
      $('#prox').disabled = !temMais;
      $('#pag').textContent = `Página ${pagina + 1}`;
    } catch (e) { $('#linhas').innerHTML = `<tr><td colspan="8" class="vazio"><span class="erro">${esc(e.message)}</span> <button class="btn-link" data-retry>Tentar de novo</button></td></tr>`; }
  }

  corpo.querySelectorAll('.filtro button').forEach((b) => {
    b.onclick = () => {
      corpo.querySelectorAll('.filtro button').forEach((x) => x.classList.toggle('ativa', x === b));
      fluxo = b.dataset.f; pagina = 0; carregar();
    };
  });
  $('#busca').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { pagina = 0; carregar(); }, 300); });
  $('#ant').onclick = () => { pagina = Math.max(0, pagina - 1); carregar(); };
  $('#prox').onclick = () => { if (temMais) { pagina++; carregar(); } };
  $('#linhas').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-retry]')) { carregar(); return; }
    const b = ev.target.closest('[data-id]');
    if (b) abrirFicha(Number(b.dataset.id));
  });

  async function abrirFicha(id) {
    const dlg = $('#dlg-ficha');
    try {
      const { fluxo: fx, ficha, itens } = await api.chegada.obter(id);
      const dados = CAMPOS.filter(([n]) => ficha[n] && n !== 'status').map(([n, rot, tipo]) =>
        `<div><dt>${rot}</dt><dd>${esc(tipo === 'datetime-local' ? mostrarChegada(ficha[n]) : ficha[n])}</dd></div>`).join('');
      dlg.innerHTML = `
        <h3>${FLUXOS[fx]} · ${esc(ficha.viagem || 'sem SPE')}</h3>
        <dl class="dados">${dados}</dl>
        ${itens.length ? `<p><b>${itens.length} ${itens.length === 1 ? 'item' : 'itens'} da carga</b></p>
          <div class="tabela-rolagem"><table class="compacta"><thead><tr><th>Cód.</th><th>Item</th><th class="num">Qtd.</th><th>Embarque</th></tr></thead>
          <tbody>${itens.map((i) => `<tr><td>${esc(i.codigo)}</td><td>${esc(i.item)}</td><td class="num">${esc(i.quantidade)}</td><td>${esc(i.embarque)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <form method="dialog" class="status-form">
          <label>Status<select name="status">${STATUS.map((s) => `<option${s === ficha.status ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
          <p class="erro" id="erro-status" hidden></p>
          <div class="acoes"><button class="btn sec" value="fechar" formnovalidate>Fechar</button>
            <button class="btn" type="button" id="salvar-status">Salvar status</button></div>
        </form>`;
      dlg.querySelector('#salvar-status').onclick = async () => {
        const para = dlg.querySelector('[name=status]').value;
        const msg = dlg.querySelector('#erro-status');
        try {
          await api.chegada.mudarStatus(id, ficha.status, para);
          aviso('Status salvo.');
          dlg.close();
          carregar();
        } catch (e) { msg.textContent = e.message; msg.hidden = false; }
      };
      dlg.returnValue = ''; dlg.showModal();
    } catch (e) { aviso(e.message, 'erro'); }
  }

  carregar();
  return () => { clearTimeout(timer); };
}
