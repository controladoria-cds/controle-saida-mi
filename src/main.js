// Entrada do app: login, casca (menu + cabeçalho) e a tela do sistema e aba escolhidos.
import './style.css';
import { api } from './api.js';
import { telaLogin } from './telas/login.js';
import { telaBalanca } from './telas/balanca.js';
import { telaPortaria } from './telas/portaria.js';
import { telaUsuarios } from './telas/usuarios.js';
import { telaTrocarSenha } from './telas/senha.js';
import { aviso, dataHora, ehApp, ehErroDeRede, esc } from './util.js';
import { icone } from './icones.js';
import { iniciarAtualizador, verificarAgora, versaoInstalada } from './atualizador.js';

const raiz = document.getElementById('app');

const NOME_PAPEL = { balança: 'Balança', portaria: 'Portaria', admin: 'Administrador', comercial: 'Comercial', logística: 'Logística' };

function limpar() {
  if (casca) {
    if (casca.pararTela) casca.pararTela();
    casca.pararFaixa();
    casca.observador.disconnect();
    casca = null;
  }
  raiz.innerHTML = '';
}

/** Telas da Chegada carregam sob demanda; no APK (VITE_APK=1) nem entram no pacote. Falha ao carregar mostra "tentar de novo". */
const lazy = (importar, nome) => (corpo, perfil) => {
  let parar;
  let fechada = false;
  const carregar = () => importar().then((m) => {
    if (!fechada) parar = m[nome](corpo, perfil);
  }).catch((e) => {
    console.error(e);
    if (fechada) return;
    corpo.className = '';
    corpo.innerHTML = `<div class="centro"><div class="cartao msg"><h2>Não foi possível abrir esta tela</h2>
      <p>Confira a conexão e tente de novo.</p>
      <button class="btn" id="recarregar">Tentar de novo</button></div></div>`;
    corpo.querySelector('#recarregar').onclick = () => { corpo.innerHTML = '<div class="carregando" role="status">Carregando</div>'; carregar(); };
  });
  carregar();
  return () => { fechada = true; if (parar) parar(); };
};

/**
 * Sistemas do site e quem entra em cada um. Portaria só vê a aba Portaria:
 * nada de Chegada nem de Usuários (o banco também recusa).
 */
const SISTEMAS = [
  { id: 'saida', nome: 'Saída', abas: [
    { id: 'balanca', nome: 'Balança', papeis: ['balança', 'admin'], tela: telaBalanca },
    { id: 'portaria', nome: 'Portaria', papeis: ['portaria', 'admin'], tela: telaPortaria },
  ] },
  ...(import.meta.env.VITE_APK === '1' ? [] : [{ id: 'chegada', nome: 'Chegada', abas: [
    { id: 'registrar', nome: 'Registrar', papeis: ['balança', 'admin'], tela: lazy(() => import('./telas/chegada/registrar.js'), 'telaRegistrar') },
    { id: 'bases', nome: 'Bases de viagens', papeis: ['balança', 'admin'], tela: lazy(() => import('./telas/chegada/bases.js'), 'telaBases') },
    { id: 'patiamento', nome: 'Patiamento', papeis: ['balança', 'admin', 'comercial', 'logística'], tela: lazy(() => import('./telas/chegada/patiamento.js'), 'telaPatiamento') },
    { id: 'importar', nome: 'Importar relatórios', papeis: ['balança', 'admin'], tela: lazy(() => import('./telas/chegada/importar.js'), 'telaImportar') },
  ] }]),
  { id: 'usuarios', nome: 'Usuários', abas: [
    { id: 'usuarios', nome: 'Usuários', papeis: ['admin'], tela: telaUsuarios },
  ] },
];

/** Sistemas e abas que este papel pode abrir. */
function permitidos(papel) {
  return SISTEMAS.map((s) => ({ ...s, abas: s.abas.filter((a) => a.papeis.includes(papel)) })).filter((s) => s.abas.length);
}

const aba = (papel, sistema, id) => permitidos(papel).find((s) => s.id === sistema)?.abas.find((a) => a.id === id);

/** Hash da URL: #/sistema/aba. Voltar e avançar do navegador percorrem as abas. */
function visaoDoHash() {
  const [, sis, ab] = location.hash.split('/');
  return sis && ab ? { sistema: sis, aba: ab } : null;
}

