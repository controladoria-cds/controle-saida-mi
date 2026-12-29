// Etapa 7: copia o Supabase para o Firebase (docs/virada.md). Roda no GitHub Actions (migrar.yml).
// Sem --gravar é ensaio: lê e conta, não grava nada. Repetível: IDs fixos, e o destino vira espelho da origem.
// Repositório público: o log só tem contagens e códigos de erro, nunca dados. Nada vai para arquivo.
import { spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { FLUXOS, STATUS, agoraLocal } from '../src/chegada/campos.js';
import { chaveDaFicha, dividir, placasDe } from '../src/chegada/api.js';
import { normalizarLacre } from '../src/util.js';

// Uma consulta só = uma foto consistente do banco.
const lista = (sql) => `(select coalesce(json_agg(t), '[]') from (${sql}) t)`;
const sequencia = (nome) => `(select coalesce(max(last_value), 0) from pg_sequences where schemaname = 'public' and sequencename = '${nome}')`;
const SQL = `select json_build_object(
  'usuarios', ${lista('select id, email, encrypted_password, raw_user_meta_data as meta, banned_until, created_at from auth.users where deleted_at is null')},
  'perfis', ${lista('select * from public.perfis')},
  'saidas', ${lista('select s.*, l.lacre as lacre_valor from public.saidas s left join public.saidas_lacre l on l.id_saida = s.id order by s.id')},
  'auditoria', ${lista('select * from public.auditoria order by id')},
  'chegadas', ${lista('select * from public.chegadas order by id')},
  'itens', ${lista('select chegada_id, origem, dados from public.chegada_itens order by chegada_id, ordem')},
  'importacoes', ${lista('select * from public.chegada_importacoes where concluida order by id')},
  'grupos', ${lista('select g.* from public.chegada_grupos g join public.chegada_importacoes i on i.id = g.importacao_id and i.concluida order by g.importacao_id, g.id')},
  'seq_chegadas', ${sequencia('chegadas_id_seq')},
  'seq_importacoes', ${sequencia('chegada_importacoes_id_seq')})`;

/** Coleções em que o destino deve ficar igual à origem (o que sobrar de uma rodada anterior sai). */
const ESPELHO = ['saidas', 'saidas_lacre', 'placas_pendentes', 'chegada_aberta', 'chegada_chaves', 'chegadas',
  'chegadas_privado', 'chegada_ativas', 'chegada_importacoes'];
// Mesmas chaves de fichaValida (firestore.rules), sem saida e wms: campo a mais travaria a edição.
const FICHA = ['viagem', 'carreta', 'cavalo', 'filial', 'chegada', 'status', 'destino', 'motorista', 'telefone', 'transportadora',
  'cntr', 'tipoCarreta', 'tipoTruck', 'op', 'oe', 'pesoAberto', 'nfPalete', 'cnpj01', 'paletes01', 'cnpj03', 'paletes03', 'observacoes'];

/** Erro com mensagem escrita aqui: a única que vai para o log. */
export class Aviso extends Error {}

/** Teto por documento (o do Firestore é 1 MiB; a conta pelo JSON é aproximada, por isso a folga). */
export const grandes = (etapas, teto = 900000) => Object.values(etapas)
  .flatMap((docs) => [...docs.values()]).filter((d) => Buffer.byteLength(JSON.stringify(d)) > teto).length;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Perfil com id do Supabase que saiu da origem (conta criada no Firebase não tem UUID). */
export const perfilSobrando = (id, caminhos) => UUID.test(id) && !caminhos.has(`perfis/${id}`);

/** Texto do banco -> Date (vira Timestamp no Admin SDK). Sem fuso é hora de Brasília. */
export function data(v) {
  if (!v) return null;
  const s = String(v);
  const d = new Date(/(Z|[+-]\d\d(:?\d\d)?)$/.test(s) ? s : `${s}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** O Firestore não aceita lista dentro de lista (detalhe da auditoria é JSON livre). */
const semListaDupla = (v, dentro = false) => {
  if (Array.isArray(v)) return dentro ? JSON.stringify(v) : v.map((x) => semListaDupla(x, true));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, semListaDupla(x)]));
  return v;
};

export function converterLogin(u) {
  const hash = u.encrypted_password || '';
  return {
    uid: u.id,
    ...(u.email && { email: u.email, emailVerified: true }),
    ...(/^\$2[aby]\$/.test(hash) && { passwordHash: Buffer.from(hash) }),
    disabled: (data(u.banned_until)?.getTime() ?? 0) > Date.now(),
    metadata: { creationTime: (data(u.created_at) || new Date()).toUTCString() },
  };
}

export function converterPerfil(u, p) {
  return {
    nome: String(p?.nome || u.meta?.nome || u.email?.split('@')[0] || 'Sem nome').slice(0, 120),
    email: u.email || '',
    papel: p?.papel ?? null,
    pode_apagar_historico: !!(p?.papel && p.pode_apagar_historico),
    trocar_senha: u.meta?.trocar_senha === true,
    criado_em: data(p?.criado_em || u.created_at),
  };
}

export function converterSaida(s) {
  const lacre = String(s.lacre_valor ?? s.lacre ?? '').trim();
  const sal = s.lacre_sal || randomUUID();
  const hash = s.lacre_hash || createHash('sha256').update(sal + normalizarLacre(lacre)).digest('hex');
  const texto = (v) => v ?? null;
  return {
    lacre: lacre ? { lacre } : null,
    saida: {
      placa: s.placa,
      observacao: s.observacao ? s.observacao.slice(0, 200) : null,
      status: s.status,
      lacre_vazio: !!s.lacre_vazio || normalizarLacre(lacre) === 'VAZIO',
      lacre_sal: sal,
      lacre_hash: hash.slice(0, 3),
      id_cliente: texto(s.id_cliente),
      criado_em: data(s.criado_em), criado_por: texto(s.criado_por), criado_por_nome: texto(s.criado_por_nome),
      saida_em: data(s.saida_em), saida_por: texto(s.saida_por), saida_por_nome: texto(s.saida_por_nome),
      cancelado_em: data(s.cancelado_em), cancelado_por: texto(s.cancelado_por), cancelado_por_nome: texto(s.cancelado_por_nome),
      motivo_cancelamento: texto(s.motivo_cancelamento),
    },
  };
}

export async function converterChegada(c, itens = [], origemNova = new Map()) {
  const original = c.ficha || {};
  const ficha = {};
  for (const k of FICHA) if (original[k] != null) ficha[k] = String(original[k]);
  ficha.status = STATUS.includes(ficha.status) ? ficha.status : STATUS[0]; // inclui o antigo "No Pátio"
  ficha.chegada ||= agoraLocal(data(c.registrado_em) || new Date());
  if (data(original.saida)) ficha.saida = data(original.saida);
  if (original.wms?.status) {
    ficha.wms = { status: original.wms.status, msg: String(original.wms.msg || '').slice(0, 300), em: data(original.wms.em) || data(c.registrado_em) };
  }
  const chave_id = await chaveDaFicha(c.fluxo, ficha);
  return {
    privado: { cpf: String(original.cpf ?? ''), lacre: String(original.lacre ?? '') },
    chegada: {
      seq: c.id, fluxo: c.fluxo, ficha, chave_id,
      itens: itens.map((i) => { const { cpf, lacre, ...d } = i.dados || {}; return d; }),
      origem: origemNova.get(itens[0]?.origem) ?? null,
      chegada_em: data(ficha.chegada) || data(c.registrado_em),
      registrado_em: data(c.registrado_em), registrado_por: c.registrado_por ?? null,
      registrado_por_nome: c.registrado_por_nome ?? null, revisao: 0,
    },
  };
}

/** Banco inteiro -> usuários do Auth e documentos, por etapa na ordem de gravação. */
export async function converter(o) {
  const perfis = new Map(o.perfis.map((p) => [p.id, p]));
  const etapas = {
    perfis: new Map(), saidas_lacre: new Map(), saidas: new Map(), travas: new Map(),
    indices: new Map(), auditoria: new Map(), chegadas: new Map(), relatorios: new Map(),
  };
  const por = (etapa, caminho, dados) => etapas[etapa].set(caminho, dados);

  for (const u of o.usuarios) por('perfis', `perfis/${u.id}`, converterPerfil(u, perfis.get(u.id)));

  for (const s of o.saidas) {
    const { saida, lacre } = converterSaida(s);
    const id = String(s.id);
    if (lacre) por('saidas_lacre', `saidas_lacre/${id}`, lacre);
    por('saidas', `saidas/${id}`, saida);
    if (saida.status === 'pendente') por('travas', `placas_pendentes/${saida.placa}`, { saida: id });
  }

  // Relatórios antes das chegadas (só na memória): a origem das chegadas usa o id novo dos grupos.
  const origemNova = new Map();
  const ativas = {};
  for (const i of o.importacoes) {
    const doImp = o.grupos.filter((g) => g.importacao_id === i.id);
    doImp.forEach((g, n) => origemNova.set(g.id, i.id * 100000 + n));
    const { partes, privado } = dividir(i.id, doImp.map((g) => ({ keys: g.chaves, rows: g.registros })));
    const base = `chegada_importacoes/${i.id}`;
    const contagem = { linhas: i.linhas, ignoradas: i.ignoradas };
    por('relatorios', base, {
      seq: i.id, fluxo: i.fluxo, arquivo: i.arquivo, concluida: true, criado_em: data(i.criado_em), criado_por: i.criado_por ?? null, ...contagem,
    });
    partes.forEach((dados, n) => por('relatorios', `${base}/partes/${n}`, { dados }));
    privado.forEach((dados, n) => por('relatorios', `${base}/privado/${n}`, { dados }));
    // Em ordem de id: a última concluída de cada fluxo fica.
    ativas[i.fluxo] = { importacao: i.id, arquivo: i.arquivo, ...contagem, criado_em: data(i.criado_em) };
  }
  for (const [fluxo, d] of Object.entries(ativas)) por('relatorios', `chegada_ativas/${fluxo}`, d);

  const itens = Map.groupBy(o.itens, (i) => i.chegada_id);
  const abertas = new Map();
  let chavesRepetidas = 0;
  for (const c of o.chegadas) {
    if (!FLUXOS[c.fluxo]) throw new Aviso('Chegada com fluxo desconhecido.');
    const { chegada, privado } = await converterChegada(c, itens.get(c.id), origemNova);
    const id = String(c.id);
    por('chegadas', `chegadas/${id}`, chegada);
    por('chegadas', `chegadas_privado/${id}`, privado);
    if (etapas.chegadas.has(`chegada_chaves/${chegada.chave_id}`)) chavesRepetidas++;
    por('chegadas', `chegada_chaves/${chegada.chave_id}`, { chegada: c.id });
    if (chegada.ficha.status !== STATUS[0]) continue;
    for (const placa of placasDe(chegada.ficha)) {
      if (!abertas.has(placa) || abertas.get(placa).em <= chegada.chegada_em) abertas.set(placa, { id: c.id, em: chegada.chegada_em });
    }
  }
  for (const [placa, { id }] of abertas) por('indices', `chegada_aberta/${placa}`, { id });
  const maximo = (l, seq) => l.reduce((m, x) => Math.max(m, x.id), Number(seq) || 0);
  const ultimoChegada = maximo(o.chegadas, o.seq_chegadas);
  const ultimoImportacao = maximo(o.importacoes, o.seq_importacoes);
  if (ultimoChegada) por('indices', 'contadores/chegada', { ultimo: ultimoChegada });
  if (ultimoImportacao) por('indices', 'contadores/importacao', { ultimo: ultimoImportacao });

  for (const a of o.auditoria) {
    por('auditoria', `auditoria/sql_${a.id}`, {
      quando: data(a.quando), quem: a.quem ?? null, quem_nome: a.quem_nome ?? null,
      acao: a.acao, quantos: a.quantos, detalhe: semListaDupla(a.detalhe || {}),
    });
  }

  return {
    logins: o.usuarios.map(converterLogin),
    etapas, ultimoChegada, ultimoImportacao,
    semPerfil: o.usuarios.filter((u) => !perfis.has(u.id)).length,
    chavesRepetidas,
  };
}

/** Sinais de que o app novo já gravou no destino: rodar de novo apagaria ou sobrescreveria trabalho. */
export function usoNovo({ saidas, origem, contadores, estado, auditoria = [], chegadas = [] }) {
  const pendentes = new Set(origem.saidas.filter((s) => s.status === 'pendente').map((s) => String(s.id)));
  return {
    saidas_novas: saidas.filter((s) => !/^\d+$/.test(s.id)).length,
    saidas_movimentadas: saidas.filter((s) => pendentes.has(s.id) && s.status !== 'pendente').length,
    chegadas_novas: (contadores.chegada ?? 0) > (estado?.ultimo_chegada ?? 0) ? 1 : 0,
    importacoes_novas: (contadores.importacao ?? 0) > (estado?.ultimo_importacao ?? 0) ? 1 : 0,
    auditoria_nova: auditoria.filter((id) => !id.startsWith('sql_')).length,
    chegadas_finalizadas_no_app: chegadas.filter((c) => c.saida_id).length,
  };
}

function lerOrigem() {
  const r = spawnSync('docker', ['run', '--rm', '-e', 'SUPABASE_DB_URL', '-e', 'PGSSLMODE=require', 'postgres:17',
    'sh', '-c', 'exec psql "$SUPABASE_DB_URL" -X -At -v ON_ERROR_STOP=1 -c "$1"', 'sh', SQL],
  { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  // A mensagem do psql pode citar servidor e usuário: não vai para o log.
  if (r.status !== 0) throw new Aviso('Não consegui ler o Supabase: confira SUPABASE_DB_URL (Session pooler, porta 5432).');
  return JSON.parse(r.stdout);
}

const blocos = (l, n) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, (i + 1) * n));
const contar = (etapas) => {
  const n = {};
  for (const caminho of Object.values(etapas).flatMap((m) => [...m.keys()])) {
    const p = caminho.split('/');
    const colecao = p[p.length - 2];
    n[colecao] = (n[colecao] || 0) + 1;
  }
  return n;
};

async function principal(gravar) {
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (!process.env.SUPABASE_DB_URL || !process.env.FIREBASE_SERVICE_ACCOUNT) {
    throw new Aviso('Faltam os segredos SUPABASE_DB_URL / FIREBASE_SERVICE_ACCOUNT.');
  }
  let conta;
  try { conta = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT); } catch { throw new Aviso('FIREBASE_SERVICE_ACCOUNT não é um JSON válido.'); }
  const app = initializeApp({ credential: cert(conta) });
  const auth = getAuth(app);
  const db = getFirestore(app);

  const origem = lerOrigem();
  const plano = await converter(origem);
  console.log('Origem:', JSON.stringify({ logins: plano.logins.length, sem_perfil: plano.semPerfil, ...contar(plano.etapas), chaves_repetidas: plano.chavesRepetidas }));

  // ---- travas de segurança (só leitura)
  const [saidas, contChegada, contImportacao, estado, auditoria, chegadas] = await Promise.all([
    db.collection('saidas').select('status').get(),
    db.doc('contadores/chegada').get(), db.doc('contadores/importacao').get(), db.doc('migracao/estado').get(),
    db.collection('auditoria').listDocuments(), db.collection('chegadas').select('saida_id').get(),
  ]);
  const novo = usoNovo({
    saidas: saidas.docs.map((d) => ({ id: d.id, status: d.get('status') })), origem,
    contadores: { chegada: contChegada.get('ultimo'), importacao: contImportacao.get('ultimo') }, estado: estado.data(),
    auditoria: auditoria.map((r) => r.id), chegadas: chegadas.docs.map((d) => d.data()),
  });
  if (Object.values(novo).some(Boolean)) {
    console.log('Uso do app novo no destino:', JSON.stringify(novo));
    throw new Aviso('O destino já tem movimento do app novo. Nada foi gravado.');
  }

  // O que sobrou de rodadas anteriores (apagado na origem, saída liberada etc.).
  const sobras = [];
  const caminhos = new Set(Object.values(plano.etapas).flatMap((m) => [...m.keys()]));
  for (const c of ESPELHO) sobras.push(...(await db.collection(c).listDocuments()).filter((r) => !caminhos.has(r.path)));
  const loginsSobrando = (await db.collection('perfis').listDocuments()).filter((r) => perfilSobrando(r.id, caminhos));
  sobras.push(...loginsSobrando);
  const uidsSobrando = new Set(loginsSobrando.map((r) => r.id));

  // E-mail igual em outra conta (cadastro aberto): importar criaria duas contas com o mesmo e-mail.
  let conflitos = 0;
  for (const b of blocos(plano.logins.filter((l) => l.email), 100)) {
    const donos = new Map((await auth.getUsers(b.map((l) => ({ email: l.email })))).users.map((u) => [u.email.toLowerCase(), u.uid]));
    conflitos += b.filter((l) => {
      const dono = donos.get(l.email.toLowerCase());
      return dono && dono !== l.uid && !uidsSobrando.has(dono);
    }).length;
  }
  if (conflitos) throw new Aviso(`${conflitos} e-mail(s) já usados por outra conta no Firebase. Exclua essas contas no console e rode de novo.`);

  console.log(`A remover do destino: ${sobras.length} documentos, ${uidsSobrando.size} logins`);

  const enormes = grandes(plano.etapas);
  if (enormes) throw new Aviso(`${enormes} documento(s) acima de 900 mil bytes: não cabem no Firestore. Nada foi gravado.`);

  if (!gravar) {
    console.log('Ensaio: nada foi gravado.');
    return;
  }

  // ---- gravação
  const esperado = contar(plano.etapas);
  let feitos = 0;
  let falhas = 0;
  const erros = new Set();
  for (const b of blocos(plano.logins, 1000)) {
    const r = await auth.importUsers(b, { hash: { algorithm: 'BCRYPT' } });
    feitos += r.successCount;
    falhas += r.failureCount;
    for (const e of r.errors) erros.add(e.error.code);
  }
  console.log(`logins: ${feitos} importados, ${falhas} falhas ${[...erros].join(' ')}`);
  if (falhas) throw new Aviso('Falha ao importar logins; nada além deles foi gravado.');

  for (const r of sobras) await db.recursiveDelete(r);
  const uids = [...uidsSobrando];
  for (const b of blocos(uids, 1000)) {
    if ((await auth.deleteUsers(b)).failureCount) throw new Aviso('Falha ao apagar logins que sobraram.');
  }

  // Antes dos contadores: uma rodada interrompida pode ser repetida sem parecer uso do app novo.
  await db.doc('migracao/estado').set({ ultimo_chegada: plano.ultimoChegada, ultimo_importacao: plano.ultimoImportacao, quando: new Date() });
  for (const [etapa, docs] of Object.entries(plano.etapas)) {
    let ruins = 0;
    const codigos = new Set();
    const falhou = (e) => { ruins++; codigos.add(e.code); };
    if (etapa === 'relatorios') {
      // Partes de até 500 KB: em paralelo estouram o limite de tamanho das requisições.
      for (const [caminho, dados] of docs) await db.doc(caminho).set(dados).catch(falhou);
    } else {
      const w = db.bulkWriter();
      for (const [caminho, dados] of docs) w.set(db.doc(caminho), dados).catch(falhou);
      await w.close();
    }
    console.log(`${etapa}: ${docs.size - ruins} gravados, ${ruins} falhas ${[...codigos].join(' ')}`);
    if (ruins) throw new Aviso(`Falha na etapa ${etapa}.`);
  }

  // ---- verificação por contagem
  let erradas = 0;
  let achados = 0;
  for (const b of blocos(plano.logins, 100)) achados += (await auth.getUsers(b.map((l) => ({ uid: l.uid })))).users.length;
  console.log(`conferência logins: ${achados}/${plano.logins.length}`);
  if (achados !== plano.logins.length) erradas++;
  for (const [colecao, n] of Object.entries(esperado)) {
    const q = ['partes', 'privado'].includes(colecao) ? db.collectionGroup(colecao) : db.collection(colecao);
    const tem = (await q.count().get()).data().count;
    // perfis e auditoria podem ter registros criados fora da migração.
    const ok = ['perfis', 'auditoria'].includes(colecao) ? tem >= n : tem === n;
    console.log(`conferência ${colecao}: ${tem}/${n}${ok ? '' : ' DIFERENTE'}`);
    if (!ok) erradas++;
  }
  if (erradas) throw new Aviso('A conferência por contagem não bateu.');
  console.log('Migração concluída.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  principal(process.argv.includes('--gravar')).catch((e) => {
    // Só as mensagens deste arquivo vão para o log; as das bibliotecas podem citar e-mail, placa ou servidor.
    console.error(e instanceof Aviso ? e.message : `Erro (${e.code || e.constructor.name}).`);
    process.exit(1);
  });
}
