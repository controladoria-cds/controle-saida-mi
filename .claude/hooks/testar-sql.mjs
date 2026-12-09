// PostToolUse: ao editar supabase/*.sql, roda npm test e devolve a falha ao Claude.
import { spawnSync } from 'node:child_process';

let dados = '';
process.stdin.on('data', (c) => (dados += c));
process.stdin.on('end', () => {
  let caminho = '';
  try {
    caminho = JSON.parse(dados).tool_input?.file_path || '';
  } catch {
    process.exit(0);
  }
  if (!/(^|[\\/])supabase[\\/][^\\/]+\.sql$/.test(caminho)) process.exit(0);
  const r = spawnSync('npm', ['test'], { encoding: 'utf8', shell: true, cwd: process.env.CLAUDE_PROJECT_DIR || process.cwd() });
  if (r.status !== 0) {
    console.error(`npm test falhou após editar ${caminho}:\n${(r.stdout || '').slice(-1500)}${(r.stderr || '').slice(-500)}`);
    process.exit(2);
  }
});
