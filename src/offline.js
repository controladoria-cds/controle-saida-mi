// Modo offline: o app continua funcionando sem internet e envia tudo quando a rede volta.
//
// Fica por cima da camada de dados (api.js) com a mesma interface, então as telas não
// sabem se estão online. O que faz:
//  - Guarda neste aparelho a última lista recebida do servidor (pendentes e finalizados do
//    dia) e o perfil do login. Sem rede, as telas mostram essa cópia, e o app abre direto
//    na tela de trabalho com o perfil guardado, sem pedir login.
//  - Cadastro, saída e cancelamento feitos sem rede entram numa fila, com a hora real em
//    que aconteceram e um id gerado no aparelho. A fila é aplicada por cima da cópia local:
//    quem registrou já vê o resultado (marcado "não enviado").
//  - Saída sem rede: o lacre digitado é conferido na cópia local. A portaria não recebe o lacre
//    em claro: confere pelo sal + hash (lacre_sal/lacre_hash); balança/admin conferem pelo valor.
//  - A fila é enviada na ordem, quando a rede volta (evento "online", app voltando para a
//    frente, a cada 20 s enquanto houver fila, e logo depois de cada registro).
//  - Reenviar é seguro: o cadastro leva o id do aparelho (id do documento) e api.js aceita
//    de novo uma saída/cancelamento já feito pelo mesmo login.
//  - Só recusa por regra de negócio tira da fila; servidor fora do ar ou login vencido mantêm.
//  - O que o servidor recusar (ex.: a balança cancelou enquanto a portaria estava sem
//    rede) sai da fila e vai para a lista de "não aceitos", mostrada no topo do app.
//
// Onde fica: no APK, armazenamento nativo (@capacitor/preferences); no navegador,
// localStorage. No PC só funciona sem rede se a página já estiver aberta (não há
// service worker: recarregar a página sem internet não abre o site).
import { Preferences } from '@capacitor/preferences';
import {
  semConexao, campoDaData, ehApp, ehErroDeRede, ehTemporario, hashLacre, hojeISO, inicioDoDia, normalizarLacre,
  validarMotivo, validarNovo,
} from './util.js';

const LIMITE_MS = 10000; // sem resposta nesse tempo, trata como sem rede
const LIMITE_LONGO_MS = 5 * 60000; // apagar histórico e exportar: muitas gravações/leituras
const INTERVALO_FILA_MS = 20000;
const ESGOTOU = Symbol('tempo esgotado');
const OUTRO_LOGIN = 'Registrado por outro login neste aparelho; não foi enviado.';

const armazem = ehApp()
  ? {
    ler: async (k) => (await Preferences.get({ key: k })).value,
    gravar: (k, v) => Preferences.set({ key: k, value: v }),
  }
  : {
    ler: async (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    // Sem try/catch: cota cheia/modo privado sobe como erro para a tela avisar (a fila não some calada).
    gravar: async (k, v) => { localStorage.setItem(k, v); },
  };

function novoId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  // Reserva (contexto sem crypto.randomUUID): uuid v4 com Math.random.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : ((r & 0x3) | 0x8)).toString(16);
  });
}

const vazio = () => ({
  email: null, // login a que esta cópia pertence
  perfil: null,
  pendentes: [],
  finalizados: [],
  atualizadoEm: null, // última resposta do servidor (para mostrar "dados de HH:MM")
  fila: [], // { id, tipo: 'criar'|'saida'|'cancelar', quando, placa, registro?, lacre?, observacao?, motivo?, tentado? }
  mapa: {}, // id do aparelho (cadastro) -> id no servidor, depois de enviado
  rejeitadas: [], // operações recusadas pelo servidor: { ...op, erro, em }
});

