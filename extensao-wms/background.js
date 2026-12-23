// Guarda o serviço (job) de cada aba do WMS e devolve o resultado à aba do app.
// O estado fica em storage.session porque o service worker do MV3 pode ser desligado a qualquer hora.
importScripts('atualizar.js');
const TELA_1 = 'http://stvapl/DLG0501104W/create';
const emAndamento = new Set(); // placas sendo abertas agora (fecha a janela entre ler e gravar o job)
const chave = (tabId) => `job${tabId}`;
const ler = async (tabId) => (await chrome.storage.session.get(chave(tabId)))[chave(tabId)];
const LIMITE_MIN = 2; // menor que os 150 s do app
// Resultado por chegada, em storage.local (sobrevive a fechar o navegador): é o que impede lançar em dobro.
const resChave = (id) => `res${id}`;
const lerRes = async (id) => (await chrome.storage.local.get(resChave(id)))[resChave(id)];
const gravarRes = (job, r) => (job.id && !job.ensaio ? chrome.storage.local.set({ [resChave(job.id)]: { ...r, em: Date.now() } }) : null);
const INCERTO = 'Sem confirmação do WMS. Confira no WMS se a chegada entrou antes de tentar de novo.';
const enviar = (appTab, m, r) => chrome.tabs.sendMessage(appTab, { tipo: 'resultado', reqId: m.reqId, id: m.id, ...r }).catch(() => {});

// recusado = o WMS respondeu que não aceitou: falha certa. Sem isso, falha depois do clique é incerta.
async function finalizar(tabId, ok, msg, { recusado = false, fechar = ok } = {}) {
  const job = await ler(tabId);
  if (!job) return;
  await chrome.storage.session.remove(chave(tabId));
  chrome.alarms.clear(chave(tabId));
  const r = { ok, msg, incerto: !ok && !recusado && job.etapa === 3 };
  await gravarRes(job, r);
  enviar(job.appTab, job, r);
  if (fechar && !job.ensaio) chrome.tabs.remove(tabId).catch(() => {});
}
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name.startsWith('job')) finalizar(Number(a.name.slice(3)), false, 'O WMS não respondeu a tempo. Confira no WMS antes de tentar de novo.', { fechar: true });
});

chrome.runtime.onMessage.addListener((m, sender, responder) => {
  if (m.tipo === 'checarVersao') { checarVersao().then(() => responder(true)); return true; }
  const tabId = sender.tab?.id;
  (async () => {
    if (m.tipo === 'lancar') {
      // Mesma placa já em andamento (o app desiste em 150 s, o WMS pode seguir): não abre 2º lançamento.
      const recusar = () => enviar(tabId, { reqId: m.reqId }, { ok: false, msg: 'Já há um lançamento em andamento para esta placa no WMS. Aguarde terminar ou feche a aba do WMS.' });
      if (emAndamento.has(m.placa)) { recusar(); return true; }
      emAndamento.add(m.placa); // antes de qualquer await: duas mensagens juntas não passam as duas
      try {
        const jobs = Object.entries(await chrome.storage.session.get(null)).filter(([k]) => k.startsWith('job'));
        const mesmo = m.id && jobs.find(([, j]) => j.id === m.id);
        // Mesma chegada em andamento: a resposta passa a ir para este pedido, sem abrir outro.
        if (mesmo) { await chrome.storage.session.set({ [mesmo[0]]: { ...mesmo[1], reqId: m.reqId, appTab: tabId } }); return true; }
        // Já lançada nunca repete; resultado incerto só repete depois de a pessoa conferir (forcar).
        const salvo = m.id && !m.ensaio && await lerRes(m.id);
        if (salvo && (salvo.ok || (salvo.incerto && !m.forcar))) { enviar(tabId, m, { ok: salvo.ok, msg: salvo.msg, incerto: salvo.incerto }); return true; }
        if (jobs.some(([, j]) => j.placa === m.placa)) { recusar(); return true; }
        const aba = await chrome.tabs.create({ url: TELA_1, active: false });
        await chrome.storage.session.set({ [chave(aba.id)]: { ...m, appTab: tabId, etapa: 1 } });
        chrome.alarms.create(chave(aba.id), { delayInMinutes: LIMITE_MIN });
      } finally { emAndamento.delete(m.placa); }
      return true;
    }
    if (m.tipo === 'tenho-job') return (await ler(tabId)) || null;
    if (m.tipo === 'etapa') {
      const job = await ler(tabId);
      if (job) {
        await chrome.storage.session.set({ [chave(tabId)]: { ...job, etapa: m.etapa } });
        // Antes do clique: se o navegador fechar no meio, o resultado já fica como incerto.
        if (m.etapa === 3) await gravarRes(job, { ok: false, incerto: true, msg: INCERTO });
      }
      return !!job;
    }
    if (m.tipo === 'fim') { await finalizar(tabId, m.ok, m.msg, { recusado: m.recusado === true }); return true; }
  })().then(responder);
  return true;
});

// Aba do WMS fechada no meio do serviço: avisa o app em vez de ficar esperando.
chrome.tabs.onRemoved.addListener((tabId) => finalizar(tabId, false, 'A aba do WMS foi fechada antes de terminar.'));

// Depois de recarregar, as abas do app já abertas ficam sem a ponte: injeta de novo.
chrome.runtime.onInstalled.addListener(async () => {
  agendar();
  for (const t of await chrome.tabs.query({ url: 'https://controladoria-cds.github.io/controle-saida-mi/*' })) {
    if (await chrome.tabs.sendMessage(t.id, { tipo: 'ping' }).catch(() => false)) continue; // ponte viva: duas lançariam em dobro
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['ponte.js'] }).catch(() => {});
  }
});
