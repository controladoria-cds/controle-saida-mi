// Camada de dados. As telas só falam com este módulo.
// Duas implementações com a mesma interface:
//  - Supabase (produção): login, tabela "saidas" e funções registrar_saida / cancelar_saida.
//  - Demonstração (api-demo.js, carregada sob demanda): localStorage, para testar sem Supabase.
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { Preferences } from '@capacitor/preferences';
import { SUPABASE_URL, SUPABASE_ANON_KEY, MODO_DEMO } from './config.js';
import {
  SemConexao, semConexao, ehApp, ehErroDeRede, validarMotivo, validarNovo,
} from './util.js';
import { criarCamadaOffline } from './offline.js';
import { criarChegadaSupabase } from './chegada/api.js';

export { SemConexao };
const ESGOTOU = Symbol('tempo esgotado');

/**
 * Onde a sessão de login fica guardada.
 * No APK: armazenamento nativo do app (SharedPreferences, via @capacitor/preferences), que
 * só some se a pessoa sair, limpar os dados do app ou desinstalar. O localStorage do WebView
 * pode ser limpo pelo Android; por isso não é usado lá. Na primeira abertura depois desta
 * mudança, copia a sessão que estava no localStorage para não deslogar ninguém.
 * No navegador (PC): localStorage, como antes.
 */
export function armazenamentoDaSessao() {
  if (!ehApp()) return undefined; // padrão do supabase-js (localStorage)
  return {
    async getItem(chave) {
      const { value } = await Preferences.get({ key: chave });
      if (value !== null) return value;
      let antigo = null;
      try { antigo = localStorage.getItem(chave); } catch { /* sem storage */ }
      if (antigo !== null) {
        await Preferences.set({ key: chave, value: antigo });
        try { localStorage.removeItem(chave); } catch { /* ok */ }
      }
      return antigo;
    },
    async setItem(chave, valor) { await Preferences.set({ key: chave, value: valor }); },
    async removeItem(chave) { await Preferences.remove({ key: chave }); },
  };
}

/**
 * Registro de saída (mesmos nomes das colunas do banco):
 * { id, placa, lacre, observacao, status: 'pendente'|'liberado'|'cancelado',
 *   criado_em, criado_por_nome, saida_em, saida_por_nome,
 *   cancelado_em, cancelado_por_nome, motivo_cancelamento }
 * Perfil: { nome, papel: 'balança'|'portaria'|'admin' }
 */

/**
 * Interface das duas implementações abaixo (a camada offline, src/offline.js, fica por cima):
 *  sessao(), emailSalvo(), entrar(), sair(), aoMudarSessao(cb), perfil(),
 *  listar({status, desde, ate}), finalizadosDesde(desde), buscarPorIdCliente(id),
 *  criar(dados, {idCliente, quando}), registrarSaida(id, lacre, {quando}),
 *  cancelar(id, motivo, {quando}), assinar(cb), trocarSenha(nova), usuarios.{listar,criar,alterar,senha,excluir}.
 * idCliente/quando: id gerado no aparelho e hora real da operação feita sem rede.
 */