export function criarCamadaOffline(base) {
  const CHAVE = base.demo ? 'csmi-offline-demo-v1' : 'csmi-offline-v1';
  let estado = vazio();
  let online = navigator.onLine !== false;
  let enviando = false;
  let falha = null; // último erro temporário do servidor (não de rede) que segurou a fila
  const ouvintesEstado = new Set();
  const ouvintesDados = new Set();
  let pararBase = null;

  const pronto = (async () => {
    let t = null;
    try {
      t = await armazem.ler(CHAVE);
      if (t) estado = { ...vazio(), ...JSON.parse(t) };
    } catch {
      // Cópia corrompida: guarda o texto em outra chave (a fila pode ser recuperada à mão) e começa vazia.
      if (t) { try { await armazem.gravar(`${CHAVE}-corrompido`, t); } catch { /* sem espaço */ } }
    }
  })();

  const gravar = () => armazem.gravar(CHAVE, JSON.stringify(estado));

  // Outra aba do navegador mexeu na fila: recarrega para não sobrescrever.
  if (!ehApp()) {
    window.addEventListener('storage', (e) => {
      if (e.key !== CHAVE || !e.newValue) return;
      try { estado = { ...vazio(), ...JSON.parse(e.newValue) }; } catch { return; }
      emitirEstado(); notificarDados();
    });
  }

  function resumo() {
    return {
      online,
      enviando,
      falha,
      naFila: estado.fila.length,
      rejeitadas: estado.rejeitadas.length,
      atualizadoEm: estado.atualizadoEm,
    };
  }
  function emitirEstado() { const r = resumo(); ouvintesEstado.forEach((f) => f(r)); }
  function notificarDados() { ouvintesDados.forEach((f) => f()); }

  function marcarOnline(valor) {
    if (online === valor) return;
    online = valor;
    emitirEstado();
    if (valor) {
      // A rede voltou: envia a fila. O tempo real reconecta sozinho.
      sincronizar();
      notificarDados();
    }
  }

  /** Chama o servidor com limite de tempo; erro de rede vira SemConexao. */
  async function viaRede(fn, limite = LIMITE_MS) {
    if (navigator.onLine === false) {
      marcarOnline(false);
      throw semConexao();
    }
    let r;
    let t;
    try {
      r = await Promise.race([
        fn(),
        new Promise((resolver) => { t = setTimeout(() => resolver(ESGOTOU), limite); }),
      ]);
    } catch (e) {
      if (ehErroDeRede(e)) { marcarOnline(false); throw semConexao(); }
      marcarOnline(true); // o servidor respondeu (com uma recusa)
      throw e;
    } finally {
      clearTimeout(t);
    }
    if (r === ESGOTOU) { marcarOnline(false); throw semConexao(); }
    marcarOnline(true);
    return r;
  }

  const nomeAtual = () => estado.perfil?.nome || '';
  const chave = (id) => String(id);

  function registroDoCadastro(op) {
    return {
      id: `local-${op.id}`, placa: op.placa, lacre: op.lacre, observacao: op.observacao || null,
      status: 'pendente', criado_em: op.quando, criado_por_nome: nomeAtual(),
      saida_em: null, saida_por_nome: null, cancelado_em: null, cancelado_por_nome: null,
      motivo_cancelamento: null, _local: true,
    };
  }

  /** id que a tela tem em mãos -> id no servidor (ou null se o cadastro ainda não subiu). */
  function resolver(id) {
    const k = chave(id);
    if (!k.startsWith('local-')) return id;
    return estado.mapa[k.slice(6)] ?? null;
  }

  /**
   * Junta linhas do servidor (ou da cópia), a fila ainda não enviada e o filtro da consulta.
   * Registros mexidos pela fila saem com _local: true.
   */
  function mesclar(linhas, filtro = () => true) {
    const mapa = new Map();
    for (const r of [...estado.pendentes, ...estado.finalizados]) mapa.set(chave(r.id), { r, daConsulta: false });
    for (const r of linhas) mapa.set(chave(r.id), { r, daConsulta: true });
    const achar = (id) => {
      const real = resolver(id);
      return mapa.get(chave(real ?? id));
    };
    for (const op of estado.fila) {
      if (op.tipo === 'criar') {
        const r = registroDoCadastro(op);
        mapa.set(r.id, { r, daConsulta: true });
        continue;
      }
      const item = achar(op.registro);
      if (!item) continue;
      const mudanca = op.tipo === 'saida'
        ? { status: 'liberado', saida_em: op.quando, saida_por_nome: nomeAtual() }
        : {
          status: 'cancelado', cancelado_em: op.quando, cancelado_por_nome: nomeAtual(),
          motivo_cancelamento: op.motivo || null,
        };
      item.r = { ...item.r, ...mudanca, _local: true };
      item.daConsulta = true;
    }
    return [...mapa.values()]
      .filter((x) => x.daConsulta)
      .map((x) => x.r)
      .filter(filtro)
      .sort((a, b) => b.criado_em.localeCompare(a.criado_em));
  }

  /** Atualiza a cópia local com um registro que o servidor devolveu. */
  function aplicarResultado(r) {
    if (!r || r.id == null) return;
    const k = chave(r.id);
    // Balança/admin já tinham o lacre em claro; o servidor pode devolver o registro sem ele.
    r = { ...r, lacre: r.lacre ?? [...estado.pendentes, ...estado.finalizados].find((x) => chave(x.id) === k)?.lacre ?? null };
    estado.pendentes = estado.pendentes.filter((x) => chave(x.id) !== k);
    estado.finalizados = estado.finalizados.filter((x) => chave(x.id) !== k);
    if (r.status === 'pendente') estado.pendentes.unshift(r);
    else estado.finalizados.unshift(r);
  }

  /** Envia uma operação ao servidor (direto ou pela fila). */
  async function enviar(op) {
    if (op.tipo === 'criar') {
      try {
        return await base.criar(
          { placa: op.placa, lacre: op.lacre, observacao: op.observacao },
          { idCliente: op.id, quando: op.quando },
        );
      } catch (e) {
        // Recusa depois de um envio que talvez tenha chegado (resposta perdida): se o
        // cadastro com este id já existe, deu certo da primeira vez.
        if (ehTemporario(e)) throw e;
        const ja = await base.buscarPorIdCliente(op.id).catch((e2) => {
          if (ehTemporario(e2)) throw e2; // sem resposta não dá para saber: fica na fila
          return null;
        });
        if (ja) return ja;
        throw e;
      }
    }
    const id = resolver(op.registro);
    if (id == null) throw new Error('O cadastro desta saída não foi aceito pelo servidor.');
    if (op.tipo === 'saida') return base.registrarSaida(id, op.lacre, { quando: op.quando });
    return base.cancelar(id, op.motivo, { quando: op.quando });
  }

  /** Confere sem rede o que o servidor conferiria (lacre, status, placa repetida). */
  async function conferirSemRede(op) {
    const pendentes = mesclar([...estado.pendentes, ...estado.finalizados], (s) => s.status === 'pendente');
    if (op.tipo === 'criar') {
      if (pendentes.some((s) => s.placa === op.placa)) throw new Error('Esta placa já está aguardando saída.');
      return;
    }
    const todos = mesclar([...estado.pendentes, ...estado.finalizados]);
    const real = resolver(op.registro);
    const r = todos.find((s) => chave(s.id) === chave(op.registro) || (real != null && chave(s.id) === chave(real)));
    if (!r) throw new Error('Registro não encontrado.');
    if (r.status !== 'pendente') {
      throw new Error(op.tipo === 'saida'
        ? 'Este veículo não está mais aguardando saída.'
        : 'Só dá para cancelar o que ainda aguarda saída.');
    }
    if (op.tipo === 'saida') {
      // Sem lacre nem hash na cópia (não deveria ocorrer): deixa o servidor conferir ao enviar.
      // lacre_hash é só um prefixo (3 hex): 1 em 4096 passa aqui e o servidor revalida ao enviar.
      // Sem crypto.subtle também aprova: o servidor confere.
      const confere = r.lacre != null ? normalizarLacre(r.lacre) === normalizarLacre(op.lacre)
        : r.lacre_hash && globalThis.crypto?.subtle ? (await hashLacre(r.lacre_sal, op.lacre)).startsWith(r.lacre_hash) : true;
      if (!confere) throw new Error('Lacre não confere. Confira o lacre ou chame a balança.');
    }
  }

  /** Tenta enviar já; sem rede (ou com fila na frente), guarda na fila. */
  async function enviarOuGuardar(op) {
    await pronto;
    const dependeDeCadastroLocal = op.registro != null && resolver(op.registro) == null;
    if (!estado.fila.length && !dependeDeCadastroLocal) {
      try {
        // Direto: vale a hora do servidor (o relógio do aparelho pode estar errado).
        const r = await viaRede(() => { op.tentado = true; return enviar({ ...op, quando: null }); });
        aplicarResultado(r);
        estado.atualizadoEm = new Date().toISOString();
        await gravar().catch(() => {}); // o servidor já aceitou: falha de cópia local não vira erro na tela
        notificarDados();
        return r;
      } catch (e) {
        if (!ehTemporario(e)) throw e;
      }
    }
    await conferirSemRede(op);
    estado.fila.push(op);
    try { await gravar(); } catch (e) { estado.fila.pop(); throw e; } // sem gravar, a operação não fica na fila em memória
    emitirEstado();
    notificarDados();
    setTimeout(sincronizar, 0);
    const lista = mesclar([], () => true);
    const alvo = op.tipo === 'criar' ? `local-${op.id}` : chave(op.registro);
    return { ...(lista.find((s) => chave(s.id) === alvo) || {}), _local: true, _naFila: true };
  }

  let sincronizando = null;
  /**
   * Envia a fila em ordem; recusas vão para "não aceitos". permission-denied sem causa segura só a
   * placa daquela operação (ela fica na fila); os outros erros temporários param o envio.
   */
  function sincronizar() {
    if (sincronizando) return sincronizando;
    sincronizando = (async () => {
      await pronto;
      if (!estado.fila.length) return;
      enviando = true;
      emitirEstado();
      let mudou = false;
      const presas = new Set(); // placas e ids de saída parados nesta rodada
      const presa = (o) => presas.size > 0 && (!o.placa || presas.has(o.placa) || presas.has(chave(o.registro)));
      try {
        while (estado.fila.length) {
          // Outro login entrou e perfil() ainda não separou a fila: não enviar em nome dele.
          if (await base.emailSalvo() !== estado.email) break;
          const op = estado.fila.find((o) => !presa(o));
          if (!op) break; // o que resta está preso, ou a fila mudou durante a espera
          let r;
          try {
            r = await viaRede(async () => {
              if (!op.tentado) {
                op.tentado = true; // gravado antes do envio: o app pode fechar sem ver a resposta
                await gravar().catch(() => {});
              }
              return enviar(op);
            });
          } catch (e) {
            if (ehTemporario(e)) {
              falha = ehErroDeRede(e) ? null : e.message;
              if (e.code !== 'permission-denied') break;
              if (op.placa) presas.add(op.placa);
              presas.add(op.tipo === 'criar' ? `local-${op.id}` : chave(op.registro));
              continue;
            }
            estado.rejeitadas.push({ ...op, erro: e.message, em: new Date().toISOString() });
            estado.fila = estado.fila.filter((o) => o.id !== op.id);
            mudou = true;
            await gravar();
            continue;
          }
          if (!presas.size) falha = null;
          if (op.tipo === 'criar') estado.mapa[op.id] = r.id;
          aplicarResultado(r);
          estado.fila = estado.fila.filter((o) => o.id !== op.id);
          estado.atualizadoEm = new Date().toISOString();
          mudou = true;
          await gravar();
        }
        // Mantém só os últimos 200 ids traduzidos (bastam para telas abertas há pouco).
        const ids = Object.keys(estado.mapa);
        if (ids.length > 200) {
          for (const k of ids.slice(0, ids.length - 200)) delete estado.mapa[k];
          await gravar();
        }
      } catch (e) {
        console.error(e); // gravar() falhou (cota): a fila segue na memória e o reenvio é seguro (id_cliente).
      } finally {
        enviando = false;
        sincronizando = null;
        emitirEstado();
        if (mudou) notificarDados();
      }
    })();
    return sincronizando;
  }

  // Gatilhos do envio: rede voltou, app voltou para a frente e, enquanto houver fila, de 20 em 20 s.
  window.addEventListener('online', () => { sincronizar(); notificarDados(); });
  window.addEventListener('offline', () => marcarOnline(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sincronizar();
  });
  setInterval(() => { if (estado.fila.length) sincronizar(); }, INTERVALO_FILA_MS);
  pronto.then(() => { if (estado.fila.length) sincronizar(); });

  const lerComCopia = async (consulta, guardar, filtro) => {
    await pronto;
    let linhas;
    try {
      linhas = await viaRede(consulta);
      if (guardar) {
        guardar(linhas);
        estado.atualizadoEm = new Date().toISOString();
        await gravar().catch(() => {}); // cópia é só cache: falha de gravação não derruba a leitura
      }
    } catch (e) {
      if (!ehTemporario(e)) throw e; // inclui login não reconhecido: a lista não some
      return mesclar([...estado.pendentes, ...estado.finalizados], filtro);
    }
    return mesclar(linhas, filtro);
  };

  const filtroDe = ({ status = null, desde = null, ate = null }) => {
    const campo = campoDaData(status);
    return (s) => (!status || s.status === status) && (!desde || s[campo] >= desde) && (!ate || s[campo] < ate);
  };

  return {
    demo: base.demo,
    usuarios: base.usuarios, // aba Usuários: só online
    chegada: base.chegada, // Chegada de Veículo: só online
    aoMudarSessao: (cb) => base.aoMudarSessao(cb),
    entrar: (email, senha) => base.entrar(email, senha),
    async trocarSenha(senha, atual) {
      await base.trocarSenha(senha, atual);
      if (estado.perfil) { estado.perfil = { ...estado.perfil, trocar_senha: false }; await gravar(); }
    },

    async sessao() {
      await pronto;
      try {
        return await base.sessao();
      } catch (e) {
        if (!ehErroDeRede(e)) throw e;
        const email = await base.emailSalvo();
        if (email && estado.email === email && estado.perfil) {
          marcarOnline(false);
          return { email, offline: true };
        }
        throw e;
      }
    },

    async perfil() {
      await pronto;
      try {
        const p = await viaRede(() => base.perfil());
        const email = await base.emailSalvo();
        if (!email) return null; // sem login não dá para dizer de quem é a fila
        if (estado.email !== email) {
          // Outro login neste aparelho: a fila do anterior não pode subir com este login.
          const antigas = [...estado.rejeitadas, ...estado.fila].map((op) => ({
            ...op, erro: OUTRO_LOGIN, em: new Date().toISOString(),
          }));
          estado = { ...vazio(), rejeitadas: antigas };
          estado.email = email;
        }
        estado.perfil = p;
        await gravar().catch(() => {});
        emitirEstado();
        return p;
      } catch (e) {
        if (ehTemporario(e) && estado.perfil && estado.email === await base.emailSalvo()) return estado.perfil;
        throw e;
      }
    },

    async sair() {
      await pronto;
      estado = vazio();
      await gravar().catch(() => {});
      emitirEstado();
      await base.sair();
    },

    async listar(q = {}) {
      const { status = null, desde = null, ate = null } = q;
      const filtro = filtroDe(q);
      const guardar = status === 'pendente' && !desde && !ate
        ? (linhas) => { estado.pendentes = linhas; }
        : null;
      return lerComCopia(() => base.listar(q), guardar, filtro);
    },

    /** Tudo o que o filtro pega, sem o teto de 500 da tela. Só com internet. */
    async listarTudo(q = {}) {
      await pronto;
      let linhas;
      try {
        linhas = await viaRede(() => base.listar({ ...q, limite: Infinity }), LIMITE_LONGO_MS);
      } catch (e) {
        if (ehErroDeRede(e)) throw new Error('Sem internet: exportar precisa de conexão.');
        throw e;
      }
      return mesclar(linhas, filtroDe(q));
    },

    async finalizadosDesde(desde) {
      const filtro = (s) => (s.status === 'liberado' && s.saida_em >= desde)
        || (s.status === 'cancelado' && s.cancelado_em >= desde);
      return lerComCopia(() => base.finalizadosDesde(desde),
        desde === inicioDoDia(hojeISO()) ? (linhas) => { estado.finalizados = linhas; } : null, filtro);
    },

    async criar(dados) {
      const { placa, lacre } = validarNovo(dados);
      const observacao = String(dados.observacao || '').trim() || null;
      return enviarOuGuardar({
        id: novoId(), tipo: 'criar', quando: new Date().toISOString(), placa, lacre, observacao, tentado: false,
      });
    },

    async registrarSaida(id, lacreConferido) {
      await pronto;
      const r = mesclar([...estado.pendentes, ...estado.finalizados]).find((s) => chave(s.id) === chave(id));
      return enviarOuGuardar({
        id: novoId(), tipo: 'saida', quando: new Date().toISOString(), placa: r?.placa || '',
        registro: id, lacre: lacreConferido,
      });
    },

    async cancelar(id, motivoDigitado) {
      const motivo = validarMotivo(motivoDigitado);
      await pronto;
      const k = chave(id);
      // Cadastro que nunca foi enviado: basta tirá-lo da fila. Se já houve tentativa, pode estar no
      // servidor (resposta perdida): o cancelamento entra na fila atrás dele.
      if (k.startsWith('local-')) {
        const idOp = k.slice(6);
        const cadastro = estado.fila.find((o) => o.id === idOp);
        if (cadastro?.tentado === false) {
          estado.fila = estado.fila.filter((o) => o.id !== idOp && chave(o.registro) !== k);
          await gravar();
          emitirEstado();
          notificarDados();
          return { ...registroDoCadastro(cadastro), status: 'cancelado' };
        }
      }
      const r = mesclar([...estado.pendentes, ...estado.finalizados]).find((s) => chave(s.id) === k);
      return enviarOuGuardar({
        id: novoId(), tipo: 'cancelar', quando: new Date().toISOString(), placa: r?.placa || '',
        registro: id, motivo,
      });
    },

    /** Só com internet: apaga no servidor e limpa a cópia local do mesmo jeito. */
    async apagarHistorico(opcoes = {}) {
      await pronto;
      let n;
      try {
        n = await viaRede(() => base.apagarHistorico(opcoes), LIMITE_LONGO_MS);
      } catch (e) {
        if (ehErroDeRede(e)) throw new Error('Sem internet: apagar o histórico precisa de conexão.');
        throw e;
      }
      estado.finalizados = [];
      if (opcoes.incluirPendentes) estado.pendentes = [];
      await gravar();
      notificarDados();
      return n;
    },

    /** cb a cada mudança (servidor em tempo real ou fila local). Devolve função para parar. */
    assinar(cb) {
      ouvintesDados.add(cb);
      if (!pararBase) pararBase = base.assinar(notificarDados);
      return () => {
        ouvintesDados.delete(cb);
        if (!ouvintesDados.size && pararBase) { pararBase(); pararBase = null; }
      };
    },

    // ---- estado do envio (faixa no topo do app)
    estadoEnvio: resumo,
    aoMudarEstadoEnvio(cb) { ouvintesEstado.add(cb); cb(resumo()); return () => ouvintesEstado.delete(cb); },
    sincronizar,
    rejeitadas: () => estado.rejeitadas.map((o) => ({ ...o, reenviavel: o.erro !== OUTRO_LOGIN })),
    /** Volta para a frente da fila (era a posição dela), junto com o cadastro de que depende e o que depende dele. */
    async retentarRejeitada(id) {
      const alvo = estado.rejeitadas.find((o) => o.id === id);
      if (!alvo || alvo.erro === OUTRO_LOGIN) return;
      const local = alvo.tipo === 'criar' ? `local-${alvo.id}` : chave(alvo.registro);
      const volta = (o) => o.erro !== OUTRO_LOGIN
        && (o.id === id || (local.startsWith('local-') && (`local-${o.id}` === local || chave(o.registro) === local)));
      const voltam = estado.rejeitadas.filter(volta).map(({ erro, em, ...op }) => op);
      estado.rejeitadas = estado.rejeitadas.filter((o) => !volta(o));
      estado.fila = [...voltam, ...estado.fila];
      await gravar();
      emitirEstado();
      notificarDados();
      await sincronizar();
    },
    async dispensarRejeitada(id) {
      estado.rejeitadas = estado.rejeitadas.filter((o) => o.id !== id);
      await gravar();
      emitirEstado();
    },
  };
}
