# Modelo Firestore (contrato do cliente)

Quem garante: `firestore.rules`. Exemplo executável de cada gravação: `tests/regras/apoio.mjs`.

## Convenções
- `agora` = `serverTimestamp()`. `ts` = Timestamp. `uid` = UID do Auth (= UUID do Supabase). `nome` = `perfis/{uid}.nome`.
- Campos listados são todos obrigatórios (use `null` quando vazio); campo a mais é recusado.
- Cada operação é **um** `runTransaction` ou `writeBatch` com todos os documentos listados.
- `lacreN` = `normalizarLacre`; `placaN` = `normalizarPlaca` (`util.js`); `sha` = SHA-256 em hexa minúsculo.
- Hora do aparelho: online mande `agora`. Operação da fila: mande `ts` de `quando`, entre agora-7d e agora+5min e nunca antes de `criado_em` (use `criado_em`). Fora disso, ou se recusar por causa disso, mande `agora`.
- `permission-denied` não diz o motivo: releia no servidor antes de decidir (ver plano).

## Coleções
| Documento | Campos |
|---|---|
| `perfis/{uid}` | `nome` str 1..120, `email` str, `papel` `balança`/`portaria`/`admin`/`comercial`/`logística`/null, `pode_apagar_historico` bool, `trocar_senha` bool, `criado_em` ts (só os 3 primeiros obrigatórios: nome, papel, flag) |
| `saidas/{id}` | `placa`, `observacao` str 1..200/null, `status` `pendente`/`liberado`/`cancelado`, `lacre_vazio` bool, `lacre_sal` str 16..64, `lacre_hash` str(3), `id_cliente`, `criado_em` ts, `criado_por`, `criado_por_nome`, `saida_em`, `saida_por`, `saida_por_nome`, `cancelado_em`, `cancelado_por`, `cancelado_por_nome`, `motivo_cancelamento` |
| `saidas_lacre/{id}` | `lacre` str 1..40 (trim); na saída: `conferido` str, `conferido_em` ts, `conferido_por` |
| `placas_pendentes/{placa}` | `saida` = id |
| `auditoria/{id}` | `quando` = agora, `quem`, `quem_nome`, `acao`, `quantos` int, `detalhe` map |
| `contadores/chegada`, `contadores/importacao` | `ultimo` int (cria com 1, depois +1) |
| `chegadas/{seq}` | `seq` int, `fluxo`, `ficha` map, `chave_id`, `itens` list de `dados` (<= 3000), `origem` int/null, `chegada_em` ts, `registrado_em` agora, `registrado_por`, `registrado_por_nome`, `revisao` int, `saida_id` (só após a saída) |
| `chegadas_privado/{seq}` | `cpf` str, `lacre` str (`''` se não houver). Toda chegada precisa ter, inclusive as migradas (sem ele não edita nem apaga) |
| `chegada_chaves/{chave_id}` | `chegada` = seq (int) |
| `chegada_aberta/{placa}` | `id` = seq (int). Sem dados pessoais |
| `chegada_ativas/{fluxo}` | `importacao` int, `arquivo`, `linhas`, `ignoradas`, `criado_em` |
| `chegada_importacoes/{seq}` | `seq`, `fluxo` (`carregamento`/`recebimento`/`ravex`), `arquivo` str 1..200, `concluida` bool, `criado_em` agora, `criado_por`; ao concluir: `linhas`, `ignoradas` |
| `.../partes/{n}`, `.../privado/{n}` | `dados` str JSON <= 500000 |

- IDs: saída nova = `idCliente` (UUID minúsculo, `crypto.randomUUID()`); saída migrada = id numérico em texto; chegada e importação = `String(seq)`; partes `0,1,2...`.
- `ficha`: mesmas chaves de `campos.js` **sem** `cpf` e `lacre`, todas string; `status` e `chegada` obrigatórios; `saida` é **ts** (não string); `wms` = `{status, msg, em: ts}`. O app normaliza (trim, maiúsculas, etc.) antes de gravar.
- `chegada_em` = `new Date(ficha.chegada + '-03:00')`.
- `chave_id`: com SPE `"{fluxo}_v_" + sha(viagem.trim().toUpperCase())`; sem SPE `"{fluxo}_p_" + sha((placaN(carreta)||placaN(cavalo)) + ':' + chegada.slice(0,10))`.
- Partes (`dados`): `[{id, keys, rows}]`, `id = importacao*100000 + índice` (é o `origem`); `rows` sem `cpf`/`lacre`. `privado/{n}`: os `cpf`/`lacre` dos mesmos grupos, por `id` e índice da linha.

