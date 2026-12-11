// Botão "Instalar extensão": grava os arquivos publicados em /extensao/ numa pasta escolhida pela pessoa.
// shortcut: o navegador não deixa um site instalar extensão, então sobra "Carregar sem pacote". Quando a loja do Edge aprovar, no Edge trocar por um link para a loja.
import { wmsDisponivel } from './wms.js';

const PASTA = 'extensao-wms';

async function baixar(destino) {
  const buscar = async (nome) => {
    const r = await fetch(`extensao/${nome}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`não achei ${nome} no site`);
    return r;
  };
  const { arquivos } = await (await buscar('versao.json')).json();
  const pasta = await destino.getDirectoryHandle(PASTA, { create: true });
  // Baixa tudo antes de gravar, para não deixar a pasta pela metade.
  const prontos = await Promise.all(arquivos.map(async (nome) => [nome, await (await buscar(nome)).arrayBuffer()]));
  for (const [nome, dados] of prontos) {
    const w = await (await pasta.getFileHandle(nome, { create: true })).createWritable();
    await w.write(dados);
    await w.close();
  }
}

/** Mostra o convite em `el` quando a extensão não está instalada e o navegador consegue gravar a pasta. */
export function oferecerExtensao(el) {
  if (wmsDisponivel() || !window.showDirectoryPicker) return;
  // Cada navegador tem o seu endereço de extensões e o seu nome para o botão.
  const edge = navigator.userAgent.includes('Edg/');
  const endereco = edge ? 'edge://extensions' : 'chrome://extensions';
  const carregar = edge ? 'Carregar sem pacote' : 'Carregar sem compactação';
  el.innerHTML = `
    <p class="convite-extensao">Sem a extensão, a chegada não é lançada no WMS.
      <button class="btn sec" type="button" data-abrir>Instalar extensão</button></p>
    <dialog class="cartao" aria-labelledby="t-ext">
      <h3 id="t-ext">Instalar extensão do WMS</h3>
      <div data-passo="1">
        <p>Escolha onde salvar, por exemplo a pasta Documentos. A extensão é baixada para lá.</p>
      </div>
      <div data-passo="2" hidden>
        <p>Baixada. Faltam 3 passos no navegador:</p>
        <ol>
          <li>Abra uma aba em <strong translate="no">${endereco}</strong> <button class="btn-link" type="button" data-copiar>Copiar</button></li>
          <li>Ligue o <strong>Modo do desenvolvedor</strong></li>
          <li>Clique em <strong>${carregar}</strong> e escolha a pasta <strong translate="no">${PASTA}</strong></li>
        </ol>
        <p>Depois, recarregue esta página.</p>
      </div>
      <p class="erro" role="alert" hidden></p>
      <div class="acoes">
        <button class="btn" type="button" data-baixar>Escolher pasta e baixar</button>
        <button class="btn sec" type="button" data-fechar>Fechar</button>
      </div>
    </dialog>`;
  const $ = (s) => el.querySelector(s);
  const dlg = $('dialog');
  const botao = $('[data-baixar]');
  const erro = $('.erro');
  let baixada = false;
  $('[data-abrir]').onclick = () => dlg.showModal();
  $('[data-fechar]').onclick = () => dlg.close();
  $('[data-copiar]').onclick = async (ev) => {
    try { await navigator.clipboard.writeText(endereco); ev.target.textContent = 'Copiado'; } catch { /* a pessoa digita */ }
  };
  botao.onclick = async () => {
    if (baixada) { location.reload(); return; }
    erro.hidden = true;
    try {
      const destino = await window.showDirectoryPicker({ id: 'csmi-instalar', mode: 'readwrite', startIn: 'documents' });
      botao.disabled = true;
      botao.textContent = 'Baixando…';
      await baixar(destino);
      baixada = true;
      $('[data-passo="1"]').hidden = true;
      $('[data-passo="2"]').hidden = false;
      botao.textContent = 'Recarregar a página';
    } catch (e) {
      botao.textContent = 'Escolher pasta e baixar';
      if (e.name === 'AbortError') return;
      erro.textContent = `Não deu para baixar: ${e.message}`;
      erro.hidden = false;
    } finally { botao.disabled = false; }
  };
}
