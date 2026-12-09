// Guarda o serviço (job) de cada aba do WMS e devolve o resultado à aba do app.
// O estado fica em storage.session porque o service worker do MV3 pode ser desligado a qualquer hora.
importScripts('atualizar.js');
const TELA_1 = 'http://stvapl/DLG0501104W/create';
const emAndamento = new Set(); // placas sendo abertas agora (fecha a janela entre ler e gravar o job)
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
  if (m.tipo === 'checarVersao') { checarVersao().then(() => responder(true)); return true; }
  const tabId = sender.tab?.id;
  (async () => {
    if (m.tipo === 'lancar') {
      // Mesma placa já em andamento (o app desiste em 150 s, o WMS pode seguir): não abre 2º lançamento.
      const recusar = () => chrome.tabs.sendMessage(tabId, { tipo: 'resultado', reqId: m.reqId, ok: false, msg: 'Já há um lançamento em andamento para esta placa no WMS. Aguarde terminar ou feche a aba do WMS.' }).catch(() => {});
      if (emAndamento.has(m.placa)) { recusar(); return true; }
      emAndamento.add(m.placa); // antes de qualquer await: duas mensagens juntas não passam as duas
      try {
        const jobs = Object.entries(await chrome.storage.session.get(null)).filter(([k]) => k.startsWith('job')).map(([, v]) => v);
        if (jobs.some((j) => j.placa === m.placa)) { recusar(); return true; }
        const aba = await chrome.tabs.create({ url: TELA_1, active: false });
        await chrome.storage.session.set({ [chave(aba.id)]: { ...m, appTab: tabId, etapa: 1 } });
      } finally { emAndamento.delete(m.placa); }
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

// Versão nova publicada: com a pasta autorizada, aplica e recarrega; senão marca o ícone com "↑".
const lancando = async () => Object.keys(await chrome.storage.session.get(null)).some((k) => k.startsWith('job'));
let emCurso = null;
const checarVersao = () => (emCurso ||= atualizar().finally(() => { emCurso = null; }));
async function atualizar() {
  try {
    const pub = await versaoPublicada();
    if (!maisNova(pub.versao, chrome.runtime.getManifest().version)) {
      await chrome.storage.local.remove(['nova', 'erroUpd']);
      return chrome.action.setBadgeText({ text: '' });
    }
    await chrome.storage.local.set({ nova: pub.versao });
    chrome.action.setBadgeText({ text: '↑' }); chrome.action.setBadgeBackgroundColor({ color: '#8a5200' });
    // Nunca recarrega no meio de um lançamento.
    if (await lancando()) return;
    const dir = await PastaDB.pegar();
    if (dir && (await dir.queryPermission({ mode: 'readwrite' })) === 'granted' && (await pastaValida(dir, pub.versao))) {
      await aplicar(pub, dir);
      if (!(await lancando())) chrome.runtime.reload(); // começou um lançamento durante o download: fica para a próxima
    }
  } catch (e) { await chrome.storage.local.set({ erroUpd: String(e.message).slice(0, 200) }); }
}
const agendar = async () => { if (!(await chrome.alarms.get('versao'))) chrome.alarms.create('versao', { delayInMinutes: 1, periodInMinutes: 60 }); };
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'versao') checarVersao(); });
chrome.runtime.onStartup.addListener(agendar);
// Depois de recarregar, as abas do app já abertas ficam sem a ponte: injeta de novo.
chrome.runtime.onInstalled.addListener(async () => {
  agendar();
  for (const t of await chrome.tabs.query({ url: 'https://controladoria-cds.github.io/controle-saida-mi/*' })) {
    if (await chrome.tabs.sendMessage(t.id, { tipo: 'ping' }).catch(() => false)) continue; // ponte viva: duas lançariam em dobro
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['ponte.js'] }).catch(() => {});
  }
});
