// Chegada > Registrar: ficha do veículo, com busca automática nos relatórios importados.
import { api } from '../../api.js';
import { CAMPOS, FLUXOS, GRUPOS, agoraLocal, normalizarFicha } from '../../chegada/campos.js';
import { aviso, esc } from '../../util.js';

const campoHtml = ([nome, rotulo, tipo]) => {
  const id = `f-${nome}`;
  if (Array.isArray(tipo)) {
    return `<label for="${id}">${rotulo}<select id="${id}" name="${nome}">${
      tipo.map((o) => `<option>${o}</option>`).join('')}</select></label>`;
  }
  if (tipo === 'checkbox') {
    return `<label class="linha-check" for="${id}"><input id="${id}" type="checkbox" name="${nome}" value="X"> ${rotulo}</label>`;
  }
  if (tipo === 'textarea') return `<label for="${id}" class="larga">${rotulo}<textarea id="${id}" name="${nome}" rows="2" maxlength="2000"></textarea></label>`;
  const extra = nome === 'carreta' || nome === 'cavalo' ? ' class="campo-placa-chegada" autocapitalize="characters"' : '';
  return `<label for="${id}">${rotulo}<input id="${id}" name="${nome}" type="${tipo}" maxlength="150" spellcheck="false" autocomplete="off"${extra}></label>`;
};

