# Design

Modo Operate. Ferramenta de pátio: PC na balança e na Chegada, celular na portaria.

## Mundo
- Papel de balança e prancheta de pátio: fundo de papel quente (`--fundo`), barra lateral um tom mais escura (`--lateral`), painéis `--cartao` com linha fina e raio 6 px. Sem sombra, exceto em diálogos e menus suspensos.
- Tinta quase preta (`--tinta`) é a cor da ação principal, do item ativo da navegação e do filtro ativo. Azul de sinalização (`--acento`) só para foco, progresso e seleção informativa.
- Estados por texto + tom: pendente (âmbar), liberado (verde), cancelado (vermelho), em etiqueta retangular com borda, nunca só cor. Etiqueta só onde pede atenção; cartões já finalizados são neutros.

## Tipografia
- Barlow (400/500/600/700, autohospedada em `public/fonts`), uma família só. Algarismos tabulares no corpo inteiro.
- Tudo em caixa normal, sem tracking (menos a placa). Título de grupo maior que o texto. Base 16 px.

## Estrutura
- Menu lateral recolhido (4,5 rem, só ícones). Ao passar o mouse ou focar com Tab, abre (15,5 rem) com o nome do produto, os rótulos e o usuário, e o conteúdo se ajusta junto, sem sobrepor. Emblema da Controladoria no topo.
- Cabeçalho: nome do sistema e abas. Endereço por aba (`#/sistema/aba`); voltar do navegador percorre as abas.
- Abaixo de 900 px o menu vira barra de topo com ícones e rótulos sempre visíveis. Portaria: sem lista de sistemas.
- Registrar: em tela larga a ficha fica à esquerda e o relatório vinculado, com os itens da carga, num painel à direita.
- Tabelas com cabeçalho de papel e linha de hover branca. Patiamento: colunas à escolha (o Excel leva todas) e primeira coluna fixa. Listas têm esqueleto, erro com "tentar de novo" e vazio que aponta o próximo passo.
- Login: marca à esquerda sobre branco, formulário à direita sobre o papel.
- Ícone e splash do app usam as mesmas cores (tinta, azul da placa, verde); splash sobre o papel (`--fundo`), como o app. O logo da Controladoria fica como é.
- Placa no estilo Mercosul (faixa azul no topo) é o único elemento "ilustrado".

## Sistema de tokens
- Cor, tipo (7 tamanhos), espaço (6 passos), raio, camadas e tempo em `:root` de `src/style.css`. Valor solto fora dos tokens é exceção a justificar.
- Ação principal e item ativo do menu: tinta cheia. Filtro e escolha ativa: fundo branco com contorno. Azul só para foco e seleção informativa.

## Não fazer
- Cartões iguais com ícone, métricas gigantes, faixas coloridas laterais, gradientes, vidro, pílulas, azul genérico de SaaS.
