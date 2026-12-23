// Roda no app. Só obedece a própria página (mesma janela e origem); o app só manda id da chegada, placa, tipo e lacre.
(() => {
document.documentElement.dataset.wmsExt = '1';
const responder = (reqId, ok, msg, id, incerto) => window.postMessage({ csmi: 'wms-resultado', reqId, ok, msg, id, incerto }, location.origin);

window.addEventListener('message', (ev) => {
  if (!chrome.runtime?.id) return; // ponte antiga, de antes de a extensão recarregar
  const d = ev.data;
  if (ev.source !== window || ev.origin !== location.origin || d?.csmi !== 'wms-lancar') return;
  chrome.runtime.sendMessage({
    tipo: 'lancar', reqId: String(d.reqId).slice(0, 80), placa: String(d.placa || '').slice(0, 20),
    alvo: d.tipo === 'RECEBIMENTO' ? 'RECEBIMENTO' : 'EXPEDICAO', lacre: String(d.lacre || '').slice(0, 60), ensaio: !!d.ensaio,
    id: Number(d.id) || 0, forcar: d.forcar === true,
  }).catch(() => responder(d.reqId, false, 'A extensão não respondeu. Recarregue a página.'));
});

chrome.runtime.onMessage.addListener((m, _quem, devolver) => {
  if (m?.tipo === 'ping') devolver(true);
  if (m?.tipo === 'resultado') responder(m.reqId, m.ok, m.msg, m.id, m.incerto);
});
})();