export function telaRegistrar(corpo) {
  corpo.className = 'chegada chg-registrar';
  corpo.innerHTML = `
    <form id="ficha" class="ficha" autocomplete="off" novalidate>
      <fieldset class="fluxo">
        <legend>Operação</legend>
        ${Object.entries(FLUXOS).map(([k, v], i) => `<label class="opcao"><input type="radio" name="fluxo" value="${k}"${i ? '' : ' checked'}><span>${v}</span></label>`).join('')}
      </fieldset>
      ${GRUPOS.map(([titulo, campos], i) => {
    const interno = `<div class="grade">${campos.map(campoHtml).join('')}</div>`;
    const abrir = i < 3;
    const bloco = abrir ? `<section class="grupo"><h3>${titulo}</h3>${interno}</section>`
      : `<details class="grupo"><summary>${titulo}</summary>${interno}</details>`;
    // O resultado da busca fica logo abaixo da identificação do veículo.
    return i === 0 ? `${bloco}<div id="busca-resultado" class="busca-resultado" aria-live="polite" hidden></div>` : bloco;
  }).join('')}
      <p class="erro" id="erro-ficha" hidden></p>
      <div class="rodape-acoes">
        <button class="btn sec" type="button" id="limpar">Limpar</button>
        <button class="btn" type="submit" id="registrar">Registrar chegada</button>
      </div>
    </form>
    <dialog id="dlg-outra" class="cartao">
      <form method="dialog">
        <h3>Já existe em outra base</h3>
        <p id="outra-msg"></p>
        <div class="acoes"><button class="btn sec" value="nao" formnovalidate>Voltar</button>
          <button class="btn" value="sim">Registrar também</button></div>
      </form>
    </dialog>`;

  const $ = (s) => corpo.querySelector(s);
  const form = $('#ficha');
  const erro = $('#erro-ficha');
  const resultado = $('#busca-resultado');
  let vinculo = null; // { id (origem), itens, rotulo }
  let seq = 0;

  const fluxo = () => form.fluxo.value;
  // Como no app antigo: no Recebimento os campos de carga ficam desabilitados (só existem na Expedição),
  // e o operação segue o relatório enquanto houver um vinculado.
  const RESTRITOS = CAMPOS.filter((c) => c[4]).map((c) => c[0]);
  const sincronizar = () => {
    const rec = fluxo() === 'recebimento';
    for (const n of RESTRITOS) {
      const el = form.elements[n];
      el.disabled = rec;
      el.closest('label').classList.toggle('so-expedicao', rec);
    }
    form.querySelectorAll('input[name=fluxo]').forEach((r) => { r.disabled = !!vinculo; });
  };
  form.querySelectorAll('input[name=fluxo]').forEach((r) => r.addEventListener('change', sincronizar));
  const lerFicha = () => Object.fromEntries([...new FormData(form)].filter(([k]) => k !== 'fluxo'));
  const mostrarErro = (m) => { erro.textContent = m || ''; erro.hidden = !m; };

  function desenharResultado(achados) {
    resultado.hidden = !achados.length && !vinculo;
    if (vinculo) {
      resultado.innerHTML = `<p><b>Vinculado ao relatório:</b> ${esc(vinculo.rotulo)} · ${vinculo.itens.length} ${vinculo.itens.length === 1 ? 'item' : 'itens'}
        <button class="btn-link" type="button" id="desvincular">Desvincular</button></p>
        ${tabelaItens(vinculo.itens)}`;
      $('#desvincular').onclick = () => { vinculo = null; desenharResultado([]); sincronizar(); };
      return;
    }
    resultado.innerHTML = `<p><b>${achados.length === 1 ? 'Achei 1 viagem' : `Achei ${achados.length} viagens`} nos relatórios:</b></p>
      <ul class="achados">${achados.map((a, i) => `<li><span>${FLUXOS[a.fluxo]} · ${esc(a.ficha.viagem || a.ficha.carreta || '')}
        · ${esc(a.ficha.destino || 'sem destino')} · ${a.total} ${a.total === 1 ? 'linha' : 'linhas'}</span>
        <button class="btn sec" type="button" data-usar="${i}">Usar</button></li>`).join('')}</ul>`;
    resultado.querySelectorAll('[data-usar]').forEach((b) => { b.onclick = () => aplicar(achados[Number(b.dataset.usar)]); });
  }

  function tabelaItens(itens) {
    if (!itens.length) return '';
    return `<div class="tabela-rolagem"><table class="compacta"><thead><tr><th>Pedido</th><th>Cód.</th><th>Item</th><th class="num">Qtd.</th><th>Embarque</th></tr></thead>
      <tbody>${itens.slice(0, 50).map((i) => `<tr><td>${esc(i.pedido)}</td><td>${esc(i.codigo)}</td><td>${esc(i.item)}</td>
        <td class="num">${esc(i.quantidade)}</td><td>${esc(i.embarque)}</td></tr>`).join('')}</tbody></table></div>
      ${itens.length > 50 ? `<small>Mostrando 50 de ${itens.length}. Todos entram no Patiamento.</small>` : ''}`;
  }

  function aplicar(a) {
    form.fluxo.value = a.fluxo;
    for (const [k, v] of Object.entries(a.ficha)) {
      const el = form.elements[k];
      if (el && el.type !== 'checkbox' && k !== 'chegada' && k !== 'status') el.value = v;
    }
    vinculo = { id: a.id, itens: a.itens, rotulo: `${FLUXOS[a.fluxo]} · ${a.ficha.viagem || a.ficha.carreta || ''}` };
    desenharResultado([]);
    sincronizar();
  }

  let timer;
  const buscar = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (vinculo) return;
      const f = lerFicha();
      const viagem = (f.viagem || '').trim();
      const placas = [f.carreta, f.cavalo].filter((p) => p && p.trim().length >= 6);
      if (!viagem && !placas.length) { desenharResultado([]); return; }
      const minha = ++seq;
      try {
        const achados = await api.chegada.buscar(viagem, placas);
        if (minha !== seq || vinculo) return;
        if (achados.length === 1) aplicar(achados[0]); else desenharResultado(achados);
      } catch (e) { if (minha === seq) { resultado.hidden = false; resultado.innerHTML = `<p class="erro">${esc(e.message)}</p>`; } }
    }, 400);
  };
  ['viagem', 'carreta', 'cavalo'].forEach((n) => form.elements[n].addEventListener('input', buscar));

  const zerar = () => {
    form.reset();
    vinculo = null;
    desenharResultado([]);
    mostrarErro('');
    form.elements.chegada.value = '';
    sincronizar();
    form.elements.viagem.focus();
  };
  $('#limpar').onclick = zerar;

  async function enviar(confirmar = false) {
    mostrarErro('');
    const { ficha, erro: e } = normalizarFicha(fluxo(), { ...lerFicha(), chegada: lerFicha().chegada || agoraLocal() });
    if (e) { mostrarErro(e); return; }
    const botao = $('#registrar');
    botao.disabled = true;
    try {
      await api.chegada.registrar({
        fluxo: fluxo(), ficha, itens: vinculo?.itens || [], origem: vinculo?.id ?? null, confirmarOutraBase: confirmar,
      });
      aviso(ficha.viagem ? `Viagem ${ficha.viagem} registrada.` : 'Chegada registrada.');
      zerar();
    } catch (err) {
      if (err.codigo === 'outra-base') {
        $('#outra-msg').textContent = err.message;
        const dlg = $('#dlg-outra');
        dlg.onclose = () => { if (dlg.returnValue === 'sim') enviar(true); };
        dlg.showModal();
      } else mostrarErro(err.message);
    } finally { botao.disabled = false; }
  }
  form.addEventListener('submit', (ev) => { ev.preventDefault(); enviar(false); });
  sincronizar();
  form.elements.viagem.focus();
  return () => { clearTimeout(timer); };
}
