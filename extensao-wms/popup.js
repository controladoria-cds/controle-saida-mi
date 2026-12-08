// 1ª vez (ou permissão perdida) pede a pasta da extensão; depois o background atualiza sozinho.
const $ = (id) => document.getElementById(id), st = (t) => { $('st').textContent = t; };
const concedida = async (dir) => !!dir && (await dir.queryPermission({ mode: 'readwrite' })) === 'granted';

async function pintar() {
  const { nova, erroUpd } = await chrome.storage.local.get(['nova', 'erroUpd']);
  if (erroUpd) st('A última tentativa de atualizar falhou: ' + erroUpd);
  const ok = await concedida(await PastaDB.pegar().catch(() => null));
  $('ver').textContent = 'Versão ' + chrome.runtime.getManifest().version + (nova ? ' · há a ' + nova : '');
  $('upd').hidden = !nova && ok;
  $('upd-txt').textContent = nova ? 'Há uma versão nova.' : 'Para atualizar sozinha, autorize a pasta da extensão uma vez.';
  $('upd-b').textContent = nova ? 'Atualizar agora' : 'Autorizar atualização automática';
}

$('upd-b').onclick = async () => {
  // O seletor de pasta fecha o popup do ícone: faz o passo numa aba da própria extensão.
  if (!location.search) { chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?aba=1') }); window.close(); return; }
  $('upd-b').disabled = true;
  try {
    const { nova } = await chrome.storage.local.get('nova');
    let dir = await PastaDB.pegar();
    if (dir && !(await concedida(dir)) && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') dir = null;
    if (!dir || !(await pastaValida(dir, nova))) {
      dir = await showDirectoryPicker({ id: 'csmi-ext', mode: 'readwrite' });
      if (!(await pastaValida(dir, nova))) return st('Essa não é a pasta desta extensão. Escolha a pasta usada em "Carregar sem pacote".');
      await PastaDB.guardar(dir);
    }
    if (!nova) { st('Pasta autorizada. As próximas versões entram sozinhas.'); return await pintar(); }
    // O background atualiza: é ele que sabe se há lançamento em andamento. Dando certo, esta aba fecha no reload.
    st('Atualizando…'); await chrome.runtime.sendMessage({ tipo: 'checarVersao' });
    st('Ainda não atualizou: há um lançamento no WMS em andamento. Tente em um minuto.'); await pintar();
  } catch (e) { st(e.name === 'AbortError' ? 'Cancelado.' : 'Não deu certo: ' + e.message); } finally { $('upd-b').disabled = false; }
};

pintar(); chrome.runtime.sendMessage({ tipo: 'checarVersao' }).then(pintar).catch(() => {});
