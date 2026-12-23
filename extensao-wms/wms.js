// Roda nas páginas do WMS. Só age na aba que o background marcou com um serviço (job).
const esperar = (fn, ms = 15000) => new Promise((res) => {
  const t0 = Date.now();
  (function volta() {
    const v = fn();
    if (v) return res(v);
    if (Date.now() - t0 > ms) return res(null);
    setTimeout(volta, 200);
  })();
});
const norm = (s) => (s || '').normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase();
const digitar = (el, v) => {
  el.focus(); el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
};
const fim = (ok, msg = '', recusado = false) => chrome.runtime.sendMessage({ tipo: 'fim', ok, msg, recusado });
const visivel = (el) => el.offsetParent !== null;
const textoDeErro = () => {
  const el = [...document.querySelectorAll('.alert-danger, .alert-error, .text-danger, .has-error .help-block, .noty_type__error, .toast-error, .swal2-popup, .modal.show .modal-body, .modal.in .modal-body')]
    .find((e) => visivel(e) && e.textContent.trim());
  return el ? el.textContent.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
};

let respostas = [];
window.addEventListener('message', (ev) => { if (ev.source === window && ev.data?.csmi === 'wms-resp') respostas.push(ev.data); });

async function etapa1(job) {
  if (document.querySelector('input[type=password]')) return fim(false, 'Faça login no WMS e tente de novo.');
  const campo = await esperar(() => document.getElementById('IVE_PLATE'), 10000);
  if (!campo) return fim(false, document.querySelector('input[type=password]') ? 'Faça login no WMS e tente de novo.' : 'A tela de chegada do WMS não abriu (campo Placa não encontrado).');
  digitar(campo, job.placa);
  const icone = document.querySelector('i.fa-save');
  if (!icone) return fim(false, 'Botão Salvar do WMS não encontrado.');
  await chrome.runtime.sendMessage({ tipo: 'etapa', etapa: 2 });
  (icone.closest('a, button') || icone).click();
  // Se a página navegar, o script recomeça na etapa 2; se não, a tela 2 aparece aqui mesmo.
  if (await esperar(() => document.querySelector('a.TIPO'), 20000)) return etapa2(job);
  return fim(false, textoDeErro() || 'O WMS não abriu a tela de seleção depois de salvar.');
}

async function etapa2(job) {
  const links = await esperar(() => { const l = [...document.querySelectorAll('a.TIPO')]; return l.length ? l : null; }, 15000);
  if (!links) return fim(false, textoDeErro() || 'A tela de seleção do WMS não abriu. O WMS recusou a placa?');
  const certos = links.filter((a) => norm(a.textContent) === job.alvo);
  const nome = job.alvo === 'RECEBIMENTO' ? 'Recebimento' : 'Expedição';
  if (certos.length !== 1) return fim(false, certos.length ? `Mais de uma linha de ${nome} no WMS.` : `Linha de ${nome} não encontrada no WMS.`);
  const n = certos[0].dataset.line;
  const marca = document.getElementById(`check_${n}`);
  if (!marca) return fim(false, 'Caixa de seleção da linha não encontrada no WMS.');
  if (!marca.checked) marca.click();
  if (!marca.checked) return fim(false, 'Não consegui marcar a linha no WMS.');
  if (job.alvo === 'RECEBIMENTO') {
    const lacre = document.querySelector(`input[name="row_${n}[iea_seal_nr]"]`);
    if (!lacre) return fim(false, 'Campo Lacre da linha não encontrado no WMS.');
    digitar(lacre, job.lacre);
  }
  if (job.ensaio) return fim(true, 'Ensaio: linha marcada; parou antes de REGISTRAR CHEGADA.');
  const botao = document.querySelector('a.btn-1040');
  if (!botao) return fim(false, 'Botão REGISTRAR CHEGADA não encontrado no WMS.');
  respostas = [];
  // Etapa 3 = já clicou: se a página recarregar, nunca clica de novo (evita lançar em dobro).
  if (!(await chrome.runtime.sendMessage({ tipo: 'etapa', etapa: 3 }))) return; // job expirou: não clica
  botao.click();
  // O WMS pergunta "Deseja realmente executar esta ação?" antes de enviar.
  // É um SweetAlert: ele ignora o clique até ganhar a classe "visible" (~500 ms depois de aparecer).
  const ok = await esperar(() => document.querySelector('.sweet-alert.visible button.confirm'), 10000);
  if (!ok) return fim(false, textoDeErro() || 'A confirmação do WMS não apareceu. Confira no WMS antes de tentar de novo.');
  ok.click();
  const r = await esperar(() => respostas[0], 20000);
  if (!r) return fim(false, textoDeErro() || 'O WMS não respondeu ao REGISTRAR CHEGADA.');
  // Só é sucesso com HTTP 2xx e JSON sem sinal de erro. HTML (ex.: login expirado) conta como erro.
  if (!r.json) return fim(false, 'Resposta inesperada do WMS (sessão expirada?). Confira no WMS antes de tentar de novo.');
  if (!r.ok || r.erro) return fim(false, r.msg || `WMS recusou (HTTP ${r.status}).`, r.status < 500);
  return fim(true);
}

(async () => {
  let job = null;
  for (let i = 0; i < 10 && !job; i++) {
    job = await chrome.runtime.sendMessage({ tipo: 'tenho-job' });
    if (!job) await new Promise((r) => setTimeout(r, 300));
  }
  if (!job) return;
  if (job.etapa === 3) return fim(false, 'Confira no WMS se a chegada entrou antes de tentar de novo.');
  try { await (job.etapa === 1 ? etapa1(job) : etapa2(job)); } catch (e) { fim(false, e.message); }
})();