/** Onde abrir: o hash da URL, depois a última escolha deste aparelho (se ainda for permitida), senão o padrão do papel. */
function visaoInicial(perfil) {
  const { papel } = perfil;
  const doHash = visaoDoHash();
  if (doHash && aba(papel, doHash.sistema, doHash.aba)) return doHash;
  let salva = '';
  try { salva = localStorage.getItem('csmi-visao') || ''; } catch { /* sem storage */ }
  const legado = { 'balança': 'saida/balanca', portaria: 'saida/portaria', usuarios: 'usuarios/usuarios' };
  const [sis, ab] = (legado[salva] || salva).split('/');
  if (aba(papel, sis, ab)) return { sistema: sis, aba: ab };
  if (papel === 'portaria') return { sistema: 'saida', aba: 'portaria' };
  return ehApp() && papel === 'admin' ? { sistema: 'saida', aba: 'portaria' } : { sistema: 'saida', aba: 'balanca' };
}

let naTelaDeLogin = false;
let saidaPeloBotao = false;
let tentarDeNovo = null;

/** Sessão salva, mas sem internet: não pede login; tenta de novo sozinho quando a rede volta. */
function telaSemConexao() {
  limpar();
  raiz.innerHTML = `<div class="centro"><div class="cartao msg">
    <h1 class="titulo-tela">Sem conexão</h1>
    <p>Seu login continua salvo. O app abre quando a internet voltar.</p>
    <button class="btn" id="tentar">Tentar agora</button></div></div>`;
  raiz.querySelector('#tentar').onclick = iniciar;
  if (!tentarDeNovo) {
    tentarDeNovo = () => { window.removeEventListener('online', tentarDeNovo); tentarDeNovo = null; iniciar(); };
    window.addEventListener('online', tentarDeNovo);
  }
}

/** Botão Sair: encerra a sessão só neste aparelho e volta ao login. */
async function sair() {
  const { naFila } = api.estadoEnvio();
  if (naFila && !window.confirm(`${naFila === 1 ? 'Há 1 registro feito sem internet que ainda não foi enviado'
    : `Há ${naFila} registros feitos sem internet que ainda não foram enviados`}. Se sair agora, eles serão perdidos. Sair mesmo assim?`)) return;
  saidaPeloBotao = true; // o evento SIGNED_OUT que vem junto não precisa reiniciar
  await api.sair();
  setTimeout(() => { saidaPeloBotao = false; }, 0); // depois do SIGNED_OUT (entregue por setTimeout 0); se não veio, não deixa a marca
  iniciar();
}

async function iniciar() {
  perfilAtual = null;
  if (tentarDeNovo) { window.removeEventListener('online', tentarDeNovo); tentarDeNovo = null; }
  limpar();
  naTelaDeLogin = false;
  raiz.innerHTML = '<div class="carregando" role="status">Carregando</div>';
  let sessao = null;
  try { sessao = await api.sessao(); } catch (e) {
    if (ehErroDeRede(e)) { telaSemConexao(); return; }
    /* outro erro: trata como deslogado */
  }
  if (!sessao) {
    limpar();
    naTelaDeLogin = true;
    telaLogin(raiz, iniciar);
    return;
  }

  let perfil = null;
  try { perfil = await api.perfil(); } catch (e) {
    if (ehErroDeRede(e)) { telaSemConexao(); return; }
    limpar();
    raiz.innerHTML = `<div class="centro"><div class="cartao msg">
      <h1 class="titulo-tela">Não foi possível carregar seu perfil</h1><p>${esc(e.message)}</p>
      <button class="btn" id="tentar">Tentar de novo</button> <button class="btn sec" id="sair">Sair</button></div></div>`;
    raiz.querySelector('#tentar').onclick = iniciar;
    raiz.querySelector('#sair').onclick = sair;
    return;
  }
  // Sem perfil, ou função sem nenhuma tela aqui (Comercial/Logística no APK, que não tem a Chegada).
  if (!perfil || !permitidos(perfil.papel).length) {
    limpar();
    raiz.innerHTML = `<div class="centro"><div class="cartao msg">
      <h1 class="titulo-tela">Usuário sem acesso</h1>
      <p>${perfil ? 'Sua função não tem tela neste app. Use o site no computador.' : 'Este login ainda não tem acesso. Peça ao administrador.'}</p>
      <button class="btn sec" id="sair">Sair</button></div></div>`;
    raiz.querySelector('#sair').onclick = sair;
    return;
  }

  if (perfil.trocar_senha) { trocarSenha(perfil, true); return; }
  montar(perfil, visaoInicial(perfil));
}