/** fetch que desiste em 15 s (sem isso, rede ruim deixa a tela esperando para sempre). */
function fetchComLimite(entrada, opcoes = {}) {
  const ctrl = new AbortController();
  const original = opcoes.signal;
  if (original) {
    if (original.aborted) ctrl.abort();
    else original.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  let esgotou = false;
  const t = setTimeout(() => { esgotou = true; ctrl.abort(); }, 15000);
  return fetch(entrada, { ...opcoes, signal: ctrl.signal })
    .catch((e) => {
      if (esgotou) throw new TypeError('Failed to fetch (tempo esgotado)');
      throw e;
    })
    .finally(() => clearTimeout(t));
}

// ---------------------------------------------------------------- Supabase
function criarApiSupabase() {
  // A sessão fica salva até a pessoa tocar em "Sair": o token de acesso (1 h) é renovado
  // sozinho pelo refresh token, que no Supabase não expira (sem limite de sessão configurado).
  const armazenamento = armazenamentoDaSessao();
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage: armazenamento,
    },
    global: { fetch: fetchComLimite },
  });

  /** Sessão gravada neste aparelho (mesmo com o token vencido), ou null. */
  const sessaoSalva = async () => {
    try {
      const guardada = armazenamento
        ? await armazenamento.getItem(sb.auth.storageKey)
        : localStorage.getItem(sb.auth.storageKey);
      return guardada ? JSON.parse(guardada) : null;
    } catch { return null; }
  };
  const temSessaoSalva = async () => !!(await sessaoSalva());
  const apagarSessaoSalva = async () => {
    try {
      if (armazenamento) await armazenamento.removeItem(sb.auth.storageKey);
      else localStorage.removeItem(sb.auth.storageKey);
    } catch { /* ok */ }
  };

  // Banco ainda sem as colunas/parâmetros do modo offline (schema.sql antigo): o app
  // continua funcionando, só sem guardar a hora real nem o id do aparelho.
  let esquemaSemIdCliente = false;
  let esquemaSemQuando = false;
  const faltaColuna = (e) => !!e && (e.code === 'PGRST204' || e.code === '42703');
  const faltaFuncao = (e) => !!e && (e.code === 'PGRST202' || /Could not find the function/i.test(e.message || ''));

  // Sem internet o supabase-js fica re-tentando renovar o token por bem mais de 45 s
  // (medido). Depois deste limite o app desiste de esperar e mostra "Sem conexão".
  const LIMITE_MS = 8000;
  const comLimite = (promessa) => {
    let t;
    return Promise.race([
      promessa,
      new Promise((resolver) => { t = setTimeout(() => resolver(ESGOTOU), LIMITE_MS); }),
    ]).finally(() => clearTimeout(t));
  };

  // No APK, renova o token só com o app na frente (recomendação do Supabase para apps
  // móveis): ao voltar, renova na hora se tiver vencido em segundo plano.
  if (ehApp()) {
    const acompanhar = () => {
      if (document.visibilityState === 'visible') sb.auth.startAutoRefresh();
      else sb.auth.stopAutoRefresh();
    };
    document.addEventListener('visibilitychange', acompanhar);
    acompanhar();
  }

  // Token vencido com rede oscilando chega como PGRST30x/"JWT expired": não é recusa, é sem conexão.
  // "permission denied" fica de fora: é recusa real (grant/RLS) e não deve virar fila eterna.
  const tokenVencido = (e) => /^(PGRST00\d|PGRST30[12])$/.test(e.code || '') || /JWT expired/i.test(e.message || '');
  const traduzir = (error) => {
    if (!error) return null;
    const m = error.message || String(error);
    if (/Invalid login credentials/i.test(m)) return new Error('E-mail ou senha incorretos.');
    if (/saidas_placa_pendente/i.test(m)) return new Error('Esta placa já está aguardando saída.');
    if (ehErroDeRede(error) || tokenVencido(error)) return semConexao();
    return new Error(m);
  };
  const ok = ({ data, error }) => {
    if (error) throw traduzir(error);
    return data;
  };

  return {
    demo: false,
    async sessao() {
      const r = await comLimite(sb.auth.getSession());
      if (r === ESGOTOU) {
        if (await temSessaoSalva()) throw semConexao();
        return null;
      }
      const { data, error } = r;
      if (data.session) return { email: data.session.user.email };
      // Token vencido e sem internet: a sessão segue salva; não é para pedir login.
      if (error && isAuthRetryableFetchError(error)) throw semConexao();
      return null;
    },
    /** E-mail da sessão gravada (funciona sem rede), ou null. */
    async emailSalvo() {
      return (await sessaoSalva())?.user?.email ?? null;
    },
    async entrar(email, senha) {
      ok(await sb.auth.signInWithPassword({ email: email.trim(), password: senha }));
    },
    async sair() {
      // scope 'local': sai só deste aparelho. O padrão ('global') derrubaria o mesmo login
      // em todos os aparelhos (ex.: sair no PC deslogaria o celular).
      // Sem rede o signOut tenta avisar o servidor, falha e não apaga nada: apaga à mão.
      const r = await comLimite(sb.auth.signOut({ scope: 'local' }));
      if (r === ESGOTOU || r?.error) await apagarSessaoSalva();
    },
    /** cb(evento) quando o login muda; 'SIGNED_OUT' inclui sessão revogada no servidor. */
    aoMudarSessao(cb) {
      sb.auth.onAuthStateChange((evento) => {
        if (evento === 'SIGNED_OUT') setTimeout(() => cb(evento), 0);
      });
    },
    async perfil() {
      const ru = await comLimite(sb.auth.getUser());
      if (ru === ESGOTOU) throw semConexao();
      if (ru.error && isAuthRetryableFetchError(ru.error)) throw semConexao();
      const u = ru.data;
      if (!u?.user) return null;
      // select('*'): pega pode_apagar_historico quando o banco já tem a coluna, sem quebrar antes.
      const data = ok(await sb.from('perfis').select('*').eq('id', u.user.id).maybeSingle());
      return data && {
        nome: data.nome, papel: data.papel, pode_apagar_historico: !!data.pode_apagar_historico,
        trocar_senha: !!u.user.user_metadata?.trocar_senha,
      };
    },
    /** O próprio usuário define a senha; tira a marca de senha expirada. */
    async trocarSenha(senha) {
      ok(await sb.auth.updateUser({ password: senha, data: { trocar_senha: false } }));
    },
    /** status: 'pendente' | null (todos); desde: ISO para filtrar por criado_em. */
    async listar({ status = null, desde = null, ate = null } = {}) {
      let q = sb.from('saidas').select('*').order('criado_em', { ascending: false }).limit(500);
      if (status) q = q.eq('status', status);
      if (desde) q = q.gte('criado_em', desde);
      if (ate) q = q.lt('criado_em', ate);
      return ok(await q);
    },
    /** Liberados/cancelados desde uma data (pela hora da saída ou do cancelamento). */
    async finalizadosDesde(desde) {
      return ok(await sb.from('saidas').select('*')
        .or(`saida_em.gte."${desde}",cancelado_em.gte."${desde}"`)
        .order('criado_em', { ascending: false }).limit(500));
    },
    /** Cadastro feito com este id do aparelho (para não duplicar no reenvio), ou null. */
    async buscarPorIdCliente(idCliente) {
      if (esquemaSemIdCliente) return null;
      const { data, error } = await sb.from('saidas').select('*').eq('id_cliente', idCliente).maybeSingle();
      if (error) {
        const e = traduzir(error);
        if (e instanceof SemConexao) throw e;
        return null;
      }
      return data;
    },
    async criar(dados, { idCliente = null, quando = null } = {}) {
      const { placa, lacre } = validarNovo(dados);
      const observacao = String(dados.observacao || '').trim() || null;
      const basico = { placa, lacre, observacao };
      if (idCliente && !esquemaSemIdCliente) {
        const r = await sb.from('saidas')
          .insert({ ...basico, id_cliente: idCliente, ...(quando ? { criado_em: quando } : {}) })
          .select().single();
        if (!faltaColuna(r.error)) return ok(r);
        esquemaSemIdCliente = true;
      }
      return ok(await sb.from('saidas').insert(basico).select().single());
    },
    async registrarSaida(id, lacreConferido, { quando = null } = {}) {
      const args = { p_id: id, p_lacre: lacreConferido };
      if (quando && !esquemaSemQuando) {
        const r = await sb.rpc('registrar_saida', { ...args, p_quando: quando });
        if (!faltaFuncao(r.error)) return ok(r);
        esquemaSemQuando = true;
      }
      return ok(await sb.rpc('registrar_saida', args));
    },
    async cancelar(id, motivo, { quando = null } = {}) {
      const args = { p_id: id, p_motivo: validarMotivo(motivo) };
      if (quando && !esquemaSemQuando) {
        const r = await sb.rpc('cancelar_saida', { ...args, p_quando: quando });
        if (!faltaFuncao(r.error)) return ok(r);
        esquemaSemQuando = true;
      }
      return ok(await sb.rpc('cancelar_saida', args));
    },
    /** Apaga o histórico (só login com pode_apagar_historico). Devolve quantos apagou. */
    async apagarHistorico({ incluirPendentes = false } = {}) {
      return ok(await sb.rpc('apagar_historico', { p_incluir_pendentes: !!incluirPendentes }));
    },
    /** Chama cb a cada mudança na tabela (Realtime). Devolve função para parar. */
    assinar(cb) {
      const canal = sb.channel('saidas-mudancas')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'saidas' }, () => cb())
        .subscribe();
      return () => sb.removeChannel(canal);
    },
    chegada: import.meta.env.VITE_APK === '1' ? null : criarChegadaSupabase(sb), // só balança e admin (o banco confere); só online
    // Gestão de logins (só admin): passa pela Edge Function "usuarios", que guarda a
    // chave secreta no servidor. Ver supabase/functions/usuarios/index.ts.
    usuarios: {
      async listar() { return (await chamarUsuarios({ acao: 'listar' })).usuarios; },
      async criar(dados) { await chamarUsuarios({ acao: 'criar', ...dados }); },
      async alterar(dados) { await chamarUsuarios({ acao: 'alterar', ...dados }); },
      async senha(dados) { await chamarUsuarios({ acao: 'senha', ...dados }); },
      async excluir(dados) { await chamarUsuarios({ acao: 'excluir', ...dados }); },
    },
  };

  async function chamarUsuarios(corpo) {
    const { data, error } = await sb.functions.invoke('usuarios', { body: corpo });
    if (!error) return data;
    const status = error.context?.status;
    let msg = '';
    try { msg = (await error.context.json())?.erro || ''; } catch { /* corpo não é JSON */ }
    if (!msg && status === 404) {
      msg = 'A função "usuarios" ainda não foi publicada no Supabase (Edge Functions).';
    }
    if (!msg && error.name === 'FunctionsFetchError') {
      msg = 'Não foi possível falar com a função "usuarios". Confira a conexão e se ela foi publicada.';
    }
    throw new Error(msg || error.message);
  }
}

