// Autoatualização da extensão: grava o manifest por último e recusa permissão nova.
import test from 'node:test';
import assert from 'node:assert';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const atual = { version: '1.0.0', permissions: ['storage'] };
const rodar = async (publicado) => {
  const gravados = [];
  const ctx = vm.createContext({
    TextDecoder,
    chrome: { runtime: { getManifest: () => atual } },
    fetch: async (u) => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(u.includes('manifest.json') ? JSON.stringify(publicado) : '//').buffer }),
  });
  vm.runInContext(readFileSync('extensao-wms/atualizar.js', 'utf8'), ctx);
  const dir = { getFileHandle: async (n) => ({ createWritable: async () => ({ write: async () => gravados.push(n), close: async () => {} }) }) };
  await ctx.aplicar({ versao: '1.0.1', arquivos: ['manifest.json', 'wms.js'] }, dir);
  return gravados;
};

test('extensão atualiza com o manifest por último', async () => {
  assert.deepStrictEqual(await rodar({ ...atual, version: '1.0.1' }), ['wms.js', 'manifest.json']);
});

test('extensão recusa versão que pede permissão nova', async () => {
  await assert.rejects(rodar({ ...atual, version: '1.0.1', permissions: ['storage', 'cookies'] }), /permissões/);
});
