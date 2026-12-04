// Tela da balança (PC): cadastra PLACA + LACRE e acompanha as saídas.
import { api } from '../api.js';
import {
  ativar, consulta, dialogoComAcao, atualizarSozinho, esperar, linhaErro, linhaVazia, prepararFiltros, sequencia,
} from './comum.js';
import {
  aviso, dataHora, esc, formatarPlaca, hojeISO, inicioDoDia, normalizarPlaca, placaValida, validarMotivo,
} from '../util.js';

const ROTULO = { pendente: 'Aguardando saída', liberado: 'Saiu', cancelado: 'Cancelado' };

export function telaBalanca(corpo, perfil = {}) {
  corpo.className = 'balanca';
  corpo.innerHTML = `
    <section class="cartao cadastro">
      <h2>Nova saída</h2>
      <form id="form-nova" autocomplete="off">
        <label>Placa
          <input name="placa" required maxlength="8" placeholder="ABC1D23" class="campo-placa"
                 autocapitalize="characters" spellcheck="false">
        </label>
        <label>Lacre
          <input name="lacre" required maxlength="40" placeholder="Número do lacre" spellcheck="false">
        </label>
        <label class="linha-check"><input type="checkbox" id="lacre-vazio"> VAZIO</label>
        <label>Observação <small>(opcional)</small>
          <textarea name="observacao" rows="2" maxlength="200" placeholder="Motorista, destino, nota…"></textarea>
        </label>
        <p class="erro" role="alert" id="erro-nova" hidden></p>
        <button class="btn grande" type="submit">Cadastrar saída</button>
      </form>
    </section>

    <section class="painel">
      <div class="indicadores">
        <button type="button" class="ind pendente" data-c="pendente" aria-pressed="true"><span>Aguardando saída</span><b id="n-pend">–</b></button>
        <button type="button" class="ind liberado" data-c="liberado" aria-pressed="false"><span>Saíram hoje</span><b id="n-lib">–</b></button>
        <button type="button" class="ind cancelado" data-c="cancelado" aria-pressed="false"><span>Cancelados hoje</span><b id="n-canc">–</b></button>
      </div>

      <div class="cartao lista">
        <div class="lista-topo">
          <nav class="filtro">
            <button data-f="pendente" class="ativa">Aguardando saída</button>
            <button data-f="historico">Histórico</button>
          </nav>
          <nav class="filtro" id="sub" hidden>
            <button data-s="" class="ativa">Todos</button>
            <button data-s="liberado">Saíram</button>
            <button data-s="cancelado">Cancelados</button>
          </nav>
          <div class="ferramentas">
            <input type="search" name="busca" aria-label="Buscar" id="busca" placeholder="Buscar placa ou lacre" spellcheck="false">
            <span class="periodo" hidden>
              <label>De <input type="date" id="de" value="${hojeISO()}" max="${hojeISO()}"></label>
              <label>Até <input type="date" id="ate" value="${hojeISO()}" max="${hojeISO()}"></label>
            </span>
            ${perfil.pode_apagar_historico
    ? '<button class="btn-link perigo" id="apagar-historico" type="button">Apagar histórico</button>' : ''}
          </div>
        </div>
        <div class="tabela-rolagem">
          <table id="tab-saidas" class="so-pendentes">
            <thead><tr>
              <th>Placa</th><th>Lacre</th><th>Observação</th><th>Cadastro</th>
              <th class="col-hist">Status</th><th class="col-hist">Saída / cancelamento</th><th><span class="so-leitor">Ações</span></th>
            </tr></thead>
            <tbody id="linhas"><tr><td colspan="7" class="vazio">Carregando…</td></tr></tbody>
          </table>
        </div>
      </div>
    </section>

    <dialog id="dlg-cancelar" class="cartao">
      <form method="dialog">
        <h3>Cancelar saída <span id="canc-placa"></span>?</h3>
        <label>Motivo do cancelamento
          <input name="motivo" maxlength="200" placeholder="Ex.: veículo voltou, lacre trocado…"></label>
        <p class="erro" role="alert" id="erro-canc" hidden></p>
        <div class="acoes">
          <button class="btn perigo" value="sim">Cancelar este veículo</button>
          <button class="btn sec" value="nao" formnovalidate>Voltar</button>
        </div>
      </form>
    </dialog>

    <dialog id="dlg-apagar" class="cartao">
      <form method="dialog">
        <h3>Apagar histórico?</h3>
        <p>Apaga do sistema todas as saídas já liberadas e canceladas, no site e no app.
          <b>Não tem volta.</b> Os logins continuam.</p>
        <label class="linha-check"><input type="checkbox" name="pendentes">
          Apagar também os que estão aguardando saída</label>
        <label>Para confirmar, digite <b>APAGAR</b>
          <input name="confirmacao" autocomplete="off" spellcheck="false" autocapitalize="characters"></label>
        <p class="erro" role="alert" id="erro-apagar" hidden></p>
        <div class="acoes">
          <button class="btn perigo" value="sim">Apagar histórico</button>
          <button class="btn sec" value="nao" formnovalidate>Voltar</button>
        </div>
      </form>
    </dialog>`;

  const $ = consulta(corpo);
  const guarda = sequencia();
  const form = $('#form-nova');
  const erro = $('#erro-nova');
  let filtro = 'pendente';
  let statusH = '';
  let registros = [];
  let limitado = false; // a consulta bateu no teto de 500 linhas

  // Placa: só letras/números, maiúsculas, enquanto digita.
  form.placa.addEventListener('input', () => {
    const p = normalizarPlaca(form.placa.value).slice(0, 7);
    if (form.placa.value !== p) form.placa.value = p;
    form.placa.classList.toggle('invalida', p.length === 7 && !placaValida(p));
  });

  // Flag VAZIO: grava o lacre "VAZIO" e trava o campo; a portaria só confirma a saída.
  const vazio = $('#lacre-vazio');
  const aplicarVazio = () => {
    if (vazio.checked) form.lacre.value = 'VAZIO';
    else if (form.lacre.readOnly) form.lacre.value = '';
    form.lacre.readOnly = vazio.checked;
  };
  vazio.onchange = aplicarVazio;
  form.addEventListener('reset', () => setTimeout(aplicarVazio));

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    erro.hidden = true;
    const botao = form.querySelector('button');
    botao.disabled = true;
    try {
      const novo = await api.criar({
        placa: form.placa.value, lacre: form.lacre.value, observacao: form.observacao.value,
      });
      aviso(novo._naFila
        ? `Sem internet: ${formatarPlaca(novo.placa)} ficou guardada e será enviada quando a rede voltar.`
        : `Saída de ${formatarPlaca(novo.placa)} cadastrada.`);
      form.reset();
      form.placa.focus();
      carregar();
    } catch (e) {
      erro.textContent = e.message; erro.hidden = false;
    } finally {
      botao.disabled = false;
    }
  };

  // Visão: aba (aguardando | histórico) + status do histórico. Os cards escolhem as duas de uma vez.
  function mostrar(novaAba, novoStatus = '', hoje = false) {
    filtro = novaAba; statusH = novoStatus;
    if (hoje) $('#de').value = $('#ate').value = hojeISO();
    const abas = [...corpo.querySelectorAll('nav.filtro:not(#sub) button')];
    ativar(abas, abas.find((x) => x.dataset.f === filtro));
    const subs = [...corpo.querySelectorAll('#sub button')];
    ativar(subs, subs.find((x) => x.dataset.s === statusH));
    $('#tab-saidas').classList.toggle('so-pendentes', filtro === 'pendente');
    corpo.querySelector('.periodo').hidden = $('#sub').hidden = filtro !== 'historico';
    const card = filtro === 'pendente' ? 'pendente' : (statusH && $('#de').value === hojeISO() && $('#ate').value === hojeISO() ? statusH : '');
    corpo.querySelectorAll('.ind').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.c === card)));
    carregar();
  }
  corpo.querySelectorAll('nav.filtro:not(#sub) button').forEach((b) => { b.onclick = () => mostrar(b.dataset.f); });
  corpo.querySelectorAll('#sub button').forEach((b) => { b.onclick = () => mostrar('historico', b.dataset.s); });
  corpo.querySelectorAll('.ind').forEach((b) => {
    b.onclick = () => (b.dataset.c === 'pendente' ? mostrar('pendente') : mostrar('historico', b.dataset.c, true));
  });
  const dataMudou = () => {
    const de = $('#de'); const ate = $('#ate');
    if (de.value && ate.value && de.value > ate.value) (document.activeElement === de ? ate : de).value = document.activeElement.value;
    mostrar('historico', statusH);
  };
  $('#de').onchange = $('#ate').onchange = dataMudou;
  const filtrarBusca = esperar(() => desenhar());
  $('#busca').oninput = filtrarBusca;
  $('#linhas').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-retry]')) { carregar(); return; }
    const b = ev.target.closest('[data-cancelar]');
    if (b) pedirCancelamento(registros.find((s) => String(s.id) === b.dataset.cancelar));
  });

  async function carregar() {
    const minha = guarda.nova();
    try {
      const hoje = inicioDoDia(hojeISO());
      const [pend, finalizadosHoje] = await Promise.all([
        api.listar({ status: 'pendente' }),
        api.finalizadosDesde(hoje),
      ]);
      if (!guarda.vale(minha)) return;
      // api.listar traz no máximo 500: acima disso a conta mostra "500+" e a lista avisa.
      const LIMITE = 500;
      $('#n-pend').textContent = pend.length >= LIMITE ? `${LIMITE}+` : pend.length;
      $('#n-lib').textContent = finalizadosHoje.filter((s) => s.status === 'liberado' && s.saida_em >= hoje).length;
      $('#n-canc').textContent = finalizadosHoje.filter((s) => s.status === 'cancelado' && s.cancelado_em >= hoje).length;

      if (filtro === 'pendente') {
        registros = pend;
      } else {
        const de = $('#de').value || hojeISO();
        const ini = inicioDoDia(de);
        const fim = new Date(new Date(inicioDoDia($('#ate').value || de)).getTime() + 86400000).toISOString();
        if (statusH) { // saída/cancelamento dentro do período, mesmo cadastrado antes
          const campo = statusH === 'liberado' ? 'saida_em' : 'cancelado_em';
          registros = (await api.finalizadosDesde(ini)).filter((x) => x.status === statusH && x[campo] >= ini && x[campo] < fim);
        } else {
          registros = await api.listar({ desde: ini, ate: fim });
        }
      }
      if (!guarda.vale(minha)) return;
      limitado = registros.length >= LIMITE;
      desenhar();
    } catch (e) {
      if (guarda.vale(minha)) $('#linhas').innerHTML = linhaErro(7, e.message);
    }
  }

  function desenhar() {
    const termo = normalizarPlaca($('#busca').value);
    const lista = termo
      ? registros.filter((s) => s.placa.includes(termo) || normalizarPlaca(s.lacre).includes(termo))
      : registros;
    if (!lista.length) {
      $('#linhas').innerHTML = linhaVazia(7, filtro === 'pendente' ? 'Nenhum veículo aguardando saída.' : 'Nenhum registro neste período.');
      return;
    }
    $('#linhas').innerHTML = lista.map((s) => {
      const fim = s.status === 'liberado'
        ? `${dataHora(s.saida_em)} · ${esc(s.saida_por_nome || '')}`
        : s.status === 'cancelado'
          ? `${dataHora(s.cancelado_em)} · ${esc(s.cancelado_por_nome || '')}${
            s.motivo_cancelamento ? `<br><small>${esc(s.motivo_cancelamento)}</small>` : ''}`
          : '';
      return `<tr>
        <td><span class="placa">${esc(formatarPlaca(s.placa))}</span>${
          s._local ? '<br><small class="nao-enviado" title="Feito sem internet; será enviado quando a rede voltar">não enviado</small>' : ''}</td>
        <td class="mono">${esc(s.lacre)}</td>
        <td class="obs">${esc(s.observacao || '')}</td>
        <td>${dataHora(s.criado_em)}<br><small>${esc(s.criado_por_nome || '')}</small></td>
        <td class="col-hist"><span class="status ${esc(s.status)}">${esc(ROTULO[s.status])}</span></td>
        <td class="col-hist">${fim}</td>
        <td>${s.status === 'pendente'
          ? `<button class="btn-link perigo" data-cancelar="${esc(s.id)}" aria-label="Cancelar saída de ${esc(formatarPlaca(s.placa))}">Cancelar</button>` : ''}</td>
      </tr>`;
    }).join('');
    if (limitado) {
      $('#linhas').insertAdjacentHTML('beforeend', '<tr><td colspan="7" class="vazio">Mostrando os 500 registros mais recentes. Refine o período para ver os demais.</td></tr>');
    }
  }

  function pedirCancelamento(s) {
    const dlg = $('#dlg-cancelar');
    $('#canc-placa').textContent = formatarPlaca(s.placa);
    const formCanc = dlg.querySelector('form');
    const erroCanc = $('#erro-canc');
    formCanc.motivo.value = '';
    erroCanc.hidden = true;
    // Motivo obrigatório: sem ele, o diálogo não fecha.
    formCanc.onsubmit = (ev) => {
      if (ev.submitter?.value !== 'sim') return;
      try { validarMotivo(formCanc.motivo.value); } catch (e) {
        ev.preventDefault();
        erroCanc.textContent = e.message; erroCanc.hidden = false;
        formCanc.motivo.focus();
      }
    };
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'sim') return;
      try {
        const r = await api.cancelar(s.id, dlg.querySelector('[name=motivo]').value.trim());
        aviso(r?._naFila
          ? `Sem internet: cancelamento de ${formatarPlaca(s.placa)} guardado; será enviado quando a rede voltar.`
          : `Saída de ${formatarPlaca(s.placa)} cancelada.`);
        carregar();
      } catch (e) { aviso(e.message, 'erro'); }
    };
    dlg.returnValue = ''; dlg.showModal();
  }

  // Só aparece para login com perfis.pode_apagar_historico (ligado por SQL, ver schema.sql).
  const botaoApagar = $('#apagar-historico');
  if (botaoApagar) {
    const dlgA = $('#dlg-apagar');
    const formA = dlgA.querySelector('form');
    const erroA = $('#erro-apagar');
    botaoApagar.onclick = () => {
      formA.reset();
      dialogoComAcao(dlgA, erroA, async () => {
        if (formA.confirmacao.value.trim().toUpperCase() !== 'APAGAR') throw new Error('Digite APAGAR para confirmar.');
        const n = await api.apagarHistorico({ incluirPendentes: formA.pendentes.checked });
        aviso(n === 1 ? '1 registro apagado.' : `${n} registros apagados.`);
      }, carregar);
      formA.confirmacao.focus();
    };
  }

  // Atualiza sozinho quando a portaria libera (tempo real) e a cada 60 s como garantia.
  const parar = atualizarSozinho(api, carregar);
  carregar();
  form.placa.focus();

  prepararFiltros(corpo);
  return () => { parar(); filtrarBusca.cancelar(); };
}
