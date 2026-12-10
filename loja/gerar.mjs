// Gera loja/extensao-edge.zip (pacote da loja Edge Add-ons) a partir de extensao-wms/.
// A loja atualiza sozinha e proíbe baixar código: sai a autoatualização (atualizar.js, popup.js, permissão "alarms").
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const de = 'extensao-wms', para = 'loja/pacote', zip = 'loja/extensao-edge.zip';
rmSync(para, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(para, { recursive: true });
for (const f of readdirSync(de)) if (!['atualizar.js', 'popup.js', 'popup.html', 'LEIA-ME.md'].includes(f)) copyFileSync(`${de}/${f}`, `${para}/${f}`);

const m = JSON.parse(readFileSync(`${de}/manifest.json`, 'utf8'));
m.permissions = m.permissions.filter((p) => p !== 'alarms');
writeFileSync(`${para}/manifest.json`, JSON.stringify(m, null, 2));
writeFileSync(`${para}/atualizar.js`, '// Instalada pela loja: quem atualiza é o navegador.\nconst checarVersao = async () => {};\nconst agendar = () => {};\n');
writeFileSync(`${para}/popup.html`, `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Lançar chegada no WMS</title>
<style>body{font:14px/1.45 system-ui,sans-serif;width:300px;margin:0;padding:16px;background:#f2f0ea;color:#1d1b17}h1{font-size:15px;margin:0 0 8px}p{margin:0}</style></head>
<body><h1>Lançar chegada no WMS</h1><p>Instalada. Deixe o WMS logado neste navegador e registre a chegada no app.</p></body></html>
`);

const bg = readFileSync(`${para}/background.js`, 'utf8');
assert(!/chrome\.alarms|versaoPublicada/.test(bg), 'background.js não pode depender da autoatualização');
execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path ${para}/* -DestinationPath ${zip}`], { stdio: 'inherit' });
console.log(`${zip} (versão ${m.version})`);
