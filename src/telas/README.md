# src/telas/

Cada tela recebe o elemento onde se desenha e devolve uma função que a desmonta (assinaturas, relógios, esperas). `main.js` chama essa função ao trocar de aba.

| Arquivo | Tela |
|---|---|
| `comum.js` | O que as telas dividem: seletor, guarda de resposta antiga, filtros com `aria-pressed`, esqueleto/erro/vazio de lista, diálogo que só fecha quando a ação dá certo, atualização em tempo real |
| `login.js` | Marca à esquerda, e-mail e senha à direita. No modo demonstração mostra os usuários de teste |
| `senha.js` | Troca de senha (obrigatória após senha nova ou voluntária) |
| `balanca.js` | PC. "Nova saída", lista "Aguardando saída" (com contagem) / "Histórico", cancelar pendente com motivo |
| `portaria.js` | Celular. Fila "Aguardando saída", folha "Registrar saída" com conferência do lacre |
| `usuarios.js` | Só admin. Novo usuário e tabela com Editar e menu Mais (Nova senha, Excluir) |
| `chegada/lista.js` | Peças comuns de Bases e Patiamento (filtro de datas, tempo no pátio) |
| `chegada/registrar.js` | Ficha única, busca no relatório importado (painel ao lado em tela larga), rascunho que sobrevive à troca de aba, Ctrl+Enter |
| `chegada/bases.js` | Lista paginada de chegadas, ficha e troca de status |
| `chegada/patiamento.js` | Uma linha por item da carga, escolha de colunas, exportação para Excel |
| `chegada/importar.js` | Importação de Programação e Trânsito (XLSX lido no navegador) |
