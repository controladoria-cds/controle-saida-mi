// Etapa 1 da migração: importa UM login do Supabase no Firebase para provar que a senha atual vale.
// O hash é digitado aqui, nunca no chat nem no Git. O arquivo temporário é apagado no fim.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import assert from 'node:assert/strict';

export function montarUsuario({ id, email, hash }) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('id inválido (é o uuid da coluna id).');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('E-mail inválido.');
  if (!/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash)) throw new Error('Hash inválido (copie encrypted_password inteiro).');
  return { localId: id, email, emailVerified: true, passwordHash: Buffer.from(hash).toString('base64') };
}

if (process.argv.includes('--teste')) {
  const bom = { id: '00000000-0000-4000-8000-000000000000', email: 'a@b.test', hash: `$2a$10$${'x'.repeat(53)}` };
  assert.equal(Buffer.from(montarUsuario(bom).passwordHash, 'base64').toString(), bom.hash);
  assert.throws(() => montarUsuario({ ...bom, hash: 'senha' }));
  assert.throws(() => montarUsuario({ ...bom, id: '1' }));
  console.log('teste OK');
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ler = async (p) => (await rl.question(p)).trim();
  const projeto = await ler('projectId do Firebase: ');
  const dados = { id: await ler('id: '), email: await ler('email: '), hash: await ler('encrypted_password: ') };
  rl.close();
  if (!/^[a-z0-9-]{4,40}$/.test(projeto)) throw new Error('projectId inválido.');
  const usuario = montarUsuario(dados);

  const pasta = mkdtempSync(join(tmpdir(), 'csmi-'));
  const arquivo = join(pasta, 'login.json');
  // --use-system-ca: usa os certificados do Windows (proxy). Cache próprio: o do npm falha nesta máquina.
  const env = { ...process.env, NODE_OPTIONS: '--use-system-ca', npm_config_cache: join(tmpdir(), 'csmi-npm') };
  const firebase = (args) => spawnSync(`npx -y firebase-tools ${args}`, { stdio: 'inherit', shell: true, env }).status === 0;
  try {
    writeFileSync(arquivo, JSON.stringify({ users: [usuario] }));
    if (!firebase('login')) throw new Error('Login no Firebase falhou.');
    if (!firebase(`auth:import "${arquivo}" --hash-algo=BCRYPT --project ${projeto}`)) throw new Error('Importação falhou.');
    console.log('\nImportado. Agora teste a senha atual na página de teste.');
  } finally {
    if (existsSync(arquivo)) unlinkSync(arquivo);
    rmdirSync(pasta);
  }
}