## Saídas

### Criar (balança/admin)
`sal = randomUUID()`, `l = lacre.trim()`.
1. `set saidas/{id}`: `status:'pendente'`, `id_cliente:id`, `lacre_sal:sal`, `lacre_hash: sha(sal+lacreN(l)).slice(0,3)`, `lacre_vazio: lacreN(l)==='VAZIO'`, `criado_em`, `criado_por:uid`, `criado_por_nome:nome`, campos de saída/cancelamento `null`.
2. `set saidas_lacre/{id}`: `{lacre:l}`.
3. `set placas_pendentes/{placa}`: `{saida:id}`.

Recusou: leia `saidas/{id}` (existe = reenvio, sucesso); leia `placas_pendentes/{placa}` (existe = "Esta placa já está aguardando saída").

### Registrar saída (portaria/admin)
Antes, na transação: `get saidas/{id}` (se `liberado` e `saida_por == uid`, sucesso sem gravar; se não `pendente`, erro) e `get chegada_aberta/{placa}`.
1. `update saidas/{id}`: `status:'liberado'`, `saida_em`, `saida_por:uid`, `saida_por_nome:nome`.
2. `update saidas_lacre/{id}` (sem ler): `conferido:` lacre digitado, `conferido_em: agora`, `conferido_por: uid`.
3. `delete placas_pendentes/{placa}`.
4. Só se o índice existir: `update chegadas/{idx.id}` `{'ficha.status':'Finalizado', 'ficha.saida': <mesmo valor de saida_em>, saida_id: id}` e `delete chegada_aberta/{placa}`.

Recusou com o passo 4: repita **sem** ele (a chegada nunca trava a portaria: saída anterior à chegada, índice velho). Se passar e o motivo não for `chegada_em > saida_em`, grave `auditoria` `{acao:'erro_finalizar_chegada', quantos:0, detalhe:{saida, placa, erro}}`. Recusou sem o passo 4 e a saída segue `pendente`: lacre não confere.

### Cancelar (balança/admin)
1. `update saidas/{id}`: `status:'cancelado'`, `cancelado_em`, `cancelado_por`, `cancelado_por_nome`, `motivo_cancelamento` (trim, 3..200).
2. `delete placas_pendentes/{placa}`.
Reenvio: se já `cancelado` por `uid`, sucesso.

### Apagar histórico (`pode_apagar_historico`)
Lotes de até 25 saídas: `delete saidas/{id}` + `delete saidas_lacre/{id}`. Pendentes (se incluídas): lotes de até 9, com `delete placas_pendentes/{placa}` junto (a trava nunca é apagada sozinha). No último lote: `set auditoria/{auto}` (id automático; `chegada_*` é reservado) `{acao:'apagar_historico', quantos, detalhe:{incluiu_pendentes, cadastro_de, cadastro_ate}}`.

## Usuários (admin)
| Operação | Gravação |
|---|---|
| Criar | 2ª instância do app: `createUserWithEmailAndPassword`; depois, na 1ª, `set perfis/{novoUid}` com `pode_apagar_historico:false`, `trocar_senha:true` |
| Editar / "Sem acesso" | `update perfis/{uid}` (`nome`, `papel`; sem acesso: `papel:null, pode_apagar_historico:false`) |
| Próprio usuário trocou a senha | `update perfis/{uid}` `{trocar_senha:false}` |
| Listar | `getDocs(perfis)` |
| Excluir / nova senha alheia | não há: "Sem acesso" / e-mail de redefinição |

`pode_apagar_historico = true` só pelo console. Perfil inexistente ou `papel:null` = "Usuário sem acesso".

## Chegada (balança/admin, só online)

### Registrar (`chegada_registrar`)
Transação: `get contadores/chegada` (`seq = ultimo+1`), `get chegada_chaves/{chave_id}` da própria base (existe = `[duplicada]`), sem SPE também a chave do cavalo (e da carreta), a mesma chave na outra base (existe = pedir confirmação `[outra-base]`), `get chegada_aberta/{placa}` e a chegada apontada.
1. `set contadores/chegada` `{ultimo:seq}`.
2. `set chegadas/{seq}` (`revisao:0`, sem `saida`/`wms`). `origem` só se for do relatório ativo do fluxo.
3. `set chegadas_privado/{seq}` `{cpf, lacre}` (CPF 11 dígitos; lacre obrigatório no recebimento).
4. `set chegada_chaves/{chave_id}` `{chegada:seq}`.
5. Se `Aguardando pátio`, para cada placa (carreta, cavalo): `set chegada_aberta/{placa}` `{id:seq}`, só se a atual não existir, não estiver aguardando ou tiver `chegada_em` <= a nova.

