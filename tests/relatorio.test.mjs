// Testa a leitura dos relatórios XLSX e as funções puras da Chegada (src/chegada/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { exportarPatio, lerRelatorio, linhaDoPatio, resumoDoGrupo, tituloDestino, viagemEmTransito } from '../src/chegada/relatorio.js';
import { formatarCpf, formatarTelefone, normalizarFicha } from '../src/chegada/campos.js';
const MOT = { carreta: 'ABC1D23', motorista: 'João', cpf: '123.456.789-01', telefone: '(11) 98765-4321' };

async function planilha(cabecalhos, linhas, deslocamento = 0) {
  const wb = new ExcelJS.Workbook();
  const aba = wb.addWorksheet('Dados');
  for (let i = 0; i < deslocamento; i++) aba.addRow(['Relatório gerado em 01/12/2026']);
  aba.addRow(cabecalhos);
  linhas.forEach((l) => aba.addRow(l));
  return wb.xlsx.writeBuffer();
}

test('Programação: agrupa por SPE, junta placas e ignora linha sem SPE nem placa', async () => {
  const buf = await planilha(
    ['SPE', 'Placa Carreta', 'Placa Cavalo', 'Destino', 'Pedido', 'Cod Item', 'Nome Item', 'Aclimatação', 'Quantidade', 'Dt Embarque', 'Dias em Transito', 'Motorista'],
    [
      ['spe1', 'abc-1d23', 'XYZ9A88', 'Santos', 'P1', 'C1', 'Frango', 'Resfriado', 10, '01/12/2026', 2, 'João'],
      ['SPE1 ', 'ABC1D23', 'XYZ9A88', 'Santos', 'P2', 'C2', 'Peru', 'Congelado', 5, '02/12/2026', 1, 'João'],
      ['', '', '', 'Rio', 'P3', 'C3', 'Pato', '', 1, '01/12/2026', 0, ''],
      ['SPE2', '', '', 'Rio', 'P4', 'C4', 'Pato', '', 3, '2026-12-03', 0, ''],
    ], 2);
  const r = await lerRelatorio('carregamento', buf);
  assert.equal(r.linhas, 3);
  assert.equal(r.ignoradas, 1);
  assert.equal(r.grupos.length, 2);
  const g1 = r.grupos.find((g) => g.keys.includes('V:SPE1'));
  assert.deepEqual(g1.keys.sort(), ['P:ABC1D23', 'P:XYZ9A88', 'V:SPE1']);
  assert.equal(g1.rows.length, 2);
  assert.equal(g1.rows[0].embarque, '2026-12-01');
  const resumo = resumoDoGrupo({ id: 7, fluxo: 'carregamento', registros: g1.rows });
  assert.equal(resumo.ficha.destino, 'Santos');
  assert.equal(resumo.ficha.motorista, 'João');
  assert.equal(resumo.itens.length, 2);
});

test('Programação: Filial embarque vem da primeira coluna "Filial" (código), não da segunda (nome)', async () => {
  const buf = await planilha(
    ['Nome Programador', 'Filial', 'Filial', 'Destino', 'SPE', 'Pedido de Venda', 'Cod Item', 'Nome Item', 'Quantidade', 'Dt Embarque', 'Placa Dianteira', 'Placa Carroceira'],
    [['Ana', 570, 'ITAJAI - ARMAZEM', 'SP', '3466', 'P1', 'C1', 'Seleta', 5, '24/11/2026', 'UMP6J34', 'UMP6J94']], 1);
  const r = await lerRelatorio('carregamento', buf);
  assert.equal(r.grupos[0].rows[0].filial, '570');
  assert.equal(resumoDoGrupo({ id: 1, fluxo: 'carregamento', registros: r.grupos[0].rows }).ficha.filial, '570');
});

test('Trânsito: reconhece os cabeçalhos do recebimento', async () => {
  const buf = await planilha(
    ['Cd Viagem Transporte', 'Cd Placa Veiculo', 'Destino', 'Codigo Item', 'Ds Item', 'Nm Tipo Aclimatação', 'Kg Transito', 'Faturamento', 'Dias em Transito'],
    [['V9', 'AAA1A11', 'Manaus', 'K1', 'Carne', 'Congelado', 1200, '03/12/2026', 3]]);
  const r = await lerRelatorio('recebimento', buf);
  assert.equal(r.linhas, 1);
  assert.deepEqual(r.grupos[0].keys.sort(), ['P:AAA1A11', 'V:V9']);
});

