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

// background.js com o chrome de mentira: o que importa é nunca abrir um segundo lançamento.
const extensao = () => {
  const area = () => { const d = {}; return { dados: d, get: async (k) => (k === null ? { ...d } : { [k]: d[k] }), set: async (o) => Object.assign(d, o), remove: async (k) => { delete d[k]; } }; };
  let ouvir; let alarme; let abas = 0; const respostas = [];
  const chrome = {
    storage: { session: area(), local: area() },
    alarms: { create() {}, clear() {}, onAlarm: { addListener: (f) => { alarme = f; } } },
    tabs: { create: async () => ({ id: ++abas }), remove: async () => {}, sendMessage: async (_t, m) => { respostas.push(m); }, onRemoved: { addListener() {} } },
    runtime: { onMessage: { addListener: (f) => { ouvir = f; } }, onInstalled: { addListener() {} } },
  };
  vm.runInContext(readFileSync('extensao-wms/background.js', 'utf8'), vm.createContext({ chrome, importScripts() {} }));
  const msg = async (m, aba) => { await new Promise((ok) => ouvir(m, { tab: { id: aba } }, ok)); };
  const pedir = async (extra = {}) => { ouvir({ tipo: 'lancar', reqId: 'r', id: 7, placa: 'ABC1D23', ...extra }, { tab: { id: 99 } }, () => {}); await new Promise((ok) => setTimeout(ok, 10)); };
  return { pedir, msg, respostas, alarme: async (n) => { alarme({ name: n }); await new Promise((ok) => setTimeout(ok, 10)); }, abertas: () => abas };
};

test('chegada já lançada não é lançada de novo', async () => {
  const e = extensao();
  await e.pedir();
  await e.msg({ tipo: 'etapa', etapa: 3 }, 1);
  await e.msg({ tipo: 'fim', ok: true, msg: '' }, 1);
  await e.pedir({ forcar: true });
  assert.equal(e.abertas(), 1);
  assert.equal(e.respostas.at(-1).ok, true);
});

test('tempo esgotado depois do clique é incerto: só repete se a pessoa forçar', async () => {
  const e = extensao();
  await e.pedir();
  await e.msg({ tipo: 'etapa', etapa: 3 }, 1);
  await e.alarme('job1');
  assert.equal(e.respostas.at(-1).incerto, true);
  await e.pedir();
  assert.equal(e.abertas(), 1);
  await e.pedir({ forcar: true });
  assert.equal(e.abertas(), 2);
});

test('falha antes do clique pode tentar de novo', async () => {
  const e = extensao();
  await e.pedir();
  await e.msg({ tipo: 'fim', ok: false, msg: 'Faça login' }, 1);
  await e.pedir();
  assert.equal(e.abertas(), 2);
});
