// Restaura o backup do Firestore num projeto novo (passo a passo no topo de .github/workflows/backup.yml).
// Uso: node scripts/restaurar-firestore.mjs <completo.json> [<diario.json>] [--gravar] [--sobrescrever]
// Sem --gravar só conta. Env: FIREBASE_SERVICE_ACCOUNT e, para senhas trocadas no Firebase,
// HASH_SIGNER_KEY, HASH_SALT_SEPARATOR, HASH_ROUNDS, HASH_MEM_COST (console > Authentication > Users > ⋮).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { conectar, deJson } from './backup-firestore.mjs';

/** Ordem pela hora do backup (não pela dos argumentos): saídas se somam (o diário só tem as recentes); o resto é o do último. */
export function juntar(backups) {
  const emOrdem = [...backups].sort((a, b) => String(a.gerado_em).localeCompare(String(b.gerado_em)));
  const ultimo = emOrdem.at(-1);
  const saidas = emOrdem.flatMap((b) => Object.entries(b.docs).filter(([p]) => /^saidas(_lacre)?\//.test(p)));
  return { usuarios: ultimo.usuarios, docs: { ...Object.fromEntries(saidas), ...ultimo.docs } };
}

/** Importados do Supabase e que nunca entraram seguem em bcrypt; os demais, no scrypt do Firebase. */
export function separarLogins(usuarios) {
  const bcrypt = [];
  const scrypt = [];
  for (const u of usuarios) {
    const hash = u.passwordHash ? Buffer.from(u.passwordHash, 'base64') : null;
    const eBcrypt = !hash || /^\$2[aby]\$/.test(hash.toString('latin1'));
    (eBcrypt ? bcrypt : scrypt).push({
      uid: u.uid, email: u.email, emailVerified: u.emailVerified, disabled: u.disabled,
      ...(hash && { passwordHash: hash }),
      ...(!eBcrypt && { passwordSalt: Buffer.from(u.passwordSalt || '', 'base64') }),
    });
  }
  return { bcrypt, scrypt };
}

async function restaurar(arquivos, gravar, sobrescrever) {
  const { usuarios, docs } = juntar(arquivos.map((a) => JSON.parse(readFileSync(a, 'utf8'))));
  const { bcrypt, scrypt } = separarLogins(usuarios);
  console.log(`Documentos: ${Object.keys(docs).length}. Logins: ${bcrypt.length} bcrypt, ${scrypt.length} scrypt.`);
  const semSenha = usuarios.filter((u) => !u.passwordHash).length;
  if (semSenha) console.log(`${semSenha} logins sem senha: enviar redefinição.`);
  if (!gravar) return console.log('Nada foi gravado (use --gravar).');
  const { HASH_SIGNER_KEY: chave, HASH_SALT_SEPARATOR: separador = '', HASH_ROUNDS: rounds, HASH_MEM_COST: custo } = process.env;
  if (scrypt.length && !(chave && rounds && custo)) throw new Error('Faltam HASH_SIGNER_KEY, HASH_ROUNDS e HASH_MEM_COST do projeto antigo.');

  const { auth, db, Timestamp } = await conectar();
  if (!sobrescrever && !(await db.collection('saidas').limit(1).get()).empty) {
    throw new Error('O destino já tem saídas. Use um projeto vazio ou --sobrescrever.');
  }
  const opcoes = {
    bcrypt: { hash: { algorithm: 'BCRYPT' } },
    scrypt: chave && {
      hash: {
        algorithm: 'SCRYPT', key: Buffer.from(chave, 'base64'), saltSeparator: Buffer.from(separador, 'base64'),
        rounds: Number(rounds), memoryCost: Number(custo),
      },
    },
  };
  let falhas = 0;
  for (const [tipo, lista] of Object.entries({ bcrypt, scrypt })) {
    for (let i = 0; i < lista.length; i += 1000) falhas += (await auth.importUsers(lista.slice(i, i + 1000), opcoes[tipo])).failureCount;
  }
  const w = db.bulkWriter();
  for (const [caminho, dados] of Object.entries(docs)) w.set(db.doc(caminho), deJson(dados, Timestamp)).catch(() => falhas++);
  await w.close();
  if (falhas) throw new Error(`${falhas} falhas na restauração.`);
  console.log('Restauração concluída. Publique as regras e os índices.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const arquivos = args.filter((a) => !a.startsWith('--'));
  if (!arquivos.length) throw new Error('Informe o arquivo do backup.');
  await restaurar(arquivos, args.includes('--gravar'), args.includes('--sobrescrever'));
}
