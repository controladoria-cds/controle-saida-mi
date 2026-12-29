// Exporta Firestore + logins para um JSON (o backup.yml cifra em seguida). Log só com contagens.
// Uso: node scripts/backup-firestore.mjs <arquivo> [--completo]. Env: FIREBASE_SERVICE_ACCOUNT.
// Sem --completo, das saídas vão só as dos últimos 35 dias e as pendentes; o resto vai inteiro.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Timestamp -> { __ts: [segundos, nanos] }. */
export function paraJson(v) {
  if (Array.isArray(v)) return v.map(paraJson);
  if (!v || typeof v !== 'object') return v;
  if (typeof v.toDate === 'function') return { __ts: [v.seconds, v.nanoseconds] };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, paraJson(x)]));
}

export function deJson(v, Timestamp) {
  if (Array.isArray(v)) return v.map((x) => deJson(x, Timestamp));
  if (!v || typeof v !== 'object') return v;
  if (v.__ts) return new Timestamp(...v.__ts);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deJson(x, Timestamp)]));
}

/** Sem a permissão de ler hashes, o backup sairia "com sucesso" e sem nenhuma senha. */
export function faltamHashes(usuarios) {
  const oculto = Buffer.from('REDACTED').toString('base64');
  return usuarios.some((u) => u.passwordHash === oculto)
    || (usuarios.some((u) => u.metadata?.lastSignInTime) && !usuarios.some((u) => u.passwordHash));
}
class Aviso extends Error {}

export async function conectar() {
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const fs = await import('firebase-admin/firestore');
  const app = initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  return { auth: getAuth(app), db: fs.getFirestore(app), Timestamp: fs.Timestamp };
}

async function exportar(destino, completo) {
  const { auth, db, Timestamp } = await conectar();
  const docs = {};
  const guardar = (snap) => { for (const d of snap.docs ?? snap) if (d.exists) docs[d.ref.path] = paraJson(d.data()); };

  for (const c of await db.listCollections()) {
    if (!completo && c.id === 'saidas') {
      const corte = Timestamp.fromMillis(Date.now() - 35 * 86400e3);
      for (const campo of ['criado_em', 'saida_em', 'cancelado_em']) guardar(await c.where(campo, '>=', corte).get());
      guardar(await c.where('status', '==', 'pendente').get());
    } else if (!completo && c.id === 'saidas_lacre') {
      continue; // depois das saídas
    } else {
      guardar(await c.get());
    }
  }
  if (!completo) {
    const refs = Object.keys(docs).filter((p) => p.startsWith('saidas/')).map((p) => db.doc(`saidas_lacre/${p.slice(7)}`));
    for (let i = 0; i < refs.length; i += 300) guardar(await db.getAll(...refs.slice(i, i + 300)));
  }
  for (const imp of await db.collection('chegada_importacoes').listDocuments()) {
    for (const sub of await imp.listCollections()) guardar(await sub.get());
  }

  const usuarios = [];
  let pagina;
  do {
    const r = await auth.listUsers(1000, pagina);
    usuarios.push(...r.users.map((u) => u.toJSON()));
    pagina = r.pageToken;
  } while (pagina);
  if (faltamHashes(usuarios)) {
    throw new Aviso('A conta de serviço não lê os hashes de senha: dê a ela o papel "Firebase Authentication Admin".');
  }

  writeFileSync(destino, JSON.stringify({ tipo: completo ? 'completo' : 'diario', gerado_em: new Date().toISOString(), usuarios, docs }));
  console.log(`Exportados ${Object.keys(docs).length} documentos e ${usuarios.length} logins.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [destino, opcao] = process.argv.slice(2);
  exportar(destino, opcao === '--completo').catch((e) => {
    console.error(e instanceof Aviso ? e.message : `Erro (${e.code || e.constructor.name}).`);
    process.exit(1);
  });
}
