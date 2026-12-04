// Backend de demonstração (localStorage). Só é carregado por import() quando não há Supabase
// configurado (MODO_DEMO), para não ir no pacote de produção.
import { semConexao, normalizarLacre, validarMotivo, validarNovo } from './util.js';
import { criarChegadaDemo, finalizarChegadaDemo } from './chegada/api.js';

export function criarApiDemo() {
  const CHAVE = 'csmi-demo-v1';
  // Usuários de teste fixos (qualquer senha). Os criados pela aba Usuários exigem a senha dada.
  const FIXOS = [
    { id: 'demo-balanca', email: 'balanca@demo', nome: 'Balança (demo)', papel: 'balança' },
    { id: 'demo-portaria', email: 'portaria@demo', nome: 'Portaria (demo)', papel: 'portaria' },
    { id: 'demo-admin', email: 'admin@demo', nome: 'Admin (demo)', papel: 'admin', pode_apagar_historico: true },
  ];
  const ouvintes = new Set();
  const ouvintesSessao = new Set();
  // Só no modo dev: window.__semRede = true (ou sessionStorage "__semRede" = "1", que vale
  // também ao recarregar a página) simula a falta de internet, para testar o modo offline.
  const rede = () => {
    if (!import.meta.env.DEV) return;
    let semRede = !!window.__semRede;
    try { semRede = semRede || sessionStorage.getItem('__semRede') === '1'; } catch { /* ok */ }
    if (semRede) throw semConexao();
  };
  // Hora vinda do aparelho: entre 7 dias atrás e agora (mesma regra do schema.sql).
  const limitarHora = (quando, minimo = null) => {
    const agora = Date.now();
    let t = quando ? new Date(quando).getTime() : agora;
    if (!Number.isFinite(t) || t > agora + 5 * 60000 || t < agora - 7 * 86400000) t = agora;
    t = Math.min(t, agora);
    if (minimo) t = Math.max(t, new Date(minimo).getTime());
    return new Date(t).toISOString();
  };

  const novo = () => ({ seq: 0, saidas: [], email: null });
  const ler = () => {
    let db;
    try { db = JSON.parse(localStorage.getItem(CHAVE)) || novo(); } catch { db = novo(); }
    if (!Array.isArray(db.usuarios)) {
      const agora = new Date().toISOString();
      db.usuarios = FIXOS.map((u) => ({ ...u, senha: null, criado_em: agora, ultimo_acesso: null }));
    }
    return db;
  };
  const gravar = (db) => {
    try { localStorage.setItem(CHAVE, JSON.stringify(db)); } catch { /* modo privado */ }
    ouvintes.forEach((f) => f());
  };
  // Outra aba mexeu nos dados: avisa as telas desta aba também.
  window.addEventListener('storage', (e) => { if (e.key === CHAVE) ouvintes.forEach((f) => f()); });

  const usuario = () => {
    const db = ler();
    const u = db.usuarios.find((x) => x.email === db.email);
    // admin@demo pode apagar o histórico (usuários demo gravados antes disso também).
    return u && u.papel
      ? { nome: u.nome, papel: u.papel, pode_apagar_historico: !!u.pode_apagar_historico || u.id === 'demo-admin',
        trocar_senha: !!u.trocar_senha }
      : null;
  };
  const exigirAdmin = () => {
    const db = ler();
    const u = db.usuarios.find((x) => x.email === db.email);
    if (!u) throw new Error('Sessão expirada. Entre de novo.');
    if (u.papel !== 'admin') throw new Error('Só o administrador pode gerenciar usuários.');
    return { db, eu: u };
  };
  const validarSenha = (s) => {
    if (typeof s !== 'string' || s.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
    return s;
  };
  const PAPEIS = ['balança', 'portaria', 'admin'];
  const exigir = (...papeis) => {
    const u = usuario();
    if (!u) throw new Error('Sessão expirada. Entre de novo.');
    if (!papeis.includes(u.papel) && u.papel !== 'admin') throw new Error('Seu usuário não tem permissão para isso.');
    return u;
  };

  return {
    demo: true,
    async sessao() {
      const e = ler().email;
      if (e) rede(); // como no Supabase: sessão salva + sem rede = SemConexao
      return e ? { email: e } : null;
    },
    async emailSalvo() { return ler().email; },
    async entrar(email, senha) {
      rede();
      const e = email.trim().toLowerCase();
      const db = ler();
      const u = db.usuarios.find((x) => x.email === e);
      if (!u) throw new Error('No modo demonstração use balanca@demo, portaria@demo ou admin@demo.');
      if (u.senha && u.senha !== senha) throw new Error('E-mail ou senha incorretos.');
      u.ultimo_acesso = new Date().toISOString();
      db.email = e; gravar(db);
      ouvintesSessao.forEach((f) => f());
    },
    chegada: import.meta.env.VITE_APK === '1' ? null : criarChegadaDemo(() => usuario()?.papel),
    async sair() { const db = ler(); db.email = null; gravar(db); ouvintesSessao.forEach((f) => f()); },
    aoMudarSessao(cb) { ouvintesSessao.add(cb); },
    async perfil() { rede(); return usuario(); },
    async trocarSenha(senha) {
      rede();
      const db = ler();
      const u = db.usuarios.find((x) => x.email === db.email);
      if (!u) throw new Error('Sessão expirada. Entre de novo.');
      u.senha = validarSenha(senha); u.trocar_senha = false;
      gravar(db);
    },
    async listar({ status = null, desde = null, ate = null } = {}) {
      rede();
      return ler().saidas
        .filter((s) => (!status || s.status === status)
          && (!desde || s.criado_em >= desde) && (!ate || s.criado_em < ate))
        .sort((a, b) => b.criado_em.localeCompare(a.criado_em));
    },
    async finalizadosDesde(desde) {
      rede();
      return ler().saidas
        .filter((s) => (s.saida_em && s.saida_em >= desde) || (s.cancelado_em && s.cancelado_em >= desde))
        .sort((a, b) => b.criado_em.localeCompare(a.criado_em));
    },
    async buscarPorIdCliente(idCliente) {
      rede();
      return ler().saidas.find((s) => s.id_cliente === idCliente) || null;
    },
    async criar(dados, { idCliente = null, quando = null } = {}) {
      rede();
      const u = exigir('balança');
      const { placa, lacre } = validarNovo(dados);
      const db = ler();
      const ja = idCliente && db.saidas.find((s) => s.id_cliente === idCliente);
      if (ja) return ja; // reenvio do mesmo cadastro
      if (db.saidas.some((s) => s.placa === placa && s.status === 'pendente')) {
        throw new Error('Esta placa já está aguardando saída.');
      }
      const novo = {
        id: ++db.seq, id_cliente: idCliente, placa, lacre,
        observacao: String(dados.observacao || '').trim() || null,
        status: 'pendente', criado_em: limitarHora(quando), criado_por_nome: u.nome,
        saida_em: null, saida_por_nome: null, cancelado_em: null, cancelado_por_nome: null,
        motivo_cancelamento: null,
      };
      db.saidas.push(novo); gravar(db);
      return novo;
    },
    async registrarSaida(id, lacreConferido, { quando = null } = {}) {
      rede();
      const u = exigir('portaria');
      const db = ler();
      const s = db.saidas.find((x) => String(x.id) === String(id));
      if (!s) throw new Error('Registro não encontrado.');
      if (s.status === 'liberado' && s.saida_por_email === db.email) return s; // reenvio
      if (s.status !== 'pendente') throw new Error('Este veículo não está mais aguardando saída.');
      if (normalizarLacre(s.lacre) !== normalizarLacre(lacreConferido)) {
        throw new Error('Lacre não confere. Confira o lacre ou chame a balança.');
      }
      Object.assign(s, {
        status: 'liberado', saida_em: limitarHora(quando, s.criado_em), saida_por_nome: u.nome,
        saida_por_email: db.email,
      });
      gravar(db);
      finalizarChegadaDemo(s.placa, s.saida_em);
      return s;
    },
    async cancelar(id, motivo, { quando = null } = {}) {
      rede();
      const u = exigir('balança');
      const db = ler();
      const s = db.saidas.find((x) => String(x.id) === String(id));
      if (!s) throw new Error('Registro não encontrado.');
      if (s.status === 'cancelado' && s.cancelado_por_email === db.email) return s; // reenvio
      if (s.status !== 'pendente') throw new Error('Só dá para cancelar o que ainda aguarda saída.');
      const m = validarMotivo(motivo);
      Object.assign(s, {
        status: 'cancelado', cancelado_em: limitarHora(quando, s.criado_em),
        cancelado_por_nome: u.nome, cancelado_por_email: db.email, motivo_cancelamento: m,
      });
      gravar(db);
      return s;
    },
    async apagarHistorico({ incluirPendentes = false } = {}) {
      rede();
      if (!usuario()?.pode_apagar_historico) throw new Error('Seu usuário não tem permissão para apagar o histórico.');
      const db = ler();
      const antes = db.saidas.length;
      db.saidas = db.saidas.filter((s) => !incluirPendentes && s.status === 'pendente');
      gravar(db);
      return antes - db.saidas.length;
    },
    assinar(cb) { ouvintes.add(cb); return () => ouvintes.delete(cb); },
    usuarios: {
      async listar() {
        const { db, eu } = exigirAdmin();
        return db.usuarios
          .map(({ senha, ...u }) => ({ ...u, eu: u.id === eu.id }))
          .sort((a, b) => (a.nome || a.email).localeCompare(b.nome || b.email, 'pt-BR'));
      },
      async criar({ email, nome, papel, senha }) {
        const { db } = exigirAdmin();
        const e = String(email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('E-mail inválido.');
        if (!String(nome || '').trim()) throw new Error('Informe o nome.');
        if (!PAPEIS.includes(papel)) throw new Error('Papel inválido.');
        validarSenha(senha);
        if (db.usuarios.some((u) => u.email === e)) throw new Error('Já existe um usuário com este e-mail.');
        db.usuarios.push({
          id: `demo-${Date.now()}`, email: e, nome: nome.trim(), papel, senha, trocar_senha: true,
          criado_em: new Date().toISOString(), ultimo_acesso: null,
        });
        gravar(db);
      },
      async alterar({ id, nome, papel }) {
        const { db, eu } = exigirAdmin();
        const u = db.usuarios.find((x) => x.id === id);
        if (!u) throw new Error('Usuário não encontrado.');
        if (!String(nome || '').trim()) throw new Error('Informe o nome.');
        if (papel !== null && !PAPEIS.includes(papel)) throw new Error('Papel inválido.');
        if (id === eu.id && papel !== 'admin') throw new Error('Você não pode tirar o seu próprio acesso de administrador.');
        u.nome = nome.trim(); u.papel = papel;
        gravar(db);
      },
      async senha({ id, senha }) {
        const { db } = exigirAdmin();
        const u = db.usuarios.find((x) => x.id === id);
        if (!u) throw new Error('Usuário não encontrado.');
        u.senha = validarSenha(senha); u.trocar_senha = true;
        gravar(db);
      },
      async excluir({ id }) {
        const { db, eu } = exigirAdmin();
        if (id === eu.id) throw new Error('Você não pode excluir o seu próprio usuário.');
        db.usuarios = db.usuarios.filter((x) => x.id !== id);
        gravar(db);
      },
    },
  };
}