/** Senha expirada (obrigatória, logo após entrar) ou troca voluntária pelo botão do topo. */
function trocarSenha(perfil, obrigatoria) {
  perfilAtual = null; // enquanto a troca está aberta, voltar do navegador não remonta a casca
  limpar();
  telaTrocarSenha(raiz, {
    obrigatoria,
    titulo: rotuloSenha(visaoAtual?.aba),
    aoConcluir: () => montar({ ...perfil, trocar_senha: false }, visaoInicial(perfil)),
    aoCancelar: () => montar(perfil, visaoInicial(perfil)),
    aoSair: sair,
  });
}

/** Na Portaria o botão Sair fica escondido: sai-se por dentro da tela de senha, e o rótulo avisa. */
const rotuloSenha = (abaAtual) => (abaAtual === 'portaria' ? 'Senha e sair' : 'Trocar senha');

let perfilAtual = null;
let visaoAtual = null;
let casca = null; // { perfil, lateral, cabeca, corpo, pararFaixa, pararTela, observador }

window.addEventListener('popstate', () => {
  const v = visaoDoHash();
  if (!perfilAtual || !v || !aba(perfilAtual.papel, v.sistema, v.aba)) return;
  if (visaoAtual && v.sistema === visaoAtual.sistema && v.aba === visaoAtual.aba) return;
  montar(perfilAtual, v);
});

/** Troca de sistema ou aba: a casca (menu, cabeçalho, faixa de rede) fica; só o conteúdo é remontado. */
function montar(perfil, visao) {
  if (casca && casca.perfil !== perfil) limpar();
  if (!casca) construirCasca(perfil);
  abrir(perfil, visao);
}

function construirCasca(perfil) {
  raiz.innerHTML = ''; // some o "Carregando…" ou a tela anterior
  const sistemas = permitidos(perfil.papel);
  const papelNome = NOME_PAPEL[perfil.papel] || perfil.papel;
  const el = document.createElement('div');
  el.className = 'casca';
  const pular = document.createElement('a');
  pular.className = 'pular';
  pular.href = '#principal';
  pular.textContent = 'Pular para o conteúdo';
  const lateral = document.createElement('aside');
  lateral.className = 'lateral';
  lateral.setAttribute('aria-label', 'Menu principal');
  const navSistemas = sistemas.length > 1
    ? `<nav class="sistemas" aria-label="Sistemas">${sistemas.map((s) => `
        <button data-s="${s.id}" aria-label="${s.nome}">${icone(s.id)}<span class="rotulo">${s.nome}</span></button>`).join('')}</nav>`
    : '';
  lateral.innerHTML = `
    <div class="marca">
      <img class="logo" src="./marca.webp" alt="Controladoria Administrativa CDs, Seara" width="46" height="42">
      <span class="nome">Controle de Entrada e Saída - MI</span>
    </div>
    ${navSistemas}
    <div class="usuario">
      <span class="quem" title="${esc(perfil.nome)} · ${papelNome}"><span class="inicial" aria-hidden="true">${esc((perfil.nome || '?').trim().charAt(0).toUpperCase())}</span>
        <span class="texto"><b>${esc(perfil.nome)}</b><small>${papelNome}</small></span></span>
      <button class="acao-lateral versao-topo" id="versao" hidden title="Verificar atualização"></button>
      <button class="acao-lateral" id="trocar-senha" aria-label="Trocar senha">${icone('senha')}<span class="rotulo">Trocar senha</span></button>
      <button class="acao-lateral" id="sair" aria-label="Sair">${icone('sair')}<span class="rotulo">Sair</span></button></div>`;
  const observador = new ResizeObserver(() => document.documentElement.style.setProperty(
    '--altura-topo', window.matchMedia('(max-width: 899px)').matches ? `${lateral.offsetHeight}px` : '0px'));
  observador.observe(lateral);
  lateral.querySelector('#sair').onclick = sair;
  lateral.querySelector('#trocar-senha').onclick = () => trocarSenha(perfil, false);
  // No APK: versão instalada; tocar confere na hora se há atualização.
  versaoInstalada().then((v) => {
    const b = lateral.querySelector('#versao');
    if (!v || !b) return;
    b.textContent = `v${v.versionName}`;
    b.hidden = false;
    b.onclick = verificarAgora;
  });
  lateral.querySelectorAll('.sistemas button').forEach((b) => {
    b.onclick = () => ir(b.dataset.s, sistemas.find((s) => s.id === b.dataset.s).abas[0].id);
  });

  const conteudo = document.createElement('div');
  conteudo.className = 'conteudo';
  const cabeca = document.createElement('header');
  cabeca.className = 'cabeca';
  const faixa = document.createElement('div');
  faixa.className = 'faixa-rede';
  faixa.id = 'faixa-rede';
  faixa.setAttribute('role', 'status');
  faixa.setAttribute('aria-live', 'polite');
  const corpo = document.createElement('main');
  corpo.id = 'principal';
  corpo.tabIndex = -1;
  pular.onclick = (ev) => { ev.preventDefault(); casca.corpo.focus(); }; // sem mexer no #/sistema/aba da URL
  conteudo.append(cabeca, faixa, corpo);
  el.append(pular, lateral, conteudo);
  raiz.appendChild(el);
  const pararFaixa = api.aoMudarEstadoEnvio((e) => desenharFaixa(faixa, e));
  casca = { perfil, lateral, cabeca, corpo, pararFaixa, pararTela: null, observador };
}

