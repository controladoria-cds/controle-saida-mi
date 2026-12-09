// Tela da portaria (celular / APK): lista quem aguarda saída e registra a saída
// depois de conferir o lacre. O lacre cadastrado não aparece: o porteiro digita o
// número que vê no veículo e o sistema compara.
import { api } from '../api.js';
import { atualizarSozinho, consulta, pintar } from './comum.js';
import { icone } from '../icones.js';
import {
  aviso, dataHora, esc, formatarPlaca, hojeISO, inicioDoDia, lacreVazio, normalizarPlaca,
} from '../util.js';

export function telaPortaria(corpo) {
  corpo.className = 'portaria';
  corpo.innerHTML = `
    <div class="busca-portaria">
      <input type="search" name="busca" aria-label="Buscar" id="busca" placeholder="Buscar placa" autocapitalize="characters"
             spellcheck="false" autocomplete="off">
      <button class="btn sec" id="atualizar" title="Atualizar" aria-label="Atualizar">${icone('atualizar')}</button>
    </div>
    <h2 class="secao">Aguardando saída <span class="contador" id="n-pend" aria-live="polite">0</span></h2>
    <ul class="cards" id="pendentes" aria-label="Aguardando saída">${'<li class="vazio esqueleto" aria-hidden="true"><span></span></li>'.repeat(3)}</ul>
    <h2 class="secao">Saíram hoje <span class="contador cinza" id="n-hoje" aria-live="polite">0</span></h2>
    <ul class="cards compactos" id="saidos"></ul>

    <dialog id="dlg-saida" class="folha" aria-labelledby="t-saida">
      <form id="form-saida" autocomplete="off">
        <p class="rotulo" id="t-saida">Registrar saída</p>
        <div class="placa grande" id="saida-placa"></div>
        <p class="obs" id="saida-obs"></p>
        <p class="obs" id="saida-vazio" hidden><b>Lacre: VAZIO</b> Confirme a saída.</p>
        <label>Número do lacre no veículo
          <input name="lacre" required maxlength="40" autocapitalize="characters" spellcheck="false"
                 inputmode="text">
        </label>
        <p class="erro" role="alert" id="erro-saida" hidden></p>
        <div class="acoes">
          <button type="button" class="btn sec grande" id="voltar">Voltar</button>
          <button type="submit" class="btn ok grande">Confirmar saída</button>
        </div>
      </form>
    </dialog>`;

  const $ = consulta(corpo);
  let pendentes = [];
  let saidos = [];
  let atual = null;

  async function carregar() {
    try {
      const [p, f] = await Promise.all([
        api.listar({ status: 'pendente' }),
        api.finalizadosDesde(inicioDoDia(hojeISO())),
      ]);
      pendentes = p.slice().reverse(); // mais antigo primeiro: fila de saída
      saidos = f.filter((s) => s.status === 'liberado')
        .sort((a, b) => b.saida_em.localeCompare(a.saida_em));
      desenhar();
    } catch (e) {
      pintar($('#pendentes'), `<li class="vazio"><span class="erro" role="alert">${esc(e.message)}</span> <button class="btn-link" data-retry>Tentar de novo</button></li>`);
    }
  }

  function desenhar() {
    const termo = normalizarPlaca($('#busca').value);
    const filtrar = (l) => (termo ? l.filter((s) => s.placa.includes(termo)) : l);
    const p = filtrar(pendentes);
    const s = filtrar(saidos);
    $('#n-pend').textContent = pendentes.length;
    $('#n-hoje').textContent = saidos.length;

    pintar($('#pendentes'), p.length
      ? p.map((r) => `<li><button class="card" data-id="${r.id}">
          <span class="placa">${esc(formatarPlaca(r.placa))}</span>
          <span class="info">Cadastrado ${dataHora(r.criado_em)}${
            r._local ? ' · <span class="nao-enviado">não enviado</span>' : ''}${
            r.observacao ? `<br><span class="obs">${esc(r.observacao)}</span>` : ''}</span>
          <span class="seta">${icone('seta')}</span>
        </button></li>`).join('')
      : `<li class="vazio">${termo ? 'Nenhuma placa encontrada.' : 'Nenhum veículo aguardando saída.'}</li>`);

    pintar($('#saidos'), s.length
      ? s.map((r) => `<li class="card saiu">
          <span class="placa">${esc(formatarPlaca(r.placa))}</span>
          <span class="info">Saiu ${dataHora(r.saida_em)} · ${esc(r.saida_por_nome || '')}${
            r._local ? ' · <span class="nao-enviado">não enviado</span>' : ''}</span>
        </li>`).join('')
      : '<li class="vazio">Nenhuma saída hoje.</li>');

  }

  $('#pendentes').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-retry]')) { carregar(); return; }
    const b = ev.target.closest('[data-id]');
    if (b) abrir(pendentes.find((r) => String(r.id) === b.dataset.id));
  });

  const dlg = $('#dlg-saida');
  const form = $('#form-saida');
  const erro = $('#erro-saida');

  function abrir(r) {
    atual = r;
    $('#saida-placa').textContent = formatarPlaca(r.placa);
    $('#saida-obs').textContent = r.observacao || '';
    // Cadastro com flag VAZIO: não pede o lacre, só confirmar a saída.
    const vazio = lacreVazio(r);
    form.lacre.value = vazio ? 'VAZIO' : '';
    form.lacre.closest('label').hidden = vazio;
    $('#saida-vazio').hidden = !vazio;
    erro.hidden = true;
    dlg.returnValue = ''; dlg.showModal();
    if (!vazio) form.lacre.focus();
  }
  $('#voltar').onclick = () => dlg.close();

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const botao = form.querySelector('[type=submit]');
    botao.disabled = true; botao.textContent = 'Confirmando…'; botao.setAttribute('aria-busy', 'true'); erro.hidden = true;
    try {
      const r = await api.registrarSaida(atual.id, form.lacre.value);
      dlg.close();
      aviso(r?._naFila
        ? `Sem internet: saída de ${formatarPlaca(atual.placa)} registrada aqui; será enviada quando a rede voltar.`
        : `Saída de ${formatarPlaca(atual.placa)} registrada.`);
      $('#busca').value = '';
      await carregar();
      // o card saiu da lista: devolve o foco ao conteúdo (sem abrir o teclado, como faria #busca no celular)
      document.querySelector('main')?.focus({ preventScroll: true });
    } catch (e) {
      erro.textContent = e.message; erro.hidden = false;
      form.lacre.select();
    } finally {
      botao.disabled = false; botao.textContent = 'Confirmar saída'; botao.removeAttribute('aria-busy');
    }
  };

  $('#busca').oninput = () => {
    const v = normalizarPlaca($('#busca').value);
    if ($('#busca').value !== v) $('#busca').value = v;
    desenhar();
  };
  $('#atualizar').onclick = async () => {
    await carregar();
    aviso(api.estadoEnvio().online ? 'Lista atualizada.' : 'Sem internet: mostrando os dados salvos.');
  };

  // Atualiza sozinho (Realtime), a cada 30 s, e quando o app volta para a frente.
  const parar = atualizarSozinho(api, carregar, 30000);
  const aoVoltar = () => { if (document.visibilityState === 'visible') carregar(); };
  document.addEventListener('visibilitychange', aoVoltar);
  carregar();

  return () => {
    parar();
    document.removeEventListener('visibilitychange', aoVoltar);
  };
}
