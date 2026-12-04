# Design

Modo Operate. Ferramenta de pátio: PC na balança e na Chegada, celular na portaria.

## Mundo
- Papel de balança e prancheta de pátio: fundo de papel quente (`--fundo`), barra lateral um tom mais escura (`--lateral`), painéis `--cartao` com linha fina e raio 6 px. Sem sombra, exceto em diálogos.
- Tinta quase preta (`--tinta`) é a cor da ação principal, do item ativo da navegação e do filtro ativo. Azul de sinalização (`--acento`) só para foco, progresso e seleção informativa.
- Estados por texto + tom: pendente (âmbar), liberado (verde), cancelado (vermelho), em etiqueta retangular com borda, nunca só cor.

## Tipografia
- Barlow (400/500/600/700, autohospedada em `public/fonts`), uma família só. Algarismos tabulares no corpo inteiro.
- Cabeçalhos de tabela e de grupo em maiúsculas pequenas com tracking; resto em caixa normal. Base 16 px.

## Estrutura
- Barra lateral fixa (15,5 rem): emblema da Controladoria (já com o Seara) sobre faixa branca, nome do produto, sistemas (Saída, Chegada, Usuários), usuário embaixo. Abas do sistema no topo do conteúdo.
- Abaixo de 900 px a barra vira barra de topo (logo, sistemas em linha, Conta/Sair). Portaria: sem lista de sistemas.
- Tabelas com cabeçalho de papel e linha de hover branca; Patiamento rola na horizontal com a primeira coluna fixa.
- Placa no estilo Mercosul (faixa azul no topo) é o único elemento "ilustrado".

## Não fazer
- Cartões iguais com ícone, métricas gigantes, faixas coloridas laterais, gradientes, vidro, pílulas, azul genérico de SaaS.