/** Navega: guarda a escolha, põe o endereço na barra e mostra a aba. */
function ir(sistema, id) {
  if (visaoAtual && visaoAtual.sistema === sistema && visaoAtual.aba === id) return;
  const veioDasAbas = casca?.cabeca.contains(document.activeElement);
  try { localStorage.setItem('csmi-visao', `${sistema}/${id}`); } catch { /* ok */ }
  history.pushState(null, '', `#/${sistema}/${id}`);
  montar(perfilAtual, { sistema, aba: id });
  if (veioDasAbas) casca.cabeca.querySelector('[aria-current]')?.focus(); // o foco não cai no corpo da página
}

function abrir(perfil, visao) {
  const sistemas = permitidos(perfil.papel);
  const sistema = sistemas.find((x) => x.id === visao.sistema) || sistemas[0];
  const atual = sistema.abas.find((x) => x.id === visao.aba) || sistema.abas[0];
  perfilAtual = perfil;
  visaoAtual = { sistema: sistema.id, aba: atual.id };
  history.replaceState(null, '', `#/${sistema.id}/${atual.id}`);
  const { lateral, cabeca, corpo } = casca;

  lateral.querySelectorAll('.sistemas button').forEach((b) => {
    const ativo = b.dataset.s === sistema.id;
    b.classList.toggle('ativo', ativo);
    if (ativo) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const botaoSenha = lateral.querySelector('#trocar-senha');
  botaoSenha.setAttribute('aria-label', rotuloSenha(atual.id));
  botaoSenha.querySelector('.rotulo').textContent = rotuloSenha(atual.id);
  cabeca.innerHTML = `<h1>${sistema.nome}</h1>${api.demo ? '<span class="selo-demo" title="Dados só neste navegador">demonstração</span>' : ''}`;
  if (sistema.abas.length > 1) {
    const abas = document.createElement('nav');
    abas.className = 'abas';
    abas.setAttribute('aria-label', sistema.nome);
    abas.innerHTML = sistema.abas.map((a) => `<button data-a="${a.id}" ${a.id === atual.id ? 'class="ativa" aria-current="page"' : ''}>${a.nome}</button>`).join('');
    abas.querySelectorAll('button').forEach((b) => { b.onclick = () => ir(sistema.id, b.dataset.a); });
    cabeca.appendChild(abas);
  }

  if (casca.pararTela) { casca.pararTela(); casca.pararTela = null; }
  // Um <main> novo por tela: uma resposta tardia da tela anterior escreve num elemento solto, nunca na tela atual.
  const novo = document.createElement('main');
  novo.id = 'principal';
  novo.tabIndex = -1;
  corpo.replaceWith(novo);
  casca.corpo = novo;
  document.body.dataset.visao = atual.id === 'portaria' ? 'portaria' : atual.id;
  casca.pararTela = atual.tela(novo, perfil) || null;
}

const contar = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Faixa abaixo do topo: sem internet, fila de envio e registros recusados pelo servidor. */
function desenharFaixa(el, e) {
  const linhas = [];
  let tipo = '';
  const fila = contar(e.naFila, 'registro aguardando envio', 'registros aguardando envio');
  if (!e.online) {
    tipo = 'offline';
    linhas.push(`<span><b>Sem internet.</b> ${e.atualizadoEm ? `Mostrando os dados de ${dataHora(e.atualizadoEm)}. ` : ''}${
      e.naFila ? `${fila}.` : 'O que for registrado será enviado quando a rede voltar.'}</span>`);
  } else if (e.enviando) {
    tipo = 'enviando';
    linhas.push(`<span>Enviando ${contar(e.naFila, 'registro feito sem internet', 'registros feitos sem internet')}…</span>`);
  } else if (e.naFila) {
    tipo = 'enviando';
    linhas.push(`<span>${fila}. ${e.falha ? `Resposta do servidor: ${esc(e.falha)} ` : ''}<button class="btn-link" data-acao="enviar">Enviar agora</button></span>`);
  }
  if (e.rejeitadas) {
    tipo = tipo || 'recusa';
    linhas.push(`<span class="recusa">${contar(e.rejeitadas, 'registro feito sem internet não foi aceito',
      'registros feitos sem internet não foram aceitos')} pelo servidor.
      <button class="btn-link" data-acao="ver">Ver</button></span>`);
  }
  // Região viva sempre no DOM (sem `hidden`): vazia, só zera o espaço que ocupa.
  el.style.padding = linhas.length ? '' : '0';
  el.style.border = linhas.length ? '' : '0';
  el.className = `faixa-rede ${tipo}`;
  el.innerHTML = linhas.join('');
  const enviar = el.querySelector('[data-acao=enviar]');
  if (enviar) enviar.onclick = () => api.sincronizar();
  const ver = el.querySelector('[data-acao=ver]');
  if (ver) ver.onclick = mostrarRecusas;
}

const DESCRICAO = { criar: 'Cadastro', saida: 'Saída', cancelar: 'Cancelamento' };

/** Lista do que o servidor recusou (ex.: saída de um veículo que a balança cancelou). */
function mostrarRecusas() {
  let dlg = document.getElementById('dlg-recusas');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'dlg-recusas';
    dlg.className = 'cartao recusas';
    dlg.setAttribute('aria-labelledby', 'dlg-recusas-titulo');
    document.body.appendChild(dlg);
  }
  const desenhar = () => {
    const lista = api.rejeitadas();
    if (!lista.length) { dlg.close(); return; }
    dlg.innerHTML = `
      <h3 id="dlg-recusas-titulo">Não aceitos pelo servidor</h3>
      <p>Feitos sem internet e recusados no envio. Confira com a balança ou a portaria.</p>
      <ul>${lista.map((o) => `<li>
        <b>${DESCRICAO[o.tipo] || o.tipo}${o.placa ? ` de <span class="placa">${esc(o.placa)}</span>` : ''}</b>
        <small>feito ${dataHora(o.quando)}</small>
        <span class="erro" role="alert">${esc(o.erro)}</span>
        ${o.reenviavel ? `<button class="btn-link" data-retentar="${esc(o.id)}">Tentar de novo</button>` : ''}
        <button class="btn-link" data-dispensar="${esc(o.id)}">Dispensar</button></li>`).join('')}</ul>
      <div class="acoes"><button class="btn sec" id="recusas-fechar">Fechar</button></div>`;
    dlg.querySelector('#recusas-fechar').onclick = () => dlg.close();
    dlg.querySelectorAll('[data-retentar]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Enviando…'; b.setAttribute('aria-busy', 'true');
        try { await api.retentarRejeitada(b.dataset.retentar); } catch (e) { aviso(e.message, 'erro'); }
        desenhar();
      };
    });
    dlg.querySelectorAll('[data-dispensar]').forEach((b) => {
      b.onclick = async () => { await api.dispensarRejeitada(b.dataset.dispensar); desenhar(); };
    });
  };
  desenhar();
  if (api.rejeitadas().length && !dlg.open) dlg.showModal();
}

// Sessão encerrada fora do botão Sair (revogada no servidor, usuário excluído): volta ao login.
api.aoMudarSessao((evento) => {
  if (evento !== 'SIGNED_OUT') return;
  if (saidaPeloBotao) { saidaPeloBotao = false; return; }
  if (!naTelaDeLogin) iniciar();
});
iniciar();
iniciarAtualizador(); // só faz algo no APK
if (import.meta.env.DEV) window.__iniciar = iniciar; // testes no preview; some no build
