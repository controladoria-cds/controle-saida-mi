// Conversões da migração e do backup: funções puras, sem rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { converter, data, grandes, perfilSobrando, usoNovo } from '../scripts/migrar.mjs';
import { paraJson, deJson, faltamHashes } from '../scripts/backup-firestore.mjs';
import { juntar, separarLogins } from '../scripts/restaurar-firestore.mjs';

const BCRYPT = `$2a$10$${'x'.repeat(53)}`;
const sha = (t) => createHash('sha256').update(t).digest('hex');
const ficha = (extra) => ({
  viagem: '', carreta: 'ABC1D23', chegada: '2026-12-01T08:00', status: 'No Pátio', motorista: 'J', cpf: '12345678901', lacre: 'L1',
  lixo: 'x', ...extra,
});
const origem = {
  usuarios: [
    { id: 'u1', email: 'a@b.test', encrypted_password: BCRYPT, meta: { trocar_senha: true }, created_at: '2026-01-01T00:00:00+00:00' },
    { id: 'u2', email: 'semperfil@b.test', encrypted_password: BCRYPT, meta: null, created_at: '2026-01-01T00:00:00+00:00' },
  ],
  perfis: [{ id: 'u1', nome: 'Ana', papel: 'admin', pode_apagar_historico: true }],
  saidas: [
    { id: 7, placa: 'ABC1D23', status: 'pendente', lacre: null, lacre_valor: ' 0 77 ', lacre_sal: 'sal', lacre_hash: 'abc', criado_em: '2026-12-01T10:00:00.123456+00:00' },
    { id: 8, placa: 'XYZ1234', status: 'liberado', lacre_valor: 'VAZIO', criado_em: '2026-12-01T10:00:00+00:00' },
  ],
  auditoria: [{ id: 3, quando: '2026-12-01T10:00:00+00:00', acao: 'x', quantos: 1, detalhe: { m: [[1]] } }],
  chegadas: [
    { id: 4, fluxo: 'carregamento', ficha: ficha(), registrado_em: '2026-12-01T11:00:00+00:00' },
    { id: 5, fluxo: 'recebimento', ficha: ficha({ viagem: 'spe1', chegada: '2026-11-01T08:00', status: 'Aguardando pátio' }), registrado_em: '2026-11-01T11:00:00+00:00' },
  ],
  itens: [{ chegada_id: 4, origem: 91, dados: { pedido: '1', cpf: '1' } }],
  importacoes: [{ id: 2, fluxo: 'carregamento', arquivo: 'a.xlsx', linhas: 1, ignoradas: 0, criado_em: '2026-12-01T09:00:00+00:00' }],
  grupos: [{ id: 91, importacao_id: 2, chaves: ['P:ABC1D23'], registros: [{ carreta: 'ABC1D23', cpf: '123', lacre: 'L' }] }],
  seq_chegadas: 9,
  seq_importacoes: 2,
};

test('converte a origem para o contrato do Firestore', async () => {
  const p = await converter(origem);
  const d = new Map(Object.values(p.etapas).flatMap((m) => [...m]));

  assert.equal(p.logins[0].passwordHash.toString(), BCRYPT);
  assert.equal(p.semPerfil, 1);
  assert.equal(d.get('perfis/u1').trocar_senha, true);
  assert.equal(d.get('perfis/u2').papel, null);
  assert.equal(d.get('perfis/u2').nome, 'semperfil');

  assert.deepEqual(d.get('saidas_lacre/7'), { lacre: '0 77' });
  assert.equal(d.get('saidas/7').lacre_hash, 'abc');
  assert.equal(d.get('saidas/7').saida_em, null);
  assert.equal(d.get('saidas/8').lacre_vazio, true);
  assert.equal(d.get('saidas/8').lacre_hash, sha(`${d.get('saidas/8').lacre_sal}VAZIO`).slice(0, 3));
  assert.deepEqual(d.get('placas_pendentes/ABC1D23'), { saida: '7' });
  assert.equal(d.has('placas_pendentes/XYZ1234'), false);

  const c = d.get('chegadas/4');
  assert.equal(c.ficha.status, 'Aguardando pátio');
  assert.equal(['cpf', 'lacre', 'lixo'].some((k) => k in c.ficha), false);
  assert.deepEqual(d.get('chegadas_privado/4'), { cpf: '12345678901', lacre: 'L1' });
  assert.equal(c.chave_id, `carregamento_p_${sha('ABC1D23:2026-12-01')}`);
  assert.equal(d.get('chegadas/5').chave_id, `recebimento_v_${sha('SPE1')}`);
  assert.equal(c.chegada_em.toISOString(), '2026-12-01T11:00:00.000Z');
  assert.deepEqual(c.itens, [{ pedido: '1' }]);
  assert.equal(c.origem, 200000);
  assert.deepEqual(d.get('chegada_aberta/ABC1D23'), { id: 4 }); // a mais recente, mesmo vindo antes na lista
  assert.deepEqual(d.get('contadores/chegada'), { ultimo: 9 });

  assert.equal(d.get('chegada_ativas/carregamento').importacao, 2);
  assert.doesNotMatch(d.get('chegada_importacoes/2/partes/0').dados, /"(cpf|lacre)"/);
  assert.match(d.get('chegada_importacoes/2/privado/0').dados, /"cpf":"123"/);
  assert.deepEqual(d.get('auditoria/sql_3').detalhe, { m: ['[1]'] });
});

