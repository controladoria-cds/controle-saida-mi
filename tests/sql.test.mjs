// Testa as regras do banco (supabase/schema.sql) num Postgres em memória (PGlite).
// Rodar: npm test. Simula o Supabase com os papéis anon/authenticated e auth.uid().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hashLacre } from '../src/util.js';
import { PGlite } from '@electric-sql/pglite';

const BAL = '00000000-0000-0000-0000-000000000001';
const PORT = '00000000-0000-0000-0000-000000000002';
const PORT2 = '00000000-0000-0000-0000-000000000003';
const ADM = '00000000-0000-0000-0000-000000000004';

const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  create publication supabase_realtime;
  alter default privileges in schema public revoke execute on functions from public;
  revoke all on schema public from public;
  insert into auth.users values ('${BAL}'), ('${PORT}'), ('${PORT2}'), ('${ADM}');
`);
const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
await db.exec(schema);
await db.exec(schema); // o schema precisa poder rodar de novo
await db.exec(`insert into public.perfis (id, nome, papel) values
  ('${BAL}', 'Ana', 'balança'), ('${PORT}', 'Beto', 'portaria'),
  ('${PORT2}', 'Caio', 'portaria'), ('${ADM}', 'Dono', 'admin');`);

/** Roda o SQL como o login dado; devolve as linhas ou lança o erro do banco. */
async function como(uid, sql) {
  await db.exec(`reset role; select set_config('app.uid', '${uid}', false); set role authenticated;`);
  return (await db.query(sql)).rows;
}
const novaSaida = async (placa, lacre = 'L 77', extra = '') =>
  (await como(BAL, `insert into saidas (placa, lacre${extra ? ', id_cliente' : ''})
    values ('${placa}', '${lacre}'${extra ? `, '${extra}'` : ''}) returning id`))[0].id;

test('cadastro: o servidor decide status e autor; placa pendente não duplica', async () => {
  const [r] = await como(BAL, `insert into saidas (placa, lacre, status, criado_por_nome)
    values ('ABC1D23', ' L1 ', 'liberado', 'hacker') returning status, criado_por_nome, lacre`);
  assert.deepEqual(r, { status: 'pendente', criado_por_nome: 'Ana', lacre: null }); // lacre vai para saidas_lacre
  await assert.rejects(como(BAL, `insert into saidas (placa, lacre) values ('ABC1D23', 'L2')`));
  await assert.rejects(como(PORT, `insert into saidas (placa, lacre) values ('XYZ9999', 'L2')`));
});

test('reenvio offline com o mesmo id_cliente não cria registro duplicado', async () => {
  const u = '11111111-1111-4111-8111-111111111111';
  await novaSaida('OFF1234', 'L9', u);
  await assert.rejects(como(BAL, `insert into saidas (placa, lacre, id_cliente) values ('OFF5678', 'L9', '${u}')`));
  const [{ n }] = await como(BAL, `select count(*)::int n from saidas where id_cliente = '${u}'`);
  assert.equal(n, 1);
});

test('lacre: zeros à esquerda são ignorados', async () => {
  const [r] = await como(PORT, `select normalizar_lacre('00 12a') a, normalizar_lacre('000') b, normalizar_lacre('10') c`);
  assert.deepEqual(r, { a: '12A', b: '0', c: '10' });
});

test('registrar_saida: confere lacre e papel, e o reenvio do mesmo porteiro é aceito', async () => {
  const id = await novaSaida('REG1234');
  await assert.rejects(como(BAL, `select registrar_saida(${id}, 'L77')`), /permissão/);
  await assert.rejects(como(PORT, `select registrar_saida(${id}, 'L78')`), /Lacre não confere/);
  const [r] = await como(PORT, `select status, saida_por_nome from registrar_saida(${id}, 'l77')`);
  assert.deepEqual(r, { status: 'liberado', saida_por_nome: 'Beto' });
  const [again] = await como(PORT, `select status from registrar_saida(${id}, 'L77')`);
  assert.equal(again.status, 'liberado');
  await assert.rejects(como(PORT2, `select registrar_saida(${id}, 'L77')`), /não está mais aguardando/);
});

test('cancelar_saida: motivo obrigatório, só balança/admin, reenvio aceito', async () => {
  const id = await novaSaida('CAN1234');
  await assert.rejects(como(PORT, `select cancelar_saida(${id}, 'veículo voltou')`), /permissão/);
  await assert.rejects(como(BAL, `select cancelar_saida(${id})`), /motivo/);
  await assert.rejects(como(BAL, `select cancelar_saida(${id}, '  ab ')`), /motivo/);
  const [r] = await como(BAL, `select status, motivo_cancelamento from cancelar_saida(${id}, '  lacre trocado ')`);
  assert.deepEqual(r, { status: 'cancelado', motivo_cancelamento: 'lacre trocado' });
  const [again] = await como(BAL, `select status from cancelar_saida(${id}, 'lacre trocado')`);
  assert.equal(again.status, 'cancelado');
});

test('hora do aparelho: aceita até 7 dias para trás, futuro vira agora', async () => {
  const [r] = await como(BAL, `insert into saidas (placa, lacre, criado_em)
    values ('HOR1234', '1', now() + interval '3 days')
    returning abs(extract(epoch from now() - criado_em)) < 2 as agora`);
  assert.equal(r.agora, true);
  const [v] = await como(BAL, `insert into saidas (placa, lacre, criado_em)
    values ('HOR5678', '1', now() - interval '2 hours')
    returning (now() - criado_em) > interval '119 minutes' as mantida`);
  assert.equal(v.mantida, true);
});

test('apagar_historico: só com a permissão; sem ela nada some', async () => {
  const [{ n: antes }] = await como(ADM, `select count(*)::int n from saidas`);
  await assert.rejects(como(ADM, `select apagar_historico(true)`), /permissão/);
  await assert.rejects(como(ADM, `update perfis set pode_apagar_historico = true`));
  const [{ n: depois }] = await como(ADM, `select count(*)::int n from saidas`);
  assert.equal(depois, antes);

  await db.exec(`reset role; update public.perfis set pode_apagar_historico = true where id = '${ADM}'`);
  const [{ apagar_historico: apagados }] = await como(ADM, `select apagar_historico()`);
  assert.ok(apagados > 0);
  const restantes = await como(ADM, `select distinct status from saidas`);
  assert.deepEqual(restantes.map((x) => x.status), ['pendente']);

  // Fica na auditoria: só admin lê, ninguém grava nem chama auditar() direto.
  const [a] = await como(ADM, `select quem, quem_nome, acao, quantos, detalhe->>'incluiu_pendentes' p from auditoria`);
  assert.deepEqual(a, { quem: ADM, quem_nome: 'Dono', acao: 'apagar_historico', quantos: apagados, p: 'false' });
  assert.deepEqual(await como(BAL, 'select * from auditoria'), []);
  await assert.rejects(como(ADM, `insert into auditoria (acao) values ('x')`), /permission denied/);
  await assert.rejects(como(ADM, 'delete from auditoria'), /permission denied/);
  await assert.rejects(como(ADM, `select auditar('x', 1, '{}')`), /permission denied/);
});

test('lacre escondido: portaria não lê (saidas, saidas_lacre); balança e admin leem', async () => {
  const id = await novaSaida('LAC1234', ' l 55 ');
  const emSaidas = await como(PORT, `select lacre, lacre_vazio from saidas where id = ${id}`);
  assert.deepEqual(emSaidas, [{ lacre: null, lacre_vazio: false }]);
  assert.deepEqual(await como(PORT, `select * from saidas_lacre`), []);
  assert.deepEqual(await como(PORT, `select lacre from saidas where lacre is not null`), []);
  assert.deepEqual(await como(BAL, `select lacre from saidas_lacre where id_saida = ${id}`), [{ lacre: 'l 55' }]);
  assert.deepEqual(await como(ADM, `select lacre from saidas_lacre where id_saida = ${id}`), [{ lacre: 'l 55' }]);
  await assert.rejects(como(BAL, `update saidas_lacre set lacre = 'x'`));
  await assert.rejects(como(PORT, `insert into saidas_lacre values (${id}, 'x')`));
  // o embed que o app usa (select saidas + saidas_lacre) respeita o RLS
  const [viaJoin] = await como(PORT, `select (select lacre from saidas_lacre l where l.id_saida = s.id) as lacre from saidas s where id = ${id}`);
  assert.equal(viaJoin.lacre, null);
});

test('lacre_hash = prefixo (3 hex) de sha256(sal + lacre normalizado), igual ao do app; VAZIO marca lacre_vazio', async () => {
  const id = await novaSaida('HSH1234', ' l 07 ');
  const [r] = await como(PORT, `select lacre_sal, lacre_hash from saidas where id = ${id}`);
  assert.equal(r.lacre_hash.length, 3);
  assert.equal(r.lacre_hash, (await hashLacre(r.lacre_sal, ' l 07 ')).slice(0, 3));
  const [{ n }] = (await db.query(`select count(*)::int n from pg_publication_tables where tablename = 'saidas_lacre'`)).rows;
  assert.equal(n, 0); // fora do Realtime
  const [v] = await como(BAL, `insert into saidas (placa, lacre) values ('VAZ1234', 'vazio') returning lacre_vazio`);
  assert.equal(v.lacre_vazio, true);
  await assert.rejects(como(BAL, `insert into saidas (placa, lacre) values ('LAC9999', '   ')`), /lacre/i);
  await assert.rejects(como(BAL, `insert into saidas (placa, lacre) values ('LAC9998', '${'9'.repeat(41)}')`), /lacre/i);
});

test('registrar_saida confere o lacre pelo hash (espaços e caixa não contam)', async () => {
  const id = await novaSaida('CNF1234', 'Ab 12');
  await assert.rejects(como(PORT, `select registrar_saida(${id}, 'AB13')`), /Lacre não confere/);
  await assert.rejects(como(PORT, `select registrar_saida(${id}, '')`), /Lacre não confere/);
  const [r] = await como(PORT, `select status, lacre from registrar_saida(${id}, '  a b1 2 ')`);
  assert.deepEqual(r, { status: 'liberado', lacre: null });
});

test('migração: linha antiga com lacre em claro vira lateral + hash ao rodar o schema de novo', async () => {
  await db.exec(`reset role;
    alter table public.saidas disable trigger saidas_antes_de_inserir;
    insert into public.saidas (placa, lacre) values ('MIG1234', ' 0045x ');
    alter table public.saidas enable trigger saidas_antes_de_inserir;`);
  await db.exec(schema);
  await db.exec(schema); // idempotente
  const [{ id }] = (await db.query(`select id from public.saidas where placa = 'MIG1234'`)).rows;
  assert.deepEqual(await como(BAL, `select lacre from saidas_lacre where id_saida = ${id}`), [{ lacre: '0045x' }]);
  assert.deepEqual(await como(PORT, `select lacre from saidas where id = ${id}`), [{ lacre: null }]);
  const [r] = await como(PORT, `select status from registrar_saida(${id}, '45X')`);
  assert.equal(r.status, 'liberado');
});

test('anônimo não lê nem chama as funções', async () => {
  await db.exec('reset role; set role anon;');
  await assert.rejects(db.query('select * from public.saidas'));
  await assert.rejects(db.query('select * from public.saidas_lacre'));
  await assert.rejects(db.query(`select public.registrar_saida(1, 'x')`));
  await db.exec('reset role');
});
