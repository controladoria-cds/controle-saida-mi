# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- Balança (PC, escritório): cadastra saídas, e agora registra e consulta chegadas, importa relatórios e usa o Patiamento.
- Portaria (celular, APK): só registra saída de veículo confirmando o lacre. **Não vê nada de Chegada**: nem menu, nem dados, nem a rota.
- Admin: tudo, mais a aba Usuários.
- Uso interno com login. Mesmos usuários e senhas do Supabase de hoje.

## Product Purpose
Um site só para o fluxo de veículos da unidade. **Saída**: a balança cadastra PLACA + LACRE, a portaria libera só se o lacre bater. **Chegada**: a equipe importa Programação e Trânsito, localiza por viagem (SPE) ou placa, preenche a ficha, registra itens no Patiamento e finaliza o status. Substitui o app antigo "Chegada Veiculo", que tinha servidor Node embutido e SQLite local.

## Operating Context
- Balança e Chegada no PC, o dia todo, com várias pessoas ao mesmo tempo. Portaria no celular, em pé, em campo.
- Dados persistem no Supabase (antes: arquivo SQLite no PC). Importação de XLSX roda no navegador.
- Fluxos da Chegada: Expedição (carregamento) e Recebimento. Status da viagem: Em trânsito (viagem do relatório sem chegada, calculado), Aguardando pátio (chegada registrada), Finalizado (saída liberada pela portaria).

## Capabilities and Constraints
- Funções em `perfis`: balança, portaria, admin, comercial, logística. Chegada: balança e admin; comercial e logística só consultam o Patiamento.
- Portaria sem acesso a Chegada deve valer no banco (RLS), não só no app.
- Estado: base da Chegada começa zerada (sem migrar o SQLite antigo).
- Classificação de cheios/vazios do Patiamento depende de regra que a equipe ainda não forneceu: não inventar.
- Sem framework de UI; Vite + JS puro; APK via Capacitor; Supabase.

## Brand Commitments
- Emblema da Controladoria Administrativa (Seara CDs), `public/marca.webp`, copiado do projeto `dashboard`, na barra lateral e no login, sem redesenhar. Ele já traz o logo Seara; JBS saiu.
- Nome do site: Controle de Entrada e Saída - MI (a confirmar; usuário aceita sugestões).
- Interface em pt-BR.

## Evidence on Hand
- Projeto antigo em `..\App Chegada Veiculo` (PRODUCT.md, DESIGN.md, fields.js, server.mjs, reports.mjs, public/).
- Sem capturas de tela nem dados reais de relatórios XLSX nesta pasta.

## Product Principles
1. Portaria enxerga só o que precisa para liberar um veículo.
2. Cada sistema é uma seção da mesma casa, com um login e uma navegação.
3. Regra de negócio vive no banco; o app só a espelha.
4. Leitura rápida em tabela, no PC e sob pressa.
5. Não afirmar o que a equipe não confirmou (classificação, regras de pátio).

## Accessibility & Inclusion
- Foco visível, estado nunca só por cor, alvos de toque grandes na Portaria.