### Editar (`chegada_editar`)
Transação: ler `chegadas/{seq}`; `depois = {...antes.ficha, ...mudanças}` (nunca `status`, `saida`, `wms`; `chegada` vazia mantém a antiga).
1. `update chegadas/{seq}` `{ficha: depois, chave_id, revisao: antes.revisao+1, chegada_em}`.
2. `set chegadas_privado/{seq}` se CPF/lacre mudou.
3. Se `chave_id` mudou: `delete chegada_chaves/{antigo}` + `set chegada_chaves/{novo}`.
4. `set auditoria/chegada_editar_{seq}_{revisao}` `{acao:'chegada_editar', quantos:1, detalhe:{id:seq, revisao, antes: antes.ficha, depois, privado_antes}}` (`privado_antes` = `chegadas_privado/{seq}` como estava; leia na transação).
5. Se placa mudou: ajustar `chegada_aberta`.

### Mudar status (`chegada_mudar_status`)
Transação: ler; se `ficha.status != de`, `[conflito]`.
- `update chegadas/{seq}` `{'ficha.status': para}`; voltando para `Aguardando pátio`, também `'ficha.saida': deleteField()`.
- `Finalizado`: `delete chegada_aberta/{placa}` que apontem para ela. `Aguardando pátio`: `set` como no registro.

### WMS (`chegada_wms_status`)
`update chegadas/{seq}` `{'ficha.wms': {status:'Lançada'|'Erro', msg, em: agora}}`. `Erro` depois de `Lançada` é recusado: ignore.

### Apagar (`chegada_apagar`, exige `pode_apagar_historico`)
Um lote: `delete chegadas/{seq}`, `delete chegadas_privado/{seq}`, `delete chegada_chaves/{chave_id}`, `delete chegada_aberta/{placa}` que apontem para ela, `set auditoria/chegada_apagar_{seq}` `{acao:'chegada_apagar', quantos:1, detalhe:{id:seq, fluxo, ficha, privado_antes}}`.

### Importar (`chegada_importar_*`)
1. Iniciar (transação): `set contadores/importacao`, `set chegada_importacoes/{seq}` `concluida:false`.
2. Lotes: `set .../partes/{n}` e `.../privado/{n}`, um por vez (só quem iniciou, enquanto aberta).
3. Concluir (lote): `update chegada_importacoes/{seq}` `{concluida:true, linhas, ignoradas}` + `set chegada_ativas/{fluxo}`. Recusado se já há ativa mais nova. Exige `partes/0`.
4. Limpeza (depois): manter as 2 últimas concluídas por fluxo; apagar partes e privado **antes** do documento da importação (nunca a ativa).

### Leituras
- `chegada_importacoes_ativas`: `get chegada_ativas/{carregamento,recebimento,ravex}`.
- `chegada_buscar` / `ravex_consultar`: partes da importação ativa, filtrar em memória (limites 20 e 50).
- `chegada_listar` / `patio2`: query em `chegadas` (índice `fluxo`+`seq desc`), filtrar em memória. `obter`: `chegadas` + `chegadas_privado`.
- `chegada_transito`: partes ativas menos as chegadas (regra de `chegada.sql`; a demo em `chegada/api.js` já faz).
- Comercial/logística: só `chegadas`, `chegada_ativas` (menos ravex) e `partes`. Precisam do `criado_em` da ativa para o trânsito.

## Mais fraco que o SQL (o cliente é responsável)
- Normalização dos campos, data impossível (31/02), `chegada_em` coerente com `ficha.chegada`, conteúdo de `itens` (inclusive CPF/lacre dentro deles).
- `[conflito]` de status, confirmação de outra base, escolha da chegada em `chegada_aberta`. Índice guarda só uma por placa: a segunda que aguardava não finaliza sozinha.
- Auditoria de apagar histórico não é obrigatória pela regra; apagar em lotes não é atômico.
- Hora do aparelho até 5 min no futuro é gravada como veio.
