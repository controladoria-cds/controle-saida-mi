// Chegada > Registrar: ficha do veículo, com busca automática nos relatórios importados.
import { api } from '../../api.js';
import { FLUXOS, GRUPOS, RASCUNHO, STATUS, agoraLocal, formatarCpf, formatarTelefone, normalizarFicha } from '../../chegada/campos.js';
import { avisoWms, errosWms, lancarNoWms, wmsDisponivel } from '../../chegada/wms.js';
import { oferecerExtensao } from '../../chegada/instalar-extensao.js';
import { aviso, esc, formatarPlaca } from '../../util.js';
import { consulta } from '../comum.js';


const OBRIGATORIOS = ['motorista', 'cpf', 'telefone']; // além de uma placa (carreta ou cavalo); o lacre só no Recebimento. O banco confere de novo
export const campoHtml = ([nome, rotulo0, tipo]) => {
  const id = `f-${nome}`;
  // Um <span> só: o label é grid, e o asterisco solto caía para a linha de baixo.
  const rotulo = `<span>${rotulo0}${OBRIGATORIOS.includes(nome) ? ' <span aria-hidden="true">*</span>' : nome === 'lacre' ? ' <span aria-hidden="true" id="ast-lacre" hidden>*</span>' : ''}</span>`;
  if (Array.isArray(tipo)) {
    return `<label for="${id}">${rotulo}<select id="${id}" name="${nome}">${
      `${nome === 'status' ? '' : '<option value="">—</option>'}${tipo.map((o) => `<option>${o}</option>`).join('')}`}</select></label>`;
  }
  if (tipo === 'checkbox') {
    return `<label class="linha-check" for="${id}"><input id="${id}" type="checkbox" name="${nome}" value="X"> ${rotulo}</label>`;
  }
  if (tipo === 'textarea') return `<label for="${id}" class="larga">${rotulo}<textarea id="${id}" name="${nome}" rows="2" maxlength="2000"></textarea></label>`;
  const extra = (nome === 'carreta' || nome === 'cavalo' ? ' class="campo-placa-chegada" autocapitalize="characters"' : '')
    + (OBRIGATORIOS.includes(nome) ? ' aria-required="true"' : '') + (nome === 'cpf' ? ' inputmode="numeric" maxlength="14" placeholder="000.000.000-00"' : '')
    + (nome === 'telefone' ? ' inputmode="tel" maxlength="15" placeholder="(00) 00000-0000"' : '');
  return `<label for="${id}">${rotulo}<input id="${id}" name="${nome}" type="${tipo}"${extra.includes('maxlength') ? '' : ' maxlength="150"'} spellcheck="false" autocomplete="off"${extra}></label>`;
};

