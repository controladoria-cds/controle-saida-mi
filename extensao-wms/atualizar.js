// Autoatualização: baixa os arquivos publicados no GitHub Pages e grava na pasta da extensão (permissão dada uma vez).
// shortcut: extensão "sem pacote" não se atualiza sozinha no Chrome/Edge. Quem publica no repo controla o código de todos; loja/política da TI se isso não bastar.
const BASE = 'https://controladoria-cds.github.io/controle-saida-mi/extensao/';

const PastaDB = {
  abrir: () => new Promise((res, rej) => { const q = indexedDB.open('csmi', 1); q.onupgradeneeded = () => q.result.createObjectStore('k'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }),
  async pegar() { const db = await this.abrir(); return new Promise((res, rej) => { const q = db.transaction('k').objectStore('k').get('pasta'); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); },
  async guardar(h) { const db = await this.abrir(); return new Promise((res, rej) => { const q = db.transaction('k', 'readwrite').objectStore('k').put(h, 'pasta'); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
};

const maisNova = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

async function versaoPublicada() {
  const r = await fetch(BASE + 'versao.json?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('versao.json ' + r.status);
  return r.json();
}

// A pasta tem de ser desta extensão: na versão que roda ou já na nova (gravou e não recarregou).
async function pastaValida(dir, nova) {
  try {
    const m = JSON.parse(await (await (await dir.getFileHandle('manifest.json')).getFile()).text());
    const eu = chrome.runtime.getManifest();
    return m.name === eu.name && [eu.version, nova].includes(m.version);
  } catch { return false; }
}

// Baixa tudo antes de gravar (manifest por último), para nunca deixar a pasta pela metade.
async function aplicar(pub, dir) {
  const arq = [];
  for (const nome of pub.arquivos) {
    if (!/^\w[\w.-]*$/.test(nome)) throw new Error('arquivo inválido: ' + nome);
    const r = await fetch(BASE + nome + '?v=' + pub.versao, { cache: 'no-store' });
    if (!r.ok) throw new Error(nome + ' ' + r.status);
    arq.push([nome, await r.arrayBuffer()]);
  }
  const novo = JSON.parse(new TextDecoder().decode(arq.find((a) => a[0] === 'manifest.json')[1]));
  if (novo.version !== pub.versao) throw new Error('manifest publicado em outra versão (' + novo.version + ')');
  // Versão nova não pode ganhar permissões ou sites sozinha. O Chrome acrescenta campos em getManifest(): compara só o que importa.
  const assinatura = (m) => JSON.stringify({ p: m.permissions || [], h: m.host_permissions || [], c: (m.content_scripts || []).map((x) => ({ m: x.matches, j: x.js, w: x.world === 'MAIN' })) });
  if (assinatura(novo) !== assinatura(chrome.runtime.getManifest())) throw new Error('a versão nova muda permissões, sites ou scripts: copie a pasta de novo');
  arq.sort((a, b) => (a[0] === 'manifest.json') - (b[0] === 'manifest.json'));
  const gravar = async () => { for (const [nome, buf] of arq) { const w = await (await dir.getFileHandle(nome, { create: true })).createWritable(); await w.write(buf); await w.close(); } };
  await gravar().catch(gravar); // arquivo travado (antivírus): repete para não deixar versões misturadas
}
