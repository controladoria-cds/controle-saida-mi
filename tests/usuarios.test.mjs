// Testa a Edge Function "usuarios" no Node, com um stub no lugar do import npm: (que só existe no Deno).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (nome, contexto, proximo) => (nome.startsWith('npm:')
    ? { url: 'data:text/javascript,export const createClient = () => {}', shortCircuit: true }
    : proximo(nome, contexto)),
});
const { criarTratador } = await import('../supabase/functions/usuarios/index.ts');

/** Chama a ação "senha" como `eu`; devolve o status HTTP e os ids que tiveram a senha trocada. */
async function trocarSenha(eu, id, { erroNoAlvo = false } = {}) {
  const perfis = {
    adm: { papel: 'admin', pode_apagar_historico: false },
    dono: { papel: 'admin', pode_apagar_historico: true },
    ana: { papel: 'balança', pode_apagar_historico: false },
  };
  const trocadas = [];
  const cliente = {
    auth: {
      getUser: async () => ({ data: { user: { id: eu } } }),
      admin: { updateUserById: async (alvo) => { trocadas.push(alvo); return {}; } },
    },
    from: () => ({
      select: (colunas) => ({
        eq: (_, alvo) => ({
          maybeSingle: async () => (erroNoAlvo && colunas !== 'papel' ? { error: { message: 'falhou' } } : { data: perfis[alvo] ?? null }),
        }),
      }),
    }),
  };
  const r = await criarTratador(() => cliente)(new Request('http://x', {
    method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ acao: 'senha', id, senha: 'senha-de-teste' }),
  }));
  return { status: r.status, trocadas };
}

test('senha: login com pode_apagar_historico só é redefinido por ele mesmo', async () => {
  assert.deepEqual(await trocarSenha('adm', 'dono'), { status: 403, trocadas: [] });
  assert.deepEqual(await trocarSenha('dono', 'dono'), { status: 200, trocadas: ['dono'] });
  assert.deepEqual(await trocarSenha('adm', 'ana'), { status: 200, trocadas: ['ana'] });
  assert.deepEqual(await trocarSenha('adm', 'sem-perfil'), { status: 200, trocadas: ['sem-perfil'] });
  assert.deepEqual(await trocarSenha('ana', 'adm'), { status: 403, trocadas: [] });
});

test('senha: sem conseguir conferir o alvo, recusa', async () => {
  assert.deepEqual(await trocarSenha('adm', 'ana', { erroNoAlvo: true }), { status: 500, trocadas: [] });
});
