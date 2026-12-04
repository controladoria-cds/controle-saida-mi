// Testa a Chegada de Veículo (supabase/chegada.sql) num Postgres em memória (PGlite).
// Garante que a portaria não enxerga nada e que as regras do app antigo seguem valendo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const BAL = '00000000-0000-0000-0000-000000000001';
const PORT = '00000000-0000-0000-0000-000000000002';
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
  insert into auth.users values ('${BAL}'), ('${PORT}'), ('${ADM}');
`);
const ler = (nome) => readFileSync(new URL(`../supabase/${nome}`, import.meta.url), 'utf8');
await db.exec(ler('schema.sql'));
const chegada = ler('chegada.sql');
await db.exec(chegada);
await db.exec(chegada); // precisa poder rodar de novo
await db.exec(`insert into public.perfis (id, nome, papel) values
  ('${BAL}', 'Ana', 'balança'), ('${PORT}', 'Beto', 'portaria'), ('${ADM}', 'Dono', 'admin');`);

async function como(uid, sql, params = []) {
  await db.exec(`reset role; select set_config('app.uid', '${uid}', false); set role authenticated;`);
  return (await db.query(sql, params)).rows;
}
const ficha = (extra = {}) => ({ viagem: 'SPE100', carreta: 'ABC1D23', destino: 'Santos', ...extra });
const registrar = (uid, f, fluxo = 'carregamento', itens = [], origem = null, confirmar = false) =>
  como(uid, 'select chegada_registrar($1, $2::jsonb, $3::jsonb, $4, $5) id',
    [fluxo, JSON.stringify(f), JSON.stringify(itens), origem, confirmar]);

test('portaria: não lê tabela, não chama função, não grava', async () => {
  for (const t of ['chegadas', 'chegada_importacoes', 'chegada_grupos', 'chegada_itens']) {
    await assert.rejects(como(PORT, `select * from ${t}`), /permission denied/);
    await assert.rejects(como(BAL, `select * from ${t}`), /permission denied/);
  }
  await assert.rejects(registrar(PORT, ficha()), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_listar()`), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_patio()`), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_buscar('SPE100')`), /Sem permissão/);
  await assert.rejects(como(PORT, `select chegada_importar_iniciar('carregamento', 'x.xlsx')`), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_importacoes_ativas()`), /Sem permissão/);
});

test('registro: status, chegada e autor vêm do servidor; as duas operações guardam todos os campos', async () => {
  const [{ id }] = await registrar(BAL, ficha({ lacre: 'L1', op: '9' }), 'recebimento');
  const [r] = await como(ADM, 'select ficha from chegada_obter($1)', [id]);
  assert.equal(r.ficha.status, 'No Pátio');
  assert.match(r.ficha.chegada, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
  assert.equal(r.ficha.lacre, 'L1');
  assert.equal(r.ficha.op, '9');
  await db.exec('reset role');
  const [{ registrado_por_nome }] = await db.query('select registrado_por_nome from chegadas').then((x) => x.rows);
  assert.equal(registrado_por_nome, 'Ana');
});

test('duplicidade na mesma base e confirmação para a outra base', async () => {
  await registrar(BAL, ficha({ viagem: 'SPE200', carreta: 'DUP1A11' }));
  await assert.rejects(registrar(BAL, ficha({ viagem: ' spe200 ', carreta: 'DUP1A11' })), /\[duplicada\].*Expedição/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE200' }), 'recebimento'), /\[outra-base\].*Expedição/);
  await registrar(BAL, ficha({ viagem: 'SPE200' }), 'recebimento', [], null, true);
});

test('validação da ficha no banco: chave desconhecida cai, valores inválidos recusados', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE490', carreta: 'VAL1D11', hack: 'x', paletes01: '12' }));
  await db.exec('reset role');
  const { rows: [r] } = await db.query('select ficha from chegadas where id = $1', [id]);
  assert.equal(r.ficha.hack, undefined);
  assert.equal(r.ficha.paletes01, '12');
  const ruim = (extra, re) => assert.rejects(registrar(BAL, ficha({ viagem: 'SPE491', ...extra })), re);
  await ruim({ motorista: 'a'.repeat(151) }, /Revise o campo Motorista/);
  await ruim({ destino: 5 }, /Revise o campo Destino/);
  await ruim({ observacoes: 'a'.repeat(2001) }, /Revise o campo Observações/);
  await ruim({ pesoAberto: 'Talvez' }, /Opção inválida em Peso aberto/);
  await ruim({ tipoTruck: 'Y' }, /Tipo de veículo inválido/);
  await ruim({ paletes03: '3,5' }, /quantidade inteira válida em Paletes 03/);
  await registrar(BAL, ficha({ viagem: 'SPE492', observacoes: 'a'.repeat(2000), pesoAberto: 'Não', tipoCarreta: 'X' }));
});

test('sem viagem: chave por placa e dia; sem viagem e sem placa recusa', async () => {
  await registrar(BAL, { carreta: 'ZZZ9Z99', chegada: '2026-12-01T08:00:00' });
  await assert.rejects(registrar(BAL, { carreta: 'zzz-9z99', chegada: '2026-12-01T17:00:00' }), /\[duplicada\].*placa/);
  await registrar(BAL, { carreta: 'ZZZ9Z99', chegada: '2026-12-02T08:00:00' });
  await assert.rejects(registrar(BAL, { destino: 'Santos' }), /SPE\/Viagem ou uma placa/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE300', status: 'Qualquer' })), /Status/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE301', chegada: 'ontem' })), /data e hora/);
});

test('status: troca com conferência do valor anterior', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE400', carreta: 'STA1A11' }));
  await assert.rejects(como(BAL, `select chegada_mudar_status(${id}, 'Finalizado', 'No Pátio')`), /\[conflito\]/);
  const [{ s }] = await como(BAL, `select chegada_mudar_status(${id}, 'No Pátio', 'Finalizado') s`);
  assert.equal(s, 'Finalizado');
  await assert.rejects(como(BAL, `select chegada_mudar_status(${id}, 'No Pátio', 'Finalizado')`), /\[conflito\]/);
  await assert.rejects(como(BAL, `select chegada_mudar_status(${id}, 'Finalizado', 'Outro')`), /Status inválido/);
});

test('importação: só vale depois de concluída; busca por SPE e placa no relatório ativo', async () => {
  const [{ id: imp }] = await como(BAL, `select chegada_importar_iniciar('carregamento', 'prog.xlsx') id`);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [imp, JSON.stringify([
    { keys: ['V:SPE500', 'P:BUS1A11'], rows: [{ viagem: 'SPE500', destino: 'Rio', item: 'Frango' }, { viagem: 'SPE500', item: 'Peru' }] }])]);
  assert.equal((await como(BAL, `select * from chegada_buscar('SPE500')`)).length, 0, 'não concluída ainda');
  await como(BAL, `select chegada_importar_concluir(${imp}, 2, 0)`);
  const achados = await como(BAL, `select * from chegada_buscar('spe500', array['bus-1a11'])`);
  assert.equal(achados.length, 1);
  assert.equal(achados[0].registros.length, 2);
  const [ativa] = await como(ADM, 'select * from chegada_importacoes_ativas()');
  assert.equal(ativa.arquivo, 'prog.xlsx');
  const [{ id: imp2 }] = await como(BAL, `select chegada_importar_iniciar('carregamento', 'novo.xlsx') id`);
  await assert.rejects(como(ADM, `select chegada_importar_lote(${imp2}, '[]')`), /não encontrada/);
  await assert.rejects(como(BAL, `select chegada_importar_concluir(${imp2}, 0, 0)`), /não tem linhas/);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [imp2, JSON.stringify([{ keys: ['V:SPE501'], rows: [{ viagem: 'SPE501' }] }])]);
  await como(BAL, `select chegada_importar_concluir(${imp2}, 1, 0)`);
  assert.equal((await como(BAL, `select * from chegada_buscar('SPE500')`)).length, 0, 'relatório novo substitui o antigo');
});

test('importação iniciada antes e concluída depois de uma mais nova é recusada; lote inválido também', async () => {
  const [{ id: a }] = await como(BAL, `select chegada_importar_iniciar('recebimento', 'a.xlsx') id`);
  const [{ id: b }] = await como(BAL, `select chegada_importar_iniciar('recebimento', 'b.xlsx') id`);
  const lote = JSON.stringify([{ keys: ['V:X1'], rows: [{ viagem: 'X1' }] }]);
  for (const id of [a, b]) await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [id, lote]);
  await como(BAL, `select chegada_importar_concluir(${b}, 1, 0)`);
  await assert.rejects(como(BAL, `select chegada_importar_concluir(${a}, 1, 0)`), /mais nova/);
  await assert.rejects(como(BAL, `select chegada_importar_lote(${a}, '[{"rows": []}]')`), /Lote inválido/);
  await assert.rejects(como(BAL, `select chegada_importar_lote(${a}, '[{"keys": [], "rows": []}]')`), /Lote inválido/);
});

test('sem SPE: carreta numa ficha e cavalo na outra, mesmo dia, é duplicada', async () => {
  await registrar(BAL, { carreta: 'DUA1A11', cavalo: 'DUB2B22', chegada: '2026-12-03T08:00:00' });
  await assert.rejects(registrar(BAL, { cavalo: 'DUA1A11', chegada: '2026-12-03T09:00:00' }), /\[duplicada\]/);
  await assert.rejects(como(BAL, `select chegada_mudar_status(1, 'No Pátio', null)`), /Status inválido/);
});

test('origem do relatório e itens: origem de outro fluxo é recusada; patiamento junta os itens', async () => {
  const [{ id: imp }] = await como(BAL, `select chegada_importar_iniciar('recebimento', 'transito.xlsx') id`);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [imp, JSON.stringify([{ keys: ['V:SPE600'], rows: [{ viagem: 'SPE600' }] }])]);
  await como(BAL, `select chegada_importar_concluir(${imp}, 1, 0)`);
  const [g] = await como(BAL, `select id from chegada_buscar('SPE600')`);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE600', carreta: 'ORI1A11' }), 'carregamento', [], g.id), /origem/);
  const itens = [{ item: 'Frango', quantidade: 10 }, { item: 'Peru', quantidade: 5 }];
  await registrar(BAL, ficha({ viagem: 'SPE600', carreta: 'ORI1A11' }), 'recebimento', itens, g.id);
  const linhas = await como(BAL, `select * from chegada_patio('recebimento', 'spe600')`);
  assert.deepEqual(linhas.map((l) => l.dados.item), ['Frango', 'Peru']);
  const lista = await como(BAL, `select * from chegada_listar('', 'ori1a11')`);
  assert.equal(lista.length, 1);
});
