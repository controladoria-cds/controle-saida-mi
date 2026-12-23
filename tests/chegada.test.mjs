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
const MOT = { motorista: 'João Silva', cpf: '123.456.789-01', telefone: '(11) 98765-4321' };
const ficha = (extra = {}) => ({ viagem: 'SPE100', carreta: 'ABC1D23', destino: 'Santos', ...MOT, ...extra });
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
  await assert.rejects(como(PORT, `select * from chegada_transito()`), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_buscar('SPE100')`), /Sem permissão/);
  await assert.rejects(como(PORT, `select chegada_importar_iniciar('carregamento', 'x.xlsx')`), /Sem permissão/);
  await assert.rejects(como(PORT, `select * from chegada_importacoes_ativas()`), /Sem permissão/);
});

test('registro: status, chegada e autor vêm do servidor; as duas operações guardam todos os campos', async () => {
  const [{ id }] = await registrar(BAL, ficha({ lacre: 'L1', op: '9' }), 'recebimento');
  const [r] = await como(ADM, 'select ficha from chegada_obter($1)', [id]);
  assert.equal(r.ficha.status, 'Aguardando pátio');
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
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE200', lacre: 'L2' }), 'recebimento'), /\[outra-base\].*Expedição/);
  await registrar(BAL, ficha({ viagem: 'SPE200', lacre: 'L2' }), 'recebimento', [], null, true);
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
  await registrar(BAL, { carreta: 'ZZZ9Z99', chegada: '2026-12-01T08:00:00', ...MOT });
  await assert.rejects(registrar(BAL, { carreta: 'zzz-9z99', chegada: '2026-12-01T17:00:00', ...MOT }), /\[duplicada\].*placa/);
  await registrar(BAL, { carreta: 'ZZZ9Z99', chegada: '2026-12-02T08:00:00', ...MOT });
  await assert.rejects(registrar(BAL, { destino: 'Santos' }), /SPE\/Viagem ou uma placa/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE300', status: 'Qualquer' })), /Status/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE301', chegada: 'ontem' })), /data e hora/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE302', chegada: '2026-02-31T10:00' })), /data e hora/);
});

test('status: troca com conferência do valor anterior', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE400', carreta: 'STA1A11' }));
  await assert.rejects(como(BAL, `select chegada_mudar_status(${id}, 'Finalizado', 'Aguardando pátio')`), /\[conflito\]/);
  const [{ s }] = await como(BAL, `select chegada_mudar_status(${id}, 'Aguardando pátio', 'Finalizado') s`);
  assert.equal(s, 'Finalizado');
  await assert.rejects(como(BAL, `select chegada_mudar_status(${id}, 'Aguardando pátio', 'Finalizado')`), /\[conflito\]/);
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

test('apagar chegada: só quem tem pode_apagar_historico', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPEDEL1', carreta: 'DEL1A11' }));
  await assert.rejects(como(BAL, `select chegada_apagar(${id})`), /não tem permissão/);
  await db.exec(`reset role; update public.perfis set pode_apagar_historico = true where id = '${BAL}'`);
  await como(BAL, `select chegada_apagar(${id})`);
  assert.equal((await como(BAL, `select * from chegada_listar('', 'del1a11')`)).length, 0);
  await assert.rejects(como(BAL, `select chegada_apagar(${id})`), /não encontrada/);
  const aud = await como(ADM, `select quem_nome, quantos, detalhe->'ficha'->>'viagem' v from auditoria where acao = 'chegada_apagar'`);
  assert.deepEqual(aud, [{ quem_nome: 'Ana', quantos: 1, v: 'SPEDEL1' }]);
  await db.exec(`reset role; update public.perfis set pode_apagar_historico = false where id = '${BAL}'`);
});

test('status do WMS fica na ficha; só balança/admin; aparece na lista', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPEWMS1', carreta: 'WMS1A11' }));
  await como(BAL, `select chegada_wms_status(${id}, 'Erro', 'Linha não encontrada')`);
  const [l] = await como(BAL, `select * from chegada_listar('', 'wms1a11')`);
  assert.equal(l.wms, 'Erro');
  await como(BAL, `select chegada_wms_status(${id}, 'Lançada', '')`);
  const [o] = await como(BAL, `select ficha from chegada_obter(${id})`);
  assert.equal(o.ficha.wms.status, 'Lançada');
  await como(BAL, `select chegada_wms_status(${id}, 'Erro', 'atrasado')`);
  assert.equal((await como(BAL, `select ficha from chegada_obter(${id})`))[0].ficha.wms.status, 'Lançada', 'Erro atrasado não apaga sucesso');
  await assert.rejects(como(BAL, `select chegada_wms_status(${id}, 'Outro', '')`), /inválido/);
  await assert.rejects(como(PORT, `select chegada_wms_status(${id}, 'Lançada', '')`), /Sem permissão/);
});

test('Base Ravex: só consulta; não aparece na busca da ficha nem no trânsito; portaria sem acesso', async () => {
  const [{ id }] = await como(BAL, `select chegada_importar_iniciar('ravex', 'Datagrid.xlsx') id`);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [id, JSON.stringify([
    { keys: ['V:SPERVX1', 'P:RVX1A11'], rows: [{ viagem: 'SPERVX1', cavalo: 'RVX1A11', motorista: 'João', telefone: '11999990000', transportadora: 'Trans', destino: 'Recife' }] }])]);
  await como(BAL, `select chegada_importar_concluir(${id}, 1, 0)`);
  const achou = await como(BAL, `select * from chegada_ravex_consultar('recife')`);
  assert.equal(achou.length, 1);
  assert.equal(achou[0].registros[0].motorista, 'João');
  assert.equal((await como(BAL, `select * from chegada_buscar('SPERVX1', array['RVX1A11'])`)).length, 0);
  assert.equal((await como(BAL, `select * from chegada_transito('', 'SPERVX1')`)).length, 0);
  await assert.rejects(como(PORT, `select * from chegada_ravex_consultar('recife')`), /Sem permissão/);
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
  await registrar(BAL, { carreta: 'DUA1A11', cavalo: 'DUB2B22', chegada: '2026-12-03T08:00:00', ...MOT });
  await assert.rejects(registrar(BAL, { cavalo: 'DUA1A11', chegada: '2026-12-03T09:00:00', ...MOT }), /\[duplicada\]/);
  await assert.rejects(como(BAL, `select chegada_mudar_status(1, 'Aguardando pátio', null)`), /Status inválido/);
});

test('origem do relatório e itens: origem de outro fluxo é recusada; patiamento junta os itens', async () => {
  const [{ id: imp }] = await como(BAL, `select chegada_importar_iniciar('recebimento', 'transito.xlsx') id`);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [imp, JSON.stringify([{ keys: ['V:SPE600'], rows: [{ viagem: 'SPE600' }] }])]);
  await como(BAL, `select chegada_importar_concluir(${imp}, 1, 0)`);
  const [g] = await como(BAL, `select id from chegada_buscar('SPE600')`);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE600', carreta: 'ORI1A11' }), 'carregamento', [], g.id), /origem/);
  const itens = [{ item: 'Frango', quantidade: 10 }, { item: 'Peru', quantidade: 5 }];
  await registrar(BAL, ficha({ viagem: 'SPE600', carreta: 'ORI1A11', lacre: 'L3' }), 'recebimento', itens, g.id);
  const linhas = await como(BAL, `select * from chegada_patio('recebimento', 'spe600')`);
  assert.deepEqual(linhas.map((l) => l.dados.item), ['Frango', 'Peru']);
  const lista = await como(BAL, `select * from chegada_listar('', 'ori1a11')`);
  assert.equal(lista.length, 1);
});

const ITENS700 = [{ item: 'Frango Inteiro', pedido: 'P1', quantidade: 10 }, { item: 'Peru', pedido: 'P1', quantidade: 5 }];
const importar = async (fluxo, arquivo, grupos) => {
  const [{ id }] = await como(BAL, `select chegada_importar_iniciar('${fluxo}', '${arquivo}') id`);
  await como(BAL, 'select chegada_importar_lote($1, $2::jsonb)', [id, JSON.stringify(grupos)]);
  await como(BAL, `select chegada_importar_concluir(${id}, ${grupos.length}, 0)`);
};
const transito = (fluxo = '', busca = '') => como(BAL, 'select * from chegada_transito($1, $2)', [fluxo, busca]);
const viagensEm = async (fluxo = '', busca = '') => (await transito(fluxo, busca)).map((g) => g.registros[0].viagem);
const statusDe = async (id) => (await como(ADM, 'select ficha from chegada_obter($1)', [id]))[0].ficha;
// Cadastro na balança e liberação na portaria, como na rotina real.
async function liberarSaida(placa, lacre = 'L1') {
  const [{ id }] = await como(BAL, `insert into saidas (placa, lacre) values ('${placa}', '${lacre}') returning id`);
  await como(PORT, `select registrar_saida(${id}, '${lacre}')`);
}
test('viagem: Em trânsito → chegada → Aguardando pátio → saída → Finalizado', async () => {
  await importar('carregamento', 'prog2.xlsx', [
    { keys: ['V:SPE700', 'P:TRA1A11'], rows: [{ viagem: 'SPE700', carreta: 'TRA1A11', destino: 'Rio', ...ITENS700[0] }, { viagem: 'SPE700', carreta: 'TRA1A11', ...ITENS700[1] }] },
    { keys: ['V:SPE701', 'P:TRB2B22'], rows: [{ viagem: 'SPE701', carreta: 'TRB2B22', item: 'Pizza' }] },
  ]);
  assert.deepEqual(await viagensEm('carregamento'), ['SPE701', 'SPE700'], 'sem chegada = em trânsito, as mais novas primeiro');
  assert.deepEqual(await viagensEm('carregamento', 'frango'), ['SPE700'], 'a busca olha o conteúdo dos itens');
  assert.deepEqual(await viagensEm('recebimento', 'frango'), [], 'o filtro de operação vale');
  const [g] = await como(BAL, `select id from chegada_buscar('SPE700')`);
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE700', carreta: 'TRA1A11', chegada: '2026-12-04T08:00:00' }), 'carregamento', ITENS700, g.id);
  assert.deepEqual(await viagensEm('carregamento'), ['SPE701'], 'com chegada sai do trânsito');
  assert.equal((await statusDe(id)).status, 'Aguardando pátio');
  assert.equal((await como(BAL, `select * from chegada_patio('', 'inteiro')`)).length, 2, 'a busca do pátio também olha os itens');
  await liberarSaida('TRA1A11', 'L700');
  const f = await statusDe(id);
  assert.equal(f.status, 'Finalizado');
  assert.match(f.saida, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
});
test('saída: placa sem chegada, só em trânsito ou já finalizada não altera nada e a portaria segue', async () => {
  await liberarSaida('NAO1A11', 'L1');
  await liberarSaida('TRB2B22', 'L2'); // SPE701 está só em trânsito
  assert.deepEqual(await viagensEm('carregamento'), ['SPE701']);
  await db.exec('reset role');
  const [{ f }] = (await db.query(`select count(*)::int f from chegadas where ficha->>'status' = 'Finalizado' and ficha->>'saida' is not null`)).rows;
  await liberarSaida('TRA1A11', 'L3'); // já finalizada: nova saída da mesma placa
  await db.exec('reset role');
  const [{ f: depois }] = (await db.query(`select count(*)::int f from chegadas where ficha->>'status' = 'Finalizado' and ficha->>'saida' is not null`)).rows;
  assert.equal(depois, f);
  assert.ok(f >= 1, 'a chegada da primeira viagem segue finalizada');
});
test('saída: com duas chegadas aguardando na mesma placa, finaliza a mais recente; a placa também vale pelo cavalo', async () => {
  const [{ id: nova }] = await registrar(BAL, ficha({ viagem: 'SPE711', carreta: 'MUL1A11', chegada: '2026-12-02T08:00:00' }));
  const [{ id: antiga }] = await registrar(BAL, ficha({ viagem: 'SPE710', carreta: 'MUL1A11', chegada: '2026-12-01T08:00:00' }));
  await liberarSaida('MUL1A11', 'L4');
  assert.equal((await statusDe(nova)).status, 'Finalizado');
  assert.equal((await statusDe(antiga)).status, 'Aguardando pátio');
  const [{ id: porCavalo }] = await registrar(BAL, ficha({ viagem: 'SPE712', carreta: 'CAR1A11', cavalo: 'CAV1A11' }));
  await liberarSaida('CAV1A11', 'L5');
  assert.equal((await statusDe(porCavalo)).status, 'Finalizado');
});
test('chegada exige placa, motorista e CPF; relatório só de placa sai do trânsito pela placa', async () => {
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE720', carreta: '' })), /placa da carreta ou do cavalo/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE720', motorista: ' ' })), /nome do motorista/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE720', cpf: '123' })), /CPF do motorista/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE721', telefone: '' })), /telefone/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE722', telefone: '123' })), /telefone/);
  await assert.rejects(registrar(BAL, ficha({ viagem: 'SPE723' }), 'recebimento'), /lacre/);
  await registrar(BAL, ficha({ viagem: 'SPE724', lacre: 'L9' }), 'recebimento');
  await importar('recebimento', 'transito3.xlsx', [{ keys: ['P:REC1A11'], rows: [{ carreta: 'REC1A11', destino: 'Sul', item: 'Carne' }] }]);
  assert.equal((await transito('recebimento')).length, 1);
  await registrar(BAL, ficha({ viagem: '', carreta: 'rec-1a11', lacre: 'L4' }), 'recebimento');
  assert.equal((await transito('recebimento')).length, 0);
});
test('migração: "No Pátio" antigo vira "Aguardando pátio" ao rodar o SQL de novo', async () => {
  await db.exec(`reset role; insert into chegadas (fluxo, chave, ficha) values ('carregamento', 'MIG1', '{"status": "No Pátio"}');`);
  await db.exec(chegada);
  const { rows: [r] } = await db.query(`select ficha->>'status' s from chegadas where chave = 'MIG1'`);
  assert.equal(r.s, 'Aguardando pátio');
});
test('saída offline anterior à chegada não finaliza; status antigo vale como alias; voltar para aguardando limpa a saída', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE730', carreta: 'OFF1A11', chegada: '2099-01-01T00:00:00', status: 'No Pátio' }));
  assert.equal((await statusDe(id)).status, 'Aguardando pátio');
  const [{ id: sid }] = await como(BAL, `insert into saidas (placa, lacre) values ('OFF1A11', 'L9') returning id`);
  await como(PORT, `select registrar_saida(${sid}, 'L9', now() - interval '1 day')`);
  assert.equal((await statusDe(id)).status, 'Aguardando pátio', 'a saída aconteceu antes da chegada');
  await como(BAL, `select chegada_mudar_status(${id}, 'No Pátio', 'Finalizado')`);
  await db.exec('reset role');
  await db.query(`update chegadas set ficha = ficha || '{"saida": "2099-01-02T00:00:00"}' where id = $1`, [id]);
  await como(BAL, `select chegada_mudar_status(${id}, 'Finalizado', 'Aguardando pátio')`);
  assert.equal((await statusDe(id)).saida, undefined);
});

test('comercial e logística: leem só o Patiamento; não registram nem veem saídas', async () => {
  for (const [i, funcao] of ['comercial', 'logística'].entries()) {
    const uid = `00000000-0000-0000-0000-00000000c0${i}0`;
    await db.exec(`reset role; insert into auth.users (id) values ('${uid}');
      insert into public.perfis (id, nome, papel) values ('${uid}', 'X', '${funcao}');`);
    await como(uid, 'select * from chegada_patio()');
    await como(uid, 'select * from chegada_patio2()');
    await como(uid, 'select * from chegada_transito()');
    await assert.rejects(como(uid, `select chegada_editar(1, '{}')`), /Sem permissão/);
    await assert.rejects(como(uid, 'select * from chegada_listar()'), /Sem permissão/);
    await assert.rejects(como(uid, 'select * from chegada_importacoes_ativas()'), /Sem permissão/);
    await assert.rejects(registrar(uid, ficha()), /Sem permissão/);
    assert.equal((await como(uid, 'select * from saidas')).length, 0);
    assert.equal((await como(uid, 'select * from saidas_lacre')).length, 0);
  }
});

test('saída: falha ao finalizar a chegada não trava a portaria e fica na auditoria', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'SPE740', carreta: 'ERR1A11' }));
  await db.exec(`reset role; alter table chegadas add constraint falha_teste check (id <> ${id} or ficha->>'status' <> 'Finalizado')`);
  await liberarSaida('ERR1A11', 'L1');
  await db.exec('reset role; alter table chegadas drop constraint falha_teste');
  assert.equal((await statusDe(id)).status, 'Aguardando pátio');
  const [a] = await como(ADM, `select quem_nome, detalhe from auditoria where acao = 'erro_finalizar_chegada'`);
  assert.equal(a.quem_nome, 'Beto');
  assert.equal(a.detalhe.placa, 'ERR1A11');
  assert.match(a.detalhe.erro, /falha_teste/);
});

test('patiamento: uma linha por chegada, limite conta chegadas, sem CPF nem lacre', async () => {
  const itens = [{ item: 'Asa' }, { item: 'Coxa' }, { item: 'Peito' }];
  const [{ id: com }] = await registrar(BAL, ficha({ viagem: 'PAT1', carreta: 'PAT1A11', lacre: 'SEGREDO', chegada: '2026-11-10T08:00:00' }), 'recebimento', itens);
  const [{ id: sem }] = await registrar(BAL, ficha({ viagem: 'PAT2', carreta: 'PAT2B22', lacre: 'SEGREDO', chegada: '2026-11-11T23:59:59' }), 'recebimento');
  const pat = (...args) => como(BAL, 'select * from chegada_patio2($1, $2, $3, $4, $5, $6)', args);
  const todas = await pat('recebimento', 'pat', 2, 0, null, null);
  assert.deepEqual(todas.map((l) => l.id), [sem, com]);
  assert.deepEqual(todas[0].itens, []);
  assert.deepEqual(todas[1].itens, itens.map((dados) => ({ origem: null, dados })));
  assert.deepEqual((await pat('', 'pat', 1, 1, null, null)).map((l) => l.id), [com]);
  assert.deepEqual((await pat('', 'coxa', 200, 0, null, null)).map((l) => l.id), [com]);
  assert.deepEqual((await pat('', 'pat', 200, 0, '2026-11-11', '2026-11-11')).map((l) => l.id), [sem], 'p_ate inclui o dia inteiro');
  assert.deepEqual((await pat('', 'pat', 200, 0, null, '2026-11-10')).map((l) => l.id), [com]);
  const antigas = await como(BAL, `select * from chegada_patio('', 'pat1')`);
  assert.equal(antigas.length, 3);
  for (const { ficha: f } of [...todas, ...antigas]) {
    assert.equal(f.motorista, MOT.motorista);
    assert.ok(!('cpf' in f) && !('lacre' in f));
  }
  await importar('carregamento', 'cpf.xlsx', [{ keys: ['V:PAT3'], rows: [{ viagem: 'PAT3', cpf: '123', lacre: 'X', item: 'A' }, { viagem: 'PAT3', item: 'B' }] }]);
  assert.deepEqual((await transito('', 'PAT3'))[0].registros, [{ viagem: 'PAT3', item: 'A' }, { viagem: 'PAT3', item: 'B' }]);
  await assert.rejects(como(PORT, 'select * from chegada_patio2()'), /Sem permissão/);
});

test('listar: filtro por data da chegada; a chamada do app já publicado (4 parâmetros) segue valendo', async () => {
  const ids = (l) => l.map((x) => x.viagem);
  assert.deepEqual(ids(await como(BAL, `select * from chegada_listar(p_fluxo => '', p_busca => 'pat', p_limite => 26, p_deslocamento => 0)`)), ['PAT2', 'PAT1']);
  assert.deepEqual(ids(await como(BAL, `select * from chegada_listar(p_busca => 'pat', p_de => '2026-11-11')`)), ['PAT2']);
  assert.deepEqual(ids(await como(BAL, `select * from chegada_listar(p_busca => 'pat', p_de => '2026-11-10', p_ate => '2026-11-10')`)), ['PAT1']);
});

test('editar chegada: valida como o registro, preserva status, saída e WMS, atualiza a chave e audita', async () => {
  const [{ id }] = await registrar(BAL, ficha({ viagem: 'EDI1', carreta: 'EDI1A11', op: '7', chegada: '2026-11-12T08:00:00' }));
  await registrar(BAL, ficha({ viagem: 'EDI2', carreta: 'EDI2B22' }));
  await como(BAL, `select chegada_wms_status(${id}, 'Lançada', '')`);
  await liberarSaida('EDI1A11');
  const antes = await statusDe(id);
  const editar = (uid, f, alvo = id) => como(uid, 'select chegada_editar($1, $2::jsonb)', [alvo, JSON.stringify(f)]);

  await assert.rejects(editar(PORT, { op: '8' }), /Sem permissão/);
  await assert.rejects(editar(BAL, { cpf: '123' }), /CPF do motorista/);
  await assert.rejects(editar(BAL, { motorista: '' }), /nome do motorista/);
  await assert.rejects(editar(BAL, { carreta: '', cavalo: '' }), /placa/);
  await assert.rejects(editar(BAL, { chegada: '2026-02-31T10:00' }), /data e hora/);
  await assert.rejects(editar(BAL, { viagem: ' edi2 ' }), /\[duplicada\]/);
  await assert.rejects(editar(BAL, []), /dados da ficha/);
  await assert.rejects(editar(BAL, {}, 999999), /não encontrada/);
  assert.deepEqual(await statusDe(id), antes, 'recusa não grava nada');

  await editar(BAL, { viagem: 'EDI3', carreta: 'EDI3C33', op: '', chegada: '', status: 'Aguardando pátio', saida: 'x', wms: { status: 'Erro' }, hack: 'x' });
  const depois = await statusDe(id);
  assert.deepEqual(depois, { ...antes, viagem: 'EDI3', carreta: 'EDI3C33', op: '' });
  await assert.rejects(registrar(BAL, ficha({ viagem: 'EDI3', carreta: 'OUT1A11' })), /\[duplicada\]/);
  await registrar(BAL, ficha({ viagem: 'EDI1', carreta: 'OUT1A11' })); // a chave antiga ficou livre
  const aud = await como(ADM, `select quem_nome, detalhe from auditoria where acao = 'chegada_editar'`);
  assert.deepEqual(aud, [{ quem_nome: 'Ana', detalhe: { id, antes, depois } }]);

  await editar(BAL, { viagem: '' }); // sem SPE a chave passa a ser placa + dia
  await assert.rejects(registrar(BAL, ficha({ viagem: '', carreta: 'EDI3C33', chegada: '2026-11-12T20:00:00' })), /\[duplicada\]/);
});
