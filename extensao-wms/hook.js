// Roda na página do WMS (mundo da página) só para ouvir a resposta do REGISTRAR CHEGADA (/exec/json/1040/...).
(() => {
  const alvo = (u) => /\/exec\/json\/1040\//.test(String(u || ''));
  const avisar = (status, texto) => {
    let c = null;
    try { c = JSON.parse(texto); } catch { /* HTML ou vazio */ }
    const erro = !!c && (c.success === false || !!c.error || !!c.erro || /^(error|erro)$/i.test(String(c.status || c.type || '')));
    const msg = c ? String(c.message || c.msg || c.mensagem || c.error || c.erro || '').slice(0, 200) : '';
    window.postMessage({ csmi: 'wms-resp', ok: status >= 200 && status < 300, status, json: !!c && typeof c === 'object', erro, msg }, '*');
  };
  const abrir = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (metodo, url, ...resto) {
    if (alvo(url)) this.addEventListener('loadend', () => avisar(this.status, this.responseText));
    return abrir.call(this, metodo, url, ...resto);
  };
  const buscar = window.fetch;
  window.fetch = async function (entrada, opcoes) {
    const r = await buscar.call(this, entrada, opcoes);
    if (alvo(typeof entrada === 'string' ? entrada : entrada?.url)) r.clone().text().then((t) => avisar(r.status, t)).catch(() => {});
    return r;
  };
})();