test('Trânsito: layout novo do BBOG6314, sem data, e placa de preenchimento ignorada', async () => {
  const buf = await planilha(
    ['Filial Origem', 'Codigo Filial Destino', 'Nota Fiscal', 'Placa Carreta Ajus', 'Placa Cavalo', 'Cd Viagem Transporte', 'Nr Container Ajus', 'Codigo Item', 'Nome Item', 'Qnt Item'],
    [['121', 570, 1, 'RXY4J96', 'RYO0A97', 345, 'CRLU1342204', 99, 'Frango', 11642.4], ['130', 573, 2, 'AAA0000', '', '', '', 57, 'Salsicha', 20]]);
  const r = await lerRelatorio('recebimento', buf);
  assert.equal(r.linhas, 1);
  assert.equal(r.ignoradas, 1);
  const { destino, filial, cavalo, cntr, item, quantidade } = r.grupos[0].rows[0];
  assert.deepEqual([destino, filial, cavalo, cntr, item, quantidade], ['121', '570', 'RYO0A97', 'CRLU1342204', 'Frango', 11642.4]);
});

test('planilha de outro relatório é recusada com mensagem clara', async () => {
  const buf = await planilha(['Nome', 'Idade'], [['Ana', 30]]);
  await assert.rejects(lerRelatorio('carregamento', buf), /cabeçalhos de Programação de Carregamento/);
  await assert.rejects(lerRelatorio('carregamento', new TextEncoder().encode('não é xlsx').buffer), /Não foi possível ler/);
});

test('patiamento: linha junta item e ficha', () => {
  const ficha = { chegada: '2026-12-05T08:00:00', status: 'Aguardando pátio', viagem: 'S1' };
  const l = linhaDoPatio({ id: 1, fluxo: 'carregamento', ficha, dados: { item: 'X' } });
  assert.deepEqual([l.tipo, l.item, l.viagem], ['Expedição', 'X', 'S1']);
});

test('ficha: valida opções, números e data', () => {
  const ok = normalizarFicha({ viagem: 'S1', lacre: 'L1', paletes01: '3', ...MOT });
  assert.equal(ok.ficha.lacre, 'L1');
  assert.equal(ok.ficha.status, 'Aguardando pátio');
  assert.match(ok.ficha.chegada, /^\d{4}-\d\d-\d\dT/);
  assert.match(normalizarFicha({ viagem: 'S1', paletes01: '3,5' }).erro, /quantidade inteira/);
  assert.match(normalizarFicha({ viagem: 'S1', pesoAberto: 'Talvez' }).erro, /Opção inválida/);
  assert.match(normalizarFicha({ viagem: 'S1', chegada: '2026-02-31T10:00' }).erro, /data e hora/);
});