// ---------------------------------------------------------- Demonstração sob demanda
// A demonstração fica em api-demo.js, fora do pacote de produção. Aqui um proxy adia cada
// chamada até o módulo carregar; `demo`, aoMudarSessao e assinar são síncronos.
function criarApiDemoSobDemanda() {
  let real = null;
  const pronto = import('./api-demo.js').then((m) => { real = m.criarApiDemo(); });
  const adiar = (caminho) => new Proxy(() => {}, {
    get: (_, k) => (k === 'then' ? undefined : adiar([...caminho, k])),
    apply: async (_, __, args) => {
      await pronto;
      const pai = caminho.slice(0, -1).reduce((o, k) => o[k], real);
      return pai[caminho.at(-1)](...args);
    },
  });
  const assinatura = (nome) => (cb) => {
    let off = null; let cancelado = false;
    pronto.then(() => { if (!cancelado) off = real[nome](cb); });
    return () => { cancelado = true; if (typeof off === 'function') off(); };
  };
  return new Proxy({
    demo: true,
    usuarios: adiar(['usuarios']),
    chegada: import.meta.env.VITE_APK === '1' ? null : adiar(['chegada']),
    aoMudarSessao: assinatura('aoMudarSessao'),
    assinar: assinatura('assinar'),
  }, { get: (o, k) => (k in o ? o[k] : adiar([k])) });
}

export const api = criarCamadaOffline(MODO_DEMO ? criarApiDemoSobDemanda() : criarApiSupabase());