test('hora sem fuso é de Brasília e data ruim vira null', () => {
  assert.equal(data('2026-12-01T08:00').toISOString(), '2026-12-01T11:00:00.000Z');
  assert.equal(data('lixo'), null);
});

test('detecta movimento do app novo no destino', () => {
  const base = { origem, contadores: {}, estado: undefined };
  const limpo = usoNovo({ ...base, saidas: [{ id: '7', status: 'pendente' }] });
  assert.equal(Object.values(limpo).some(Boolean), false);
  assert.equal(usoNovo({ ...base, saidas: [{ id: 'a-b', status: 'pendente' }] }).saidas_novas, 1);
  assert.equal(usoNovo({ ...base, saidas: [{ id: '7', status: 'liberado' }] }).saidas_movimentadas, 1);
  assert.equal(usoNovo({ ...base, saidas: [], contadores: { chegada: 10 }, estado: { ultimo_chegada: 9 } }).chegadas_novas, 1);
  const novo = usoNovo({ ...base, saidas: [], auditoria: ['sql_1', 'chegada_editar_1_1'], chegadas: [{}, { saida_id: 'x' }] });
  assert.deepEqual([novo.auditoria_nova, novo.chegadas_finalizadas_no_app], [1, 1]);
});

test('documento grande, perfil que sobrou e backup sem hashes', () => {
  assert.equal(grandes({ a: new Map([['x', { d: 'á'.repeat(450001) }], ['y', { d: 'a' }]]) }), 1);
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(perfilSobrando(id, new Set()), true);
  assert.equal(perfilSobrando(id, new Set([`perfis/${id}`])), false);
  assert.equal(perfilSobrando('AbCdEfGhIjKlMnOpQrStUvWxYz12', new Set()), false);
  const entrou = { metadata: { lastSignInTime: 'x' } };
  assert.equal(faltamHashes([entrou]), true);
  assert.equal(faltamHashes([entrou, { passwordHash: 'aGFzaA==' }]), false);
  assert.equal(faltamHashes([{ metadata: {} }]), false);
});

test('backup: ida e volta, junção e tipos de hash', () => {
  class T { constructor(s, n) { this.seconds = s; this.nanoseconds = n; } toDate() { return new Date(this.seconds * 1000); } }
  const original = { a: [new T(1, 2)], b: null };
  assert.deepEqual(deJson(JSON.parse(JSON.stringify(paraJson(original))), T), original);

  const r = juntar([
    { gerado_em: '2026-12-02', docs: { 'saidas/2': 2 }, usuarios: ['u'] },
    { gerado_em: '2026-12-01', docs: { 'saidas/1': 1, 'placas_pendentes/X': 1 }, usuarios: [] },
  ]);
  assert.deepEqual(r.usuarios, ['u']);
  assert.deepEqual(Object.keys(r.docs).sort(), ['saidas/1', 'saidas/2']);

  const b64 = (t) => Buffer.from(t).toString('base64');
  const l = separarLogins([{ uid: '1', passwordHash: b64(BCRYPT) }, { uid: '2', passwordHash: b64('scrypt'), passwordSalt: b64('s') }]);
  assert.deepEqual([l.bcrypt.length, l.scrypt.length], [1, 1]);
});