test('ficha: placa, motorista e CPF obrigatórios', () => {
  assert.match(normalizarFicha({ viagem: 'S1', motorista: 'Ana', cpf: '12345678901' }).erro, /placa/);
  assert.match(normalizarFicha({ carreta: 'abc1d23', cpf: '12345678901' }).erro, /nome do motorista/);
  assert.match(normalizarFicha({ carreta: 'abc1d23', motorista: 'Ana', cpf: '123' }).erro, /CPF/);
  assert.match(normalizarFicha({ carreta: 'abc1d23', motorista: 'Ana', cpf: '12345678901' }).erro, /telefone/);
  assert.match(normalizarFicha({ ...MOT, lacre: '' }, 'recebimento').erro, /lacre/);
  assert.ok(normalizarFicha({ ...MOT, lacre: '' }, 'carregamento').ficha);
  assert.equal(formatarCpf('12345678901'), '123.456.789-01');
  assert.equal(formatarCpf('1234'), '123.4');
  assert.equal(formatarTelefone('11987654321'), '(11) 98765-4321');
  assert.equal(formatarTelefone('1187654321'), '(11) 8765-4321');
  assert.equal(formatarTelefone('1'), '(1');
  assert.equal(normalizarFicha({ cavalo: 'abc1d23', motorista: 'Ana', cpf: '123.456.789-01', telefone: '11987654321' }).ficha.cavalo, 'ABC1D23');
});
test('em trânsito: itens da viagem em linhas planas e Excel com a coluna Status da viagem', async () => {
  const registros = [
    { viagem: 'S9', carreta: 'AAA1A11', destino: 'Rio', pedido: '1', item: 'Frango', quantidade: 2, embarque: '2026-12-01', dias: 3 },
    { viagem: 'S9', carreta: 'AAA1A11', destino: 'Rio', pedido: '1', item: 'Peru', quantidade: 4, embarque: '2026-12-01', dias: 3 },
  ];
  const v = viagemEmTransito({ id: 7, fluxo: 'carregamento', registros });
  assert.equal(v.status, 'Em trânsito');
  assert.equal(v.itens.length, 2);
  assert.ok(v.itens.every((i) => i.viagem === 'S9' && i.status === 'Em trânsito' && i.chegada === ''));
  const chegada = linhaDoPatio({ id: 1, fluxo: 'carregamento', ficha: { chegada: '2026-12-05T08:00:00', status: 'Finalizado', saida: '2026-12-05T10:00:00', viagem: 'S2' }, origem: null, dados: null });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await (await exportarPatio([...v.itens, chegada])).arrayBuffer());
  const aba = wb.worksheets[0];
  const cab = aba.getRow(1).values;
  const col = (nome) => cab.indexOf(nome);
  assert.ok(col('Status da viagem') > 0);
  assert.ok(!aba.getRow(1).fill?.fgColor && !aba.getRow(1).getCell(cab.length).fill?.fgColor, 'azul só nas colunas usadas');
  assert.deepEqual([2, 3, 4].map((n) => aba.getRow(n).getCell(col('Status da viagem')).value), ['Em trânsito', 'Em trânsito', 'Finalizado']);
  assert.deepEqual([2, 3].map((n) => aba.getRow(n).getCell(col('SPE')).value), ['S9', 'S9'], 'dados da viagem repetidos em cada item');
  assert.ok(aba.getRow(4).getCell(col('Data de saída')).value instanceof Date);
});
test('colunas do Patiamento: Código da Filial logo depois de Data de chegada, Código Item entre SPE e Nome Item', async () => {
  const buf = await planilha(
    ['CD Destino', 'Destino', 'Cd Viagem Transporte', 'Codigo Item', 'Ds Item', 'Cd Placa Veiculo', 'Kg Transito', 'Faturamento'],
    [['570', 'NOVA VENEZA', 'V77', '42030', 'PES DE FRANGO', 'FQW2281', 900, '2026-10-23']],
  );
  const r = await lerRelatorio('recebimento', buf);
  const reg = r.grupos[0].rows[0];
  assert.equal(reg.filial, '570');
  assert.equal(reg.codigo, '42030');
  const v = viagemEmTransito({ id: 1, fluxo: 'recebimento', registros: r.grupos[0].rows });
  assert.equal(v.filial, '570');
  assert.equal(v.itens[0].filial, '570');
  const chegada = linhaDoPatio({ id: 2, fluxo: 'carregamento', ficha: { chegada: '2026-12-05T08:00:00', status: 'Aguardando pátio', viagem: 'S2', filial: '570' }, origem: null, dados: null });
  assert.equal(chegada.filial, '570');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await (await exportarPatio([...v.itens, chegada])).arrayBuffer());
  const cab = wb.worksheets[0].getRow(1).values.filter(Boolean);
  const pos = (n) => cab.indexOf(n);
  assert.ok(pos('Data de chegada') + 1 === pos('Código da Filial') && pos('Código da Filial') + 1 === pos('Tipo'));
  assert.ok(pos('SPE') < pos('Código Item') && pos('Código Item') + 1 === pos('Nome Item'), 'Pedido pode ficar entre SPE e Código Item, mas nada entre Código Item e Nome Item');
});
test('coluna de destino: Recebimento Origem, Expedição Destino, Todas Origem/Destino (tela e Excel)', async () => {
  assert.equal(tituloDestino('recebimento'), 'Origem');
  assert.equal(tituloDestino('carregamento'), 'Destino');
  assert.equal(tituloDestino(''), 'Origem/Destino');
  for (const [fluxo, esperado] of [['recebimento', 'Origem'], ['carregamento', 'Destino'], ['', 'Origem/Destino']]) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await exportarPatio([], fluxo)).arrayBuffer());
    assert.ok(wb.worksheets[0].getRow(1).values.includes(esperado), `Excel ${fluxo || 'todas'}: ${esperado}`);
  }
});

test('tempo no pátio: espera, destaque acima de 12 h e duração com saída', async () => {
  const { tempoNoPatio } = await import('../src/chegada/campos.js');
  const ficha = { status: 'Aguardando pátio', chegada: '2026-12-23T08:00:00' };
  assert.deepStrictEqual(tempoNoPatio(ficha, '2026-12-23T20:00:00'), { texto: 'no pátio há 12 h 0 min', atrasado: false });
  assert.equal(tempoNoPatio(ficha, '2026-12-23T20:01:00').atrasado, true);
  assert.equal(tempoNoPatio({ ...ficha, status: 'Finalizado', saida: '2026-12-23T08:45' }).texto, 'ficou 45 min');
  assert.equal(tempoNoPatio({ ...ficha, status: 'Finalizado' }), null);
});

test('exportação pagina até vir página incompleta', async () => {
  const { todasAsPaginas } = await import('../src/chegada/api.js');
  const total = Array.from({ length: 1100 }, (_, i) => i);
  assert.deepStrictEqual(await todasAsPaginas(async (n, d) => total.slice(d, d + n)), total);
});
