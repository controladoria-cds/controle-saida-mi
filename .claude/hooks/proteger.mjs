// PreToolUse: bloqueia edição de assinatura/ e .env* (perder o .p12 impede atualizar o app instalado).
let dados = '';
process.stdin.on('data', (c) => (dados += c));
process.stdin.on('end', () => {
  let caminho = '';
  try {
    caminho = JSON.parse(dados).tool_input?.file_path || '';
  } catch {
    process.exit(0);
  }
  const p = caminho.replaceAll('\\', '/');
  if (/(^|\/)assinatura\//.test(p) || /(^|\/)\.env(\.[^/]*)?$/.test(p)) {
    console.error(`Bloqueado: ${p} é protegido (assinatura/ e .env* ficam fora do Git e não se editam por aqui).`);
    process.exit(2);
  }
});
