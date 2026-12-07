// Guarda o serviço (job) de cada aba do WMS e devolve o resultado à aba do app.
// O estado fica em storage.session porque o service worker do MV3 pode ser desligado a qualquer hora.
const TELA_1 = 'http://stvapl/DLG0501104W/create';
const chave = (tabId) => `job${tabId}`;
const ler = async (tabId) => (await chrome.storage.session.get(chave(tabId)))[chave(tabId)];

async function finalizar(tabId, ok, msg, fechar = true) {
  const job = await ler(tabId);
  if (!job) return;
  await chrome.storage.session.remove(chave(tabId));
  chrome.tabs.sendMessage(job.appTab, { tipo: 'resultado', reqId: job.reqId, ok, msg }).catch(() => {});
  if (ok && fechar && !job.ensaio) chrome.tabs.remove(tabId).catch(() => {});
}

chrome.runtime.onMessage.addListener((m, sender, responder) => {
  const tabId = sender.tab?.id;
  (async () => {
    if (m.tipo === 'lancar') {
      const aba = await chrome.tabs.create({ url: TELA_1, active: false });
      await chrome.storage.session.set({ [chave(aba.id)]: { ...m, appTab: tabId, etapa: 1 } });
      return true;
    }
    if (m.tipo === 'tenho-job') return (await ler(tabId)) || null;
    if (m.tipo === 'etapa') {
      const job = await ler(tabId);
      if (job) await chrome.storage.session.set({ [chave(tabId)]: { ...job, etapa: m.etapa } });
      return true;
    }
    if (m.tipo === 'fim') { await finalizar(tabId, m.ok, m.msg); return true; }
  })().then(responder);
  return true;
});

// Aba do WMS fechada no meio do serviço: avisa o app em vez de ficar esperando.
chrome.tabs.onRemoved.addListener((tabId) => finalizar(tabId, false, 'A aba do WMS foi fechada antes de terminar.'));