export function telaRegistrar(corpo) {
  corpo.className = 'chegada';
  corpo.innerHTML = `
    <div id="extensao"></div>
    <div id="wms-erros" role="status"></div>
    <div class="registrar">
      <form id="ficha" class="ficha" autocomplete="off" novalidate>
        ${GRUPOS.map(([titulo, campos], i) => {
    const interno = `<div class="grade">${campos.map(campoHtml).join('')}</div>`;
    if (i === 0) return `<section class="grupo veiculo"><h3>${titulo}</h3>${interno}</section>`;
    return i < 3 ? `<section class="grupo"><h3>${titulo}</h3>${interno}</section>`
      : `<details class="grupo"><summary>${titulo}</summary>${interno}</details>`;
  }).join('')}
        <p class="dica-obrigatorio"><span aria-hidden="true">*</span> obrigatório. Informe também ao menos uma placa, da carreta ou do cavalo. O lacre é obrigatório no Recebimento. Ctrl+Enter registra a chegada.</p>
        <p class="erro" role="alert" id="erro-ficha" hidden></p>
        <div class="rodape-acoes">
          <button class="btn sec" type="button" id="limpar">Limpar</button>
          <button class="btn" type="submit" id="registrar" title="Atalho: Ctrl+Enter">Registrar chegada</button>
        </div>
      </form>
      <aside id="busca-resultado" class="busca-resultado" aria-live="polite" aria-label="Relatório vinculado" data-vazio></aside>
    </div>
    <dialog id="dlg-outra" class="cartao" aria-labelledby="t-outra">
      <form method="dialog">
        <h3 id="t-outra">Já existe em outra base</h3>
        <p id="outra-msg"></p>
        <div class="acoes"><button class="btn" value="sim">Registrar também</button>
          <button class="btn sec" value="nao" formnovalidate>Voltar</button></div>
      </form>
    </dialog>
    <dialog id="dlg-patio" class="cartao" aria-labelledby="t-patio">
      <form method="dialog">
        <h3 id="t-patio">Placa já está no pátio</h3>
        <ul id="patio-lista"></ul>
        <div class="acoes"><button class="btn" value="finalizar">Finalizar anterior e registrar</button>
          <button class="btn sec" value="manter">Manter as duas</button>
          <button class="btn-link" value="" autofocus>Cancelar</button></div>
      </form>
    </dialog>`;

  const $ = consulta(corpo);
  oferecerExtensao($('#extensao'));
  const form = $('#ficha');
  const erro = $('#erro-ficha');
  const resultado = $('#busca-resultado');
  let vinculo = null; // { id (origem), itens, rotulo }
  let seq = 0;
  let timer;
  let pendente = false; // busca agendada ou em voo: não registrar antes da resposta
  let opcoes = []; // viagens encontradas e não vinculadas
  let semVinculo = false; // escolha explícita "Registrar sem vínculo"
  const preenchidos = new Map(); // campo -> valor posto pelo vínculo (o digitado nunca entra aqui)
  const VINC = `${RASCUNHO}-vinc`;

  // Uma ficha só para as duas operações. O tipo (Expedição ou Recebimento) vem do relatório vinculado;
  // sem relatório, a ficha entra como Expedição.
  const PADRAO = 'carregamento';
  let tipo = PADRAO;
  const fluxo = () => tipo;
  // O lacre só é obrigatório no Recebimento, que depende do relatório vinculado.
  const marcarLacre = () => {
    const obrig = tipo === 'recebimento';
    $('#ast-lacre').hidden = !obrig;
    form.elements.lacre.toggleAttribute('aria-required', obrig);
  };
  const mascarar = (el) => { if (el?.name === 'cpf') el.value = formatarCpf(el.value); else if (el?.name === 'telefone') el.value = formatarTelefone(el.value); };
  const MASCARAS = ['cpf', 'telefone'];
  const lerFicha = () => Object.fromEntries([...new FormData(form)]);
  // Leva o foco ao campo citado na mensagem de erro, abrindo o grupo recolhido se preciso.
  const marcarCampo = (m) => {
    const nome = /CPF/i.test(m) ? 'cpf' : /telefone/i.test(m) ? 'telefone' : /lacre/i.test(m) ? 'lacre' : /motorista/i.test(m) ? 'motorista' : /placa|carreta|cavalo/i.test(m) ? 'carreta' : null;
    const el = nome && form.elements[nome];
    if (!el) return;
    el.closest('details')?.setAttribute('open', '');
    el.setAttribute('aria-invalid', 'true');
    el.setAttribute('aria-describedby', 'erro-ficha');
    el.addEventListener('input', () => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }, { once: true });
    el.focus({ preventScroll: true });
    // Centraliza o campo: no pé da tela ele ficaria sob o rodapé fixo (.rodape-acoes).
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const mostrarErro = (m) => { erro.textContent = m || ''; erro.hidden = !m; if (m) erro.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  function escolherSemVinculo(fx) {
    semVinculo = true;
    tipo = fx;
    marcarLacre();
    mostrarErro('');
    desenharResultado(opcoes);
  }

  function desenharResultado(achados) {
    opcoes = achados;
    resultado.toggleAttribute('data-vazio', !achados.length && !vinculo);
    if (!achados.length && !vinculo) {
      resultado.innerHTML = '<p class="dica-vazia">Digite a SPE ou a placa para buscar no relatório.</p>';
      return;
    }
    if (vinculo) {
      resultado.innerHTML = `<p><b>Vinculado ao relatório:</b> ${esc(vinculo.rotulo)} · ${vinculo.itens.length} ${vinculo.itens.length === 1 ? 'item' : 'itens'}
        <button class="btn-link" type="button" id="desvincular">Desvincular</button></p>
        ${vinculo.itens.length ? `<details class="itens-vinculo"${matchMedia('(min-width: 1280px)').matches ? ' open' : ''}><summary>Ver itens da carga</summary>${tabelaItens(vinculo.itens)}</details>` : ''}`;
      $('#desvincular').onclick = () => { desfazer(); buscar(false); };
      return;
    }
    resultado.innerHTML = `<p><b>${achados.length === 1 ? '1 viagem encontrada' : `${achados.length} viagens encontradas`} nos relatórios:</b></p>
      <ul class="achados">${achados.map((a, i) => `<li><span>${FLUXOS[a.fluxo]} · ${esc(a.ficha.viagem || a.ficha.carreta || '')}
        · ${esc(a.ficha.destino || 'sem destino')} · ${a.total} ${a.total === 1 ? 'linha' : 'linhas'}</span>
        <button class="btn sec" type="button" data-usar="${i}">Usar esta viagem</button></li>`).join('')}</ul>
      <p class="sem-vinculo">${semVinculo ? `Sem vínculo, como <b>${FLUXOS[tipo]}</b>. Trocar:` : 'Ou registrar sem vínculo como'}
        ${Object.entries(FLUXOS).map(([k, v]) => `<button class="btn sec" type="button" data-sem="${k}" aria-pressed="${semVinculo && tipo === k}">${v}</button>`).join('')}</p>`;
    resultado.querySelectorAll('[data-usar]').forEach((b) => { b.onclick = () => aplicar(achados[Number(b.dataset.usar)]); });
    resultado.querySelectorAll('[data-sem]').forEach((b) => { b.onclick = () => escolherSemVinculo(b.dataset.sem); });
  }

  function tabelaItens(itens) {
    if (!itens.length) return '';
    return `<div class="tabela-rolagem"><table class="compacta"><thead><tr><th>Pedido</th><th>Cód.</th><th>Item</th><th class="num">Qtd.</th><th>Embarque</th></tr></thead>
      <tbody>${itens.slice(0, 50).map((i) => `<tr><td>${esc(i.pedido)}</td><td>${esc(i.codigo)}</td><td>${esc(i.item)}</td>
        <td class="num">${esc(i.quantidade)}</td><td>${esc(i.embarque)}</td></tr>`).join('')}</tbody></table></div>
      ${itens.length > 50 ? `<small>Mostrando 50 de ${itens.length}. Todos entram no Patiamento.</small>` : ''}`;
  }

  function guardarPreenchidos() {
    try { sessionStorage.setItem(VINC, JSON.stringify([...preenchidos])); } catch { /* ok */ }
  }
  // Tira o vínculo e esvazia só o que ele preencheu e ninguém mexeu.
  function desfazer() {
    for (const [k, v] of preenchidos) { const el = form.elements[k]; if (el && el.value === v) el.value = ''; }
    preenchidos.clear();
    guardarPreenchidos();
    vinculo = null;
    semVinculo = false;
    tipo = PADRAO;
    marcarLacre();
    desenharResultado([]);
    guardar();
  }

  function aplicar(a) {
    semVinculo = false;
    tipo = a.fluxo;
    for (const [k, v] of Object.entries(a.ficha)) {
      const el = form.elements[k];
      // Preenche só o que está vazio: o que a pessoa já digitou vale mais que o relatório.
      if (el && el.type !== 'checkbox' && k !== 'chegada' && k !== 'status' && !el.value) { el.value = v; mascarar(el); preenchidos.set(k, el.value); }
    }
    guardarPreenchidos();
    guardar();
    marcarLacre();
    vinculo = { id: a.id, itens: a.itens, rotulo: `${FLUXOS[a.fluxo]} · ${a.ficha.viagem || a.ficha.carreta || ''}` };
    desenharResultado([]);
  }

  // automatico=false (depois de "Desvincular"): mostra o que achou sem vincular sozinho.
  const buscar = (automatico = true) => {
    clearTimeout(timer);
    const minha = ++seq; // invalida a busca em voo, inclusive quando os campos ficam vazios
    const f = lerFicha();
    const viagem = (f.viagem || '').trim();
    const placas = [f.carreta, f.cavalo].filter((p) => p && p.trim().length >= 6);
    semVinculo = false;
    pendente = Boolean(viagem || placas.length);
    if (!pendente) { tipo = PADRAO; marcarLacre(); desenharResultado([]); return; }
    opcoes = [];
    resultado.removeAttribute('data-vazio');
    resultado.innerHTML = '<p class="dica-vazia">Buscando no relatório…</p>';
    timer = setTimeout(async () => {
      try {
        const achados = await api.chegada.buscar(viagem, placas);
        if (minha !== seq) return;
        pendente = false;
        if (achados.length === 1 && automatico) aplicar(achados[0]); else { tipo = PADRAO; marcarLacre(); desenharResultado(achados); }
      } catch (e) {
        if (minha !== seq) return;
        pendente = false;
        resultado.innerHTML = `<p class="erro" role="alert">${esc(e.message)}</p>`;
      }
    }, 400);
  };
  ['viagem', 'carreta', 'cavalo'].forEach((n) => form.elements[n].addEventListener('input', () => {
    if (vinculo || preenchidos.size) desfazer();
    buscar();
  }));

  const zerar = () => {
    clearTimeout(timer);
    seq++;
    pendente = false;
    semVinculo = false;
    preenchidos.clear();
    form.reset();
    vinculo = null;
    tipo = PADRAO;
    marcarLacre();
    desenharResultado([]);
    mostrarErro('');
    form.elements.chegada.value = '';
    try { sessionStorage.removeItem(RASCUNHO); sessionStorage.removeItem(VINC); } catch { /* ok */ }
    form.elements.viagem.focus();
  };
  $('#limpar').onclick = () => {
    const sujo = [...form.elements].some((e) => e.name && e.type !== 'checkbox' && e.value && e.name !== 'status');
    if (!sujo || window.confirm('Limpar a ficha? O que foi digitado será perdido.')) zerar();
  };

  /** Chegadas ainda abertas das placas: a saída finaliza só a mais recente, então pergunta antes. */
  async function escolherAnteriores(ficha) {
    const placas = [ficha.carreta, ficha.cavalo].filter(Boolean);
    const { linhas } = await api.chegada.listar({ porPagina: Infinity });
    const abertas = linhas.filter((l) => l.status === STATUS[0] && [l.carreta, l.cavalo].some((p) => placas.includes(p)));
    if (!abertas.length) return [];
    $('#patio-lista').innerHTML = abertas.map((l) => `<li><b>${esc([l.carreta, l.cavalo].filter(Boolean).map(formatarPlaca).join(' / '))}</b>
      · ${l.fluxo === 'recebimento' ? 'Recebimento' : 'Expedição'} · chegou ${esc(l.chegada.replace(/^\d{4}-(\d\d)-(\d\d)T/, '$2/$1 '))}</li>`).join('');
    const dlg = $('#dlg-patio');
    dlg.returnValue = ''; dlg.showModal();
    const escolha = await new Promise((r) => dlg.addEventListener('close', () => r(dlg.returnValue), { once: true }));
    return escolha === 'finalizar' ? abertas : escolha === 'manter' ? [] : null; // null = cancelou
  }

  async function enviar(confirmar = false, anteriores) {
    mostrarErro('');
    if (pendente) { mostrarErro('A busca no relatório ainda não terminou. Aguarde um instante e registre de novo.'); return; }
    if (opcoes.length && !vinculo && !semVinculo) {
      mostrarErro('Há viagens nos relatórios: use uma delas ou escolha "sem vínculo" como Expedição ou Recebimento.');
      resultado.querySelector('button')?.focus();
      return;
    }
    const { ficha, erro: e } = normalizarFicha({ ...lerFicha(), chegada: lerFicha().chegada || agoraLocal() }, fluxo());
    if (e) { mostrarErro(e); marcarCampo(e); return; }
    const botao = $('#registrar');
    const fx = fluxo(); // antes do await: mexer na SPE durante o envio desfaz o vínculo
    botao.disabled = true;
    botao.setAttribute('aria-busy', 'true');
    try {
      anteriores ??= await escolherAnteriores(ficha);
      if (!anteriores) return;
      const id = await api.chegada.registrar({
        fluxo: fx, ficha, itens: vinculo?.itens || [], origem: vinculo?.id ?? null, confirmarOutraBase: confirmar,
      });
      let feito = ficha.viagem ? `Viagem ${ficha.viagem} registrada.` : 'Chegada registrada.';
      // Só depois de registrar: se o registro falhar, a anterior continua aberta.
      try {
        for (const a of anteriores) await api.chegada.mudarStatus(a.id, STATUS[0], STATUS[1]);
      } catch { feito += ' A anterior não foi finalizada: mude o status em Bases.'; }
      aviso(feito);
      zerar();
      // Em segundo plano: a chegada já está salva, o WMS só atualiza o status da ficha.
      if (wmsDisponivel()) {
        aviso(`${feito} Lançando no WMS…`);
        lancarNoWms(id, fx, ficha).then(avisoWms);
      }
    } catch (err) {
      if (err.codigo === 'outra-base') {
        $('#outra-msg').textContent = err.message;
        const dlg = $('#dlg-outra');
        dlg.onclose = () => { if (dlg.returnValue === 'sim') enviar(true, anteriores); };
        dlg.returnValue = ''; dlg.showModal();
      } else mostrarErro(err.message);
    } finally { botao.disabled = false; botao.removeAttribute('aria-busy'); }
  }
  form.addEventListener('submit', (ev) => { ev.preventDefault(); enviar(false); });
  // Só Ctrl+Enter registra: um Enter depois da SPE não pode salvar e lançar no WMS antes da hora.
  form.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); form.requestSubmit(); }
    else if (ev.target.matches('input, select')) ev.preventDefault();
  });

  // Rascunho: o que foi digitado fica guardado enquanto a aba do navegador existir.
  const guardar = () => { try { sessionStorage.setItem(RASCUNHO, JSON.stringify(lerFicha())); } catch { /* ok */ } };
  MASCARAS.forEach((n) => form.elements[n].addEventListener('input', (ev) => mascarar(ev.target)));
  form.addEventListener('input', guardar);
  form.addEventListener('change', guardar);
  // Erros do WMS ficam à vista até o lançamento dar certo (o aviso some sozinho).
  const desenharErros = () => {
    $('#wms-erros').innerHTML = [...errosWms.values()].map((x) => `<p class="erro-wms"><b>WMS não lançou</b> a chegada da placa ${esc(formatarPlaca(x.placa))}: ${esc(x.msg)} <a href="#/chegada/bases">Ver em Bases</a></p>`).join('');
  };
  window.addEventListener('csmi-wms', desenharErros);
  desenharErros();
  try {
    for (const [k, v] of JSON.parse(sessionStorage.getItem(VINC) || '[]')) preenchidos.set(k, v);
  } catch { /* ok */ }
  try {
    const salvo = JSON.parse(sessionStorage.getItem(RASCUNHO) || 'null');
    if (salvo) {
      for (const [k, v] of Object.entries(salvo)) {
        const el = form.elements[k];
        if (!el) continue;
        if (el.type === 'checkbox') el.checked = v === 'X'; else el.value = v;
      }
      buscar();
    } else desenharResultado([]);
  } catch { /* rascunho ilegível: ignora */ }
  // Ao tocar no campo de chegada vazio, entra a hora de agora (Brasília); dá para editar à mão.
  const campoChegada = form.elements.chegada;
  const horaAgora = () => { if (!campoChegada.value) campoChegada.value = agoraLocal().slice(0, 16); };
  campoChegada.addEventListener('focus', horaAgora);
  campoChegada.addEventListener('click', horaAgora);
  form.elements.viagem.focus();
  return () => { clearTimeout(timer); seq++; window.removeEventListener('csmi-wms', desenharErros); };
}
