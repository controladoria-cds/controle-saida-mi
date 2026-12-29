// Camada de dados. As telas só falam com este módulo.
// Duas implementações com a mesma interface:
//  - Firebase (produção): Auth + Firestore, contrato em docs/modelo-firestore.md.
//  - Demonstração (api-demo.js, carregada sob demanda): localStorage, para testar sem Firebase.
import { deleteApp, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider, connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, inMemoryPersistence, initializeAuth,
  onAuthStateChanged, reauthenticateWithCredential, sendPasswordResetEmail, signInWithEmailAndPassword,
  signOut, updatePassword,
} from 'firebase/auth';
import {
  Timestamp, collection, doc, getDocFromCache, getDocFromServer, getDocsFromServer, limit, onSnapshot, orderBy,
  query, runTransaction, serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { FIREBASE_CONFIG, firebase } from './firebase.js';
import { MODO_DEMO } from './config.js';
import {
  SemConexao, semConexao, campoDaData, hashLacre, hojeISO, inicioDoDia, lacreDe, normalizarLacre, recusa, traduzirErro,
  validarMotivo, validarNovo,
} from './util.js';
import { criarCamadaOffline } from './offline.js';
import { criarChegadaFirebase } from './chegada/api.js';

export { SemConexao };
const ESGOTOU = Symbol('tempo esgotado');

/**
 * Registro de saída (mesmos os mesmos campos de saidas, com datas em ISO):
 * { id, placa, lacre, observacao, status: 'pendente'|'liberado'|'cancelado',
 *   criado_em, criado_por_nome, saida_em, saida_por_nome,
 *   cancelado_em, cancelado_por_nome, motivo_cancelamento }
 * Perfil: { nome, papel: 'balança'|'portaria'|'admin' }
 */

/**
 * Interface das duas implementações abaixo (a camada offline, src/offline.js, fica por cima):
 *  sessao(), emailSalvo(), entrar(), sair(), aoMudarSessao(cb), perfil(),
 *  listar({status, desde, ate, inicio, limite}), finalizadosDesde(desde), buscarPorIdCliente(id),
 *  criar(dados, {idCliente, quando}), registrarSaida(id, lacre, {quando}),
 *  cancelar(id, motivo, {quando}), assinar(cb), trocarSenha(nova, atual), usuarios.{listar,criar,alterar,senha}.
 * idCliente/quando: id gerado no aparelho e hora real da operação feita sem rede.
 */

// ---------------------------------------------------------------- Firebase
const LIMITE_MS = 8000; // Auth sem resposta: desiste e mostra "Sem conexão"
const CHAVE_EMAIL = 'csmi-sessao-email'; // para saber quem está logado antes de o Auth responder
const DIA_MS = 86400000;
const VALIDADE_HISTORICO_MS = 5 * 60000;

const iso = (t) => t?.toDate?.().toISOString() ?? null;
/** Documento de saidas -> registro das telas (lacre entra depois, só para balança/admin). */
const registro = (d) => {
  const x = d.data();
  return {
    ...x, id: d.id, lacre: null, criado_em: iso(x.criado_em), saida_em: iso(x.saida_em), cancelado_em: iso(x.cancelado_em),
  };
};

/**
 * Hora da operação: a do aparelho (fila), dentro da janela que a regra aceita e nunca antes do
 * cadastro; fora disso, a do servidor.
 */
function horaDaOperacao(quando, criadoEm = null) {
  const t = quando ? new Date(quando).getTime() : NaN;
  if (criadoEm && t <= criadoEm.toMillis()) {
    return criadoEm.toMillis() >= Date.now() - 7 * DIA_MS ? criadoEm : serverTimestamp();
  }
  return t >= Date.now() - 7 * DIA_MS && t <= Date.now() + 5 * 60000 ? Timestamp.fromMillis(t) : serverTimestamp();
}

/** Qualquer falha que não seja recusa identificada sai como SemConexao/temporária. */
const seguro = async (fn) => {
  try { return await fn(); } catch (e) { throw traduzirErro(e); }
};
const erroDeCodigo = (code) => Object.assign(new Error(code), { code });

/** Exportado para testar no emulador com auth/db próprios. */
export function criarApiFirebase({ auth, db } = firebase()) {
  const saidas = collection(db, 'saidas');
  const ref = (colecao, id) => doc(db, colecao, String(id));

  let authPronto = false;
  const aguardarAuth = auth.authStateReady().then(() => { authPronto = true; });
  const comLimite = (promessa) => {
    let t;
    return Promise.race([
      promessa,
      new Promise((resolver) => { t = setTimeout(() => resolver(ESGOTOU), LIMITE_MS); }),
    ]).finally(() => clearTimeout(t));
  };
  const emailGravado = () => { try { return localStorage.getItem(CHAVE_EMAIL); } catch { return null; } };
  const gravarEmail = (email) => {
    try {
      if (email) localStorage.setItem(CHAVE_EMAIL, email);
      else localStorage.removeItem(CHAVE_EMAIL);
    } catch { /* sem storage */ }
  };
  const logado = () => {
    if (!auth.currentUser) throw erroDeCodigo('unauthenticated');
    return auth.currentUser;
  };
  /** Perfil lido dentro da transação: nome atual (a regra compara) e função. Sem a função, não é recusa. */
  const eu = async (tx, ...papeis) => {
    const p = (await tx.get(ref('perfis', logado().uid))).data();
    if (!papeis.includes(p?.papel)) throw erroDeCodigo('permission-denied');
    return p;
  };

  // ---- leituras: ouvintes em memória (cota diária de leituras)
  let papel = null;
  const ouvintes = new Set();
  const vivos = new Map(); // nome -> ouvinte
  const lacres = new Map();
  const historico = new Map(); // consulta antiga -> { em, linhas }
  const avisar = () => ouvintes.forEach((f) => f());

  function escutar(nome, filtro) {
    let o = vivos.get(nome);
    if (o && o.filtro === String(filtro[2].valueOf())) return o;
    o?.parar();
    o = { filtro: String(filtro[2].valueOf()), linhas: new Map(), vivo: false, jaViveu: false, espera: [] };
    vivos.set(nome, o);
    o.parar = onSnapshot(query(saidas, where(...filtro)), { includeMetadataChanges: true }, (s) => {
      const vivo = !s.metadata.fromCache;
      const mudou = vivo !== o.vivo || s.docChanges().length > 0;
      o.vivo = vivo;
      o.jaViveu ||= vivo;
      if (mudou) o.linhas = new Map(s.docs.map((d) => [d.id, registro(d)]));
      if (vivo) o.espera.splice(0).forEach((w) => w.ok());
      if (mudou) avisar();
    }, (e) => { // o ouvinte morreu: a próxima leitura cria outro
      if (vivos.get(nome) === o) vivos.delete(nome);
      o.espera.splice(0).forEach((w) => w.falha(e));
    });
    return o;
  }
  const escutarTudo = () => {
    const hoje = Timestamp.fromDate(new Date(inicioDoDia(hojeISO())));
    return [
      escutar('pendentes', ['status', '==', 'pendente']),
      escutar('liberados', ['saida_em', '>=', hoje]),
      escutar('cancelados', ['cancelado_em', '>=', hoje]),
    ];
  };
  /** Pendentes e finalizados de hoje, direto da memória. */
  async function aoVivo() {
    logado();
    const todos = escutarTudo();
    await Promise.all(todos.map((o) => {
      if (o.vivo) return null;
      if (o.jaViveu) throw semConexao();
      return new Promise((ok, falha) => { o.espera.push({ ok, falha }); });
    }));
    return new Map(todos.flatMap((o) => [...o.linhas]));
  }
  /** O que acabei de gravar já aparece, sem esperar o ouvinte. */
  function refletir(r) {
    vivos.forEach((o) => o.linhas.delete(r.id));
    vivos.get({ pendente: 'pendentes', liberado: 'liberados', cancelado: 'cancelados' }[r.status])?.linhas.set(r.id, r);
    return r;
  }
  const esquecer = () => {
    vivos.forEach((o) => o.parar());
    vivos.clear(); lacres.clear(); historico.clear();
    papel = null;
  };

  /** O lacre nunca muda: cache do aparelho primeiro, servidor uma vez. */
  async function comLacre(r) {
    if (papel === 'portaria') return r;
    const lacre = await lacreDe(lacres, r.id, async (id) => {
      const alvo = ref('saidas_lacre', id);
      const d = await getDocFromCache(alvo).catch(() => getDocFromServer(alvo));
      return d.exists() ? d.data().lacre : undefined;
    });
    return { ...r, lacre };
  }

  const lerSaida = async (id) => {
    const d = await getDocFromServer(ref('saidas', id));
    return d.exists() ? registro(d) : null;
  };
  const buscarPorIdCliente = (idCliente) => seguro(async () => {
    const s = await getDocsFromServer(query(saidas, where('id_cliente', '==', idCliente), limit(1)));
    return s.empty ? null : comLacre(registro(s.docs[0]));
  });

  let tinhaUsuario = false;
  const aoSairSozinho = new Set();
  onAuthStateChanged(auth, (u) => {
    if (u) { gravarEmail(u.email); tinhaUsuario = true; return; }
    esquecer();
    if (!tinhaUsuario) return;
    tinhaUsuario = false;
    gravarEmail(null);
    setTimeout(() => aoSairSozinho.forEach((cb) => cb('SIGNED_OUT')), 0);
  });

  return {
    demo: false,
    async sessao() {
      if (await comLimite(aguardarAuth) === ESGOTOU) {
        if (emailGravado()) throw semConexao();
        return null;
      }
      return auth.currentUser ? { email: auth.currentUser.email } : null;
    },
    /** E-mail da sessão gravada (funciona sem rede), ou null. */
    async emailSalvo() {
      return authPronto ? auth.currentUser?.email ?? null : emailGravado();
    },
    async entrar(email, senha) {
      try {
        await signInWithEmailAndPassword(auth, email.trim(), senha);
      } catch (e) {
        if (/invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/.test(e.code)) {
          throw new Error('E-mail ou senha incorretos.');
        }
        if (e.code === 'auth/too-many-requests') throw new Error('Muitas tentativas. Aguarde alguns minutos.');
        if (e.code === 'auth/user-disabled') throw new Error('Este login está desativado.');
        throw traduzirErro(e);
      }
    },
    /** Sai só deste aparelho; funciona sem rede. */
    async sair() {
      tinhaUsuario = false; // saída pedida: não é "sessão revogada"
      gravarEmail(null);
      esquecer();
      await signOut(auth);
    },
    /** cb('SIGNED_OUT') quando a sessão cai sem o botão Sair (login revogado ou excluído). */
    aoMudarSessao(cb) { aoSairSozinho.add(cb); },
    perfil: () => seguro(async () => {
      if (!authPronto && await comLimite(aguardarAuth) === ESGOTOU) throw semConexao();
      if (!auth.currentUser) return null;
      const p = (await getDocFromServer(ref('perfis', auth.currentUser.uid))).data();
      papel = p?.papel ?? null;
      // Último acesso (aba Usuários): no máximo 1 gravação por hora; falhar não atrapalha a entrada.
      if (p && !(p.ultimo_acesso?.toMillis() > Date.now() - 3600e3)) {
        updateDoc(ref('perfis', auth.currentUser.uid), { ultimo_acesso: serverTimestamp() }).catch(() => {});
      }
      return papel ? {
        nome: p.nome, papel, pode_apagar_historico: !!p.pode_apagar_historico, trocar_senha: !!p.trocar_senha,
      } : null;
    }),
    /** O próprio usuário define a senha (confirmando a atual); tira a marca de senha expirada. */
    async trocarSenha(senha, atual) {
      try {
        const u = logado();
        await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, atual));
        await updatePassword(u, senha);
      } catch (e) {
        if (/invalid-credential|wrong-password|invalid-login/.test(e.code)) throw new Error('A senha atual não confere.');
        if (e.code === 'auth/weak-password') throw new Error('Senha nova fraca demais.');
        throw traduzirErro(e);
      }
      try {
        // Transação: sem rede falha na hora, em vez de ficar pendente.
        await runTransaction(db, async (tx) => { tx.update(ref('perfis', auth.currentUser.uid), { trocar_senha: false }); });
      } catch {
        throw new Error('Senha trocada, mas faltou concluir. Repita usando a nova como senha atual.');
      }
    },
    /** status: null = todos; desde/ate: ISO, pela data do status (campoDaData). */
    listar: ({ status = null, desde = null, ate = null, limite = 500 } = {}) => seguro(async () => {
      const campo = campoDaData(status);
      // Exportação (sem teto de linhas): período curto, para não gastar a cota diária de leituras.
      if (!Number.isFinite(limite) && status !== 'pendente'
        && !(desde && (ate ? Date.parse(ate) : Date.now()) - Date.parse(desde) <= 93.5 * DIA_MS)) {
        throw recusa('Exporte no máximo 93 dias por vez. Diminua o período.');
      }
      const linhas = await aoVivo();
      // Pendentes e tudo de hoje em diante já estão na memória; período antigo consulta o servidor.
      if (status !== 'pendente' && !(desde && desde >= inicioDoDia(hojeISO()))) {
        const chave = JSON.stringify([status, desde, ate, limite]);
        let h = historico.get(chave);
        if (!h || Date.now() - h.em > VALIDADE_HISTORICO_MS) {
          const partes = [
            ...(desde ? [where(campo, '>=', Timestamp.fromDate(new Date(desde)))] : []),
            ...(ate ? [where(campo, '<', Timestamp.fromDate(new Date(ate)))] : []),
            orderBy(campo, 'desc'),
            ...(Number.isFinite(limite) ? [limit(limite)] : []),
          ];
          h = { em: Date.now(), linhas: (await getDocsFromServer(query(saidas, ...partes))).docs.map(registro) };
          historico.set(chave, h);
        }
        for (const r of h.linhas) if (!linhas.has(r.id)) linhas.set(r.id, r);
      }
      const achadas = [...linhas.values()]
        .filter((s) => (!status || s.status === status) && (!desde || s[campo] >= desde) && (!ate || s[campo] < ate))
        .sort((a, b) => b[campo].localeCompare(a[campo]))
        .slice(0, limite);
      return Promise.all(achadas.map(comLacre));
    }),
    /** Liberados/cancelados desde uma data (de hoje em diante: memória). */
    finalizadosDesde: (desde) => seguro(async () => {
      let linhas;
      if (desde >= inicioDoDia(hojeISO())) linhas = [...(await aoVivo()).values()];
      else {
        const t = Timestamp.fromDate(new Date(desde));
        const partes = await Promise.all(['saida_em', 'cancelado_em']
          .map((c) => getDocsFromServer(query(saidas, where(c, '>=', t)))));
        linhas = partes.flatMap((p) => p.docs.map(registro));
      }
      return Promise.all(linhas
        .filter((s) => (s.saida_em && s.saida_em >= desde) || (s.cancelado_em && s.cancelado_em >= desde))
        .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
        .map(comLacre));
    }),
    buscarPorIdCliente,
    async criar(dados, { idCliente = null, quando = null } = {}) {
      const { placa, lacre } = validarNovo(dados);
      const observacao = String(dados.observacao || '').trim() || null;
      if (observacao?.length > 200) throw new Error('Observação muito longa (máximo 200 caracteres).');
      return seguro(async () => {
        const id = idCliente || crypto.randomUUID();
        // Da fila: pode já estar no servidor com outro id (saída migrada).
        const ja = quando && await buscarPorIdCliente(id);
        if (ja) return ja;
        const sal = crypto.randomUUID();
        const hash = (await hashLacre(sal, lacre)).slice(0, 3);
        const vazio = normalizarLacre(lacre) === 'VAZIO';
        const trava = ref('placas_pendentes', placa);
        const repetida = () => recusa('Esta placa já está aguardando saída.');
        for (let hora = quando; ; hora = null) {
          try {
            const r = await runTransaction(db, async (tx) => {
              const atual = await tx.get(ref('saidas', id));
              if (atual.exists()) return registro(atual); // reenvio
              if ((await tx.get(trava)).exists()) throw repetida();
              const { nome } = await eu(tx, 'balança', 'admin');
              const novo = {
                placa, observacao, status: 'pendente', lacre_vazio: vazio, lacre_sal: sal, lacre_hash: hash, id_cliente: id,
                criado_em: horaDaOperacao(hora), criado_por: logado().uid, criado_por_nome: nome,
                saida_em: null, saida_por: null, saida_por_nome: null,
                cancelado_em: null, cancelado_por: null, cancelado_por_nome: null, motivo_cancelamento: null,
              };
              tx.set(ref('saidas', id), novo);
              tx.set(ref('saidas_lacre', id), { lacre });
              tx.set(trava, { saida: id });
              return { ...novo, id, criado_em: iso(novo.criado_em) || new Date().toISOString() };
            });
            lacres.set(id, lacre);
            return refletir({ ...r, lacre });
          } catch (e) {
            if (e.code !== 'permission-denied') throw e;
            if (hora) continue; // pode ter sido a hora do aparelho: tenta com a do servidor
            const existe = await lerSaida(id);
            if (existe) return comLacre(existe);
            if ((await getDocFromServer(trava)).exists()) throw repetida();
            throw e;
          }
        }
      });
    },
    registrarSaida: (id, lacreConferido, { quando = null } = {}) => seguro(async () => {
      const uid = logado().uid;
      const alvo = ref('saidas', id);
      const sumiu = () => recusa('Este veículo não está mais aguardando saída.');
      let hora = quando;
      let comChegada = true;
      let falhaDaChegada = null;
      for (;;) {
        let indice = null; // chegada_aberta usada nesta tentativa
        let placa = '';
        try {
          const r = await runTransaction(db, async (tx) => {
            indice = null;
            const d = await tx.get(alvo);
            if (!d.exists()) throw recusa('Registro não encontrado.');
            const s = d.data();
            placa = s.placa;
            if (s.status === 'liberado' && s.saida_por === uid) return registro(d); // reenvio
            if (s.status !== 'pendente') throw sumiu();
            const { nome } = await eu(tx, 'portaria', 'admin');
            const trava = await tx.get(ref('placas_pendentes', placa));
            if (comChegada) {
              const aberta = await tx.get(ref('chegada_aberta', placa));
              if (aberta.exists()) indice = aberta.data().id;
            }
            const saidaEm = horaDaOperacao(hora, s.criado_em);
            const mudanca = { status: 'liberado', saida_em: saidaEm, saida_por: uid, saida_por_nome: nome };
            tx.update(alvo, mudanca);
            tx.update(ref('saidas_lacre', id), {
              conferido: String(lacreConferido), conferido_em: serverTimestamp(), conferido_por: uid,
            });
            if (trava.data()?.saida === d.id) tx.delete(trava.ref);
            if (indice !== null) {
              tx.update(ref('chegadas', indice), { 'ficha.status': 'Finalizado', 'ficha.saida': saidaEm, saida_id: d.id });
              tx.delete(ref('chegada_aberta', placa));
            }
            return { ...registro(d), ...mudanca, saida_em: iso(saidaEm) || new Date().toISOString() };
          });
          if (!comChegada && falhaDaChegada) await auditarChegada(r, falhaDaChegada);
          return refletir(await comLacre(r));
        } catch (e) {
          if (e.code !== 'permission-denied') throw e;
          if (indice !== null) { // a chegada nunca trava a portaria
            falhaDaChegada = { indice, erro: e.message };
            comChegada = false;
            continue;
          }
          if (hora) { hora = null; comChegada = true; continue; }
          // Releitura no servidor: só é recusa com a causa identificada.
          const s = (await getDocFromServer(alvo)).data();
          if (s?.status === 'liberado' && s.saida_por === uid) return lerSaida(id);
          if (s && s.status !== 'pendente') throw sumiu();
          const p = (await getDocFromServer(ref('perfis', uid))).data();
          // Trava apontando outra saída também nega a gravação: não é o lacre, fica na fila.
          const trava = s && (await getDocFromServer(ref('placas_pendentes', s.placa))).data();
          if (s && (!trava || trava.saida === String(id)) && ['portaria', 'admin'].includes(p?.papel)) {
            throw recusa('Lacre não confere. Confira o lacre ou chame a balança.');
          }
          throw e;
        }
      }
    }),
    async cancelar(id, motivoDigitado, { quando = null } = {}) {
      const motivo = validarMotivo(motivoDigitado);
      return seguro(async () => {
        const uid = logado().uid;
        const alvo = ref('saidas', id);
        for (let hora = quando; ; hora = null) {
          try {
            const r = await runTransaction(db, async (tx) => {
              const d = await tx.get(alvo);
              if (!d.exists()) throw recusa('Registro não encontrado.');
              const s = d.data();
              if (s.status === 'cancelado' && s.cancelado_por === uid) return registro(d); // reenvio
              if (s.status !== 'pendente') throw recusa('Só dá para cancelar o que ainda aguarda saída.');
              const { nome } = await eu(tx, 'balança', 'admin');
              const trava = await tx.get(ref('placas_pendentes', s.placa));
              const canceladoEm = horaDaOperacao(hora, s.criado_em);
              const mudanca = {
                status: 'cancelado', cancelado_em: canceladoEm, cancelado_por: uid, cancelado_por_nome: nome,
                motivo_cancelamento: motivo,
              };
              tx.update(alvo, mudanca);
              if (trava.data()?.saida === d.id) tx.delete(trava.ref);
              return { ...registro(d), ...mudanca, cancelado_em: iso(canceladoEm) || new Date().toISOString() };
            });
            return refletir(await comLacre(r));
          } catch (e) {
            if (e.code !== 'permission-denied' || !hora) throw e; // sem causa identificada: fica na fila
          }
        }
      });
    },
    /** Apaga o histórico (só login com pode_apagar_historico). Devolve quantos apagou. Não é atômico. */
    apagarHistorico: ({ incluirPendentes = false } = {}) => seguro(async () => {
      const uid = logado().uid;
      const status = ['liberado', 'cancelado', ...(incluirPendentes ? ['pendente'] : [])];
      const docs = (await getDocsFromServer(query(saidas, where('status', 'in', status)))).docs;
      const datas = docs.map((d) => d.data().criado_em).sort((a, b) => a.toMillis() - b.toMillis());
      const lotes = [];
      const separar = (lista, tamanho) => {
        for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
      };
      separar(docs.filter((d) => d.data().status !== 'pendente'), 25); // a regra limita os acessos por lote
      separar(docs.filter((d) => d.data().status === 'pendente'), 9); // a trava sai no mesmo lote
      for (const [i, lote] of lotes.entries()) {
        await runTransaction(db, async (tx) => {
          const travas = await Promise.all(lote.filter((d) => d.data().status === 'pendente')
            .map((d) => tx.get(ref('placas_pendentes', d.data().placa))));
          const { nome } = await eu(tx, 'balança', 'portaria', 'admin', 'comercial', 'logística');
          const ids = new Set(lote.map((d) => d.id));
          travas.filter((t) => ids.has(t.data()?.saida)).forEach((t) => tx.delete(t.ref));
          lote.forEach((d) => { tx.delete(d.ref); tx.delete(ref('saidas_lacre', d.id)); });
          if (i === lotes.length - 1) {
            tx.set(doc(collection(db, 'auditoria')), {
              quando: serverTimestamp(), quem: uid, quem_nome: nome, acao: 'apagar_historico', quantos: docs.length,
              detalhe: { incluiu_pendentes: !!incluirPendentes, cadastro_de: datas[0], cadastro_ate: datas.at(-1) },
            });
          }
        });
      }
      historico.clear(); lacres.clear();
      return docs.length;
    }),
    /** Chama cb a cada mudança (ouvintes em tempo real). Devolve função para parar. */
    assinar(cb) {
      ouvintes.add(cb);
      if (auth.currentUser) escutarTudo();
      return () => ouvintes.delete(cb);
    },
    chegada: import.meta.env?.VITE_APK === '1' ? null : criarChegadaFirebase(), // só balança e admin (a regra confere); só online
    // Gestão de logins (só admin; firestore.rules confere). Sem excluir: usa-se "Sem acesso".
    usuarios: {
      listar: () => seguro(async () => (await getDocsFromServer(collection(db, 'perfis'))).docs
        .map((d) => ({
          ...d.data(), id: d.id, email: d.data().email || '', eu: d.id === auth.currentUser?.uid,
          ultimo_acesso: d.data().ultimo_acesso?.toDate().toISOString() || null,
        }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))),
      criar: criarUsuario,
      alterar: ({ id, nome, papel: novoPapel }) => seguro(async () => {
        if (!String(nome || '').trim()) throw recusa('Informe o nome.');
        await runTransaction(db, async (tx) => {
          if (!(await tx.get(ref('perfis', id))).exists()) throw recusa('Usuário não encontrado.');
          tx.update(ref('perfis', id), {
            nome: nome.trim(), papel: novoPapel, ...(novoPapel ? {} : { pode_apagar_historico: false }),
          });
        });
      }),
      /** A senha de outra pessoa só muda por e-mail de redefinição. */
      senha: ({ email }) => seguro(async () => {
        if (!email) throw recusa('Este usuário está sem e-mail no cadastro.');
        await sendPasswordResetEmail(auth, email);
      }),
    },
  };

  /** Só registra o problema: a saída já foi gravada. */
  async function auditarChegada(saida, { indice, erro }) {
    try {
      // A portaria não lê chegadas; quem lê (admin) não audita "chegada depois da saída".
      const c = await getDocFromServer(ref('chegadas', indice)).catch(() => null);
      if (c?.data()?.chegada_em?.toDate().toISOString() > saida.saida_em) return;
      const p = (await getDocFromServer(ref('perfis', auth.currentUser.uid))).data();
      await setDoc(doc(collection(db, 'auditoria')), {
        quando: serverTimestamp(), quem: auth.currentUser.uid, quem_nome: p.nome, acao: 'erro_finalizar_chegada',
        quantos: 0, detalhe: { saida: saida.id, placa: saida.placa, erro },
      });
    } catch (e) { console.error(e); }
  }

  /** O Auth web troca de sessão ao criar um login: usa uma segunda instância, descartada em seguida. */
  async function criarUsuario({ email, nome, papel: novoPapel, senha }) {
    const e = String(email || '').trim().toLowerCase();
    if (!String(nome || '').trim()) throw new Error('Informe o nome.');
    if (String(senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
    const outro = initializeApp(FIREBASE_CONFIG, `criar-${Date.now()}`);
    try {
      const authOutro = initializeAuth(outro, { persistence: inMemoryPersistence });
      const emulador = auth.emulatorConfig; // testes no emulador; em produção é null
      if (emulador) connectAuthEmulator(authOutro, `http://${emulador.host}:${emulador.port}`, { disableWarnings: true });
      const { user } = await createUserWithEmailAndPassword(authOutro, e, senha);
      try {
        await runTransaction(db, async (tx) => {
          await tx.get(ref('perfis', user.uid));
          tx.set(ref('perfis', user.uid), {
            nome: nome.trim(), email: e, papel: novoPapel, pode_apagar_historico: false, trocar_senha: true,
            criado_em: serverTimestamp(),
          });
        });
      } catch (erro) {
        // Só apaga o login com o perfil confirmadamente ausente (a gravação pode ter chegado).
        const p = await getDocFromServer(ref('perfis', user.uid)).catch(() => null);
        if (p?.exists()) return;
        if (p) await deleteUser(user).catch(() => {}); // sem perfil, o login ficaria preso no "já existe"
        throw erro;
      }
    } catch (erro) {
      if (erro.code === 'auth/email-already-in-use') throw new Error('Já existe um usuário com este e-mail.');
      if (erro.code === 'auth/invalid-email') throw new Error('E-mail inválido.');
      throw traduzirErro(erro);
    } finally {
      await deleteApp(outro);
    }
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

export const api = criarCamadaOffline(MODO_DEMO ? criarApiDemoSobDemanda() : criarApiFirebase());
