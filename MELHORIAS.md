# Auditoria de 2026-12-23 (corrigido em 2026-12-23, branch `melhorias-auditoria`)

3 revisores + telas na demo. `npm test` 45/45, build ok. Design 28/40.

## P1: dado errado ou perdido
- [x] Índice em `chegada_itens(origem)`: sem ele a importação estoura o tempo com volume. `chegada.sql:51,141`.
- [x] Ficha herda viagem anterior: trocar SPE/placa não refaz o vínculo; "Desvincular" mantém campos; busca em voo preenche ficha nova. `registrar.js:106,140,155`.
- [x] Recebimento pode sair como Expedição (Ctrl+Enter antes da busca, ou 2 viagens sem escolha). `registrar.js:179`.
- [x] Fila offline descarta em 502/timeout/sem sessão, sem reenviar. `offline.js:304`, `api.js:142`.
- [x] Cadastro já gravado vira "não aceito". `offline.js:224`.
- [x] Exclusão sem registro de autor e sem backup documentado. `schema.sql:225`, `chegada.sql:351`.

## P2: incorreto na tela ou no WMS
- [x] Limite 200 do pátio conta itens: veículo aguardando some. `chegada_patio`.
- [x] Excel do Patiamento pode cortar em 1000 linhas (conferir Max rows). `chegada/api.js:74`.
- [x] Histórico por data antiga vem vazio (500 antes do filtro). `api.js:218`.
- [x] WMS: lançamento duplicado após 150 s ou reload; job preso se `stvapl` não carrega. `wms.js:25`, `background.js:29`.
- [x] Erro do WMS some em aviso curto; Finalizado mostra "Lançada" (mantido por decisão). `registrar.js:189`, `bases.js:48`.
- [x] Saída finaliza agora a chegada mais recente da placa.
- [x] Comercial/Logística recebem CPF e lacre pela API. `chegada.sql:415`.
- [x] Admin obtém "apagar histórico" redefinindo senha alheia. `usuarios/index.ts:158`.
- [x] Hora do aparelho vale mesmo online. `offline.js:444`.

## Visual
- [x] Patiamento rola a página inteira (1920 px em tela de 1440); Status fora da vista.
- [x] Aviso cobre "Limpar"/"Registrar chegada".
- [x] Portaria: "Sair" só dentro de "Trocar senha" (desde a0a484a); rótulo não indica.
- [x] Ficha abaixo de 1280 px: relatório vinculado empurra o formulário. `style.css:420`.
- [x] Celular (admin): ~210 px de cabeçalho antes da busca.
- [x] Ravex em card de meia largura, sem "buscando" nem atraso. `importar.js:84`.

## Falta
- [x] Editar ficha de chegada (placa errada quebra WMS e finalização).
- [x] Exportar histórico de saídas.
- [x] Filtro por data e atualização automática em Bases/Patiamento.
- [x] Tempo no pátio e alerta de veículo parado.
- [x] Testes de `offline.js`, Edge Function e extensão; conferir `version` do manifest no CI.

## Pendente
- [ ] Testar extensão no WMS real, APK no aparelho e restauração do backup.
- [ ] Lista de Bases não mostra duração de finalizadas (`chegada_listar` sem `saida`).
- [ ] Auditoria sem tela e sem limpeza.

---

# Melhorias propostas (auditoria de 2026-12-09)

- Origem: 5 revisões só de leitura (front, back/SQL/CI, unslop, web-design-guidelines, claude-code-setup).
- Aplicado em 2026-12-09 (3 agentes + revisão de diff). `npm test` 38/38, build ok. `[x]` = feito; `[ ]` = adiado.
- A rodar à mão: `schema.sql` e `chegada.sql` no Supabase, republicar Edge Function `usuarios`, recopiar `extensao-wms/` (1.2.1) em cada PC, conferir Variables `SUPABASE_URL`/`SUPABASE_ANON_KEY` no GitHub.
- Veredito unslop: slop leve; identidade própria do produto.
- Achados vêm de leitura/grep; conferir no código e no navegador antes de corrigir.

## P1 — antes da próxima versão
- [x] **Saída offline pode se perder** com token vencido + rede oscilando: erro 42501/"JWT expired" vira recusa. `src/api.js:142`, `src/offline.js:291`. Tratar como sem conexão. Reproduzir antes.
- [x] **Build sem variáveis do Supabase vira demonstração** e publica Release `--latest`. `apk.yml:68,106`, `pages.yml:38`. Falhar o build se `SUPABASE_URL`/`ANON_KEY` vazias.
- [x] **Foco vai ao body** após salvar/cancelar (card removido). `portaria.js:121`, `balanca.js:255`, `comum.js:66`. Focar `#busca` após `carregar()`.
- [x] **Contorno de foco cortado** em `.abas`, `.sistemas` (celular), `.tabela-rolagem`. `style.css:297,475,206`. Padding 4px ou offset negativo.

## P2
**Dados e segurança**
- [x] Cadastro offline não confere placa duplicada na cópia local. `offline.js:227`.
- [x] Lacre chega ao cliente da portaria (política `saidas_ler`, Realtime, cache). `schema.sql:209`. Decisão de design: só se for exigência de segurança.
- [x] Atualizador pode baixar/instalar duas vezes. `atualizador.js:164`.
- [x] Sem CSP. `index.html:3` (aplicar só no build; `'unsafe-inline'` em style por causa de `atualizador.js:99`).
- [x] Extensão WMS lança em dobro após o limite de 150 s. `extensao-wms/background.js:20`.
- [x] Autoatualização da extensão confia (main protegida: PR obrigatório, admin pode empurrar direto) em qualquer push em `main`. Proteger `main` com PR.

**Acessibilidade**
- [x] `#faixa-rede` com `aria-live` + `hidden` não é anunciada. `main.js:245,333`.
- [x] Região `#aviso` (`role=status`) criada só na 1ª chamada; mover para `index.html`. `util.js:61`.
- [x] Erro de senhas diferentes não foca o campo nem usa `aria-describedby`. `senha.js:29`; idem `registrar.js:75`.
- [x] Sem nome acessível: `nav.filtro` (`balanca.js:37,41`, `comum.js:24`), `#dlg-recusas` (`main.js:348`), `<aside class="lateral">` (`main.js:205`).
- [x] `scroll-padding-top`/`scroll-margin` para sticky `.cabeca`, `.busca-portaria`, `.lateral`. `style.css:83`.
- [x] `.btn:active` sem feedback e tap-highlight zerado. `style.css:127,89`.

**Interface e copy**
- [x] "Sem acesso" em vermelho (classe `cancelado`). `usuarios.js:167`.
- [x] "Carregando…" em texto; usar `esqueleto()`. `balanca.js:62`, `usuarios.js:56`, `portaria.js:20`, `importar.js:12`.
- [x] "Conta" vs "Trocar senha". `main.js:283`, `main.js:221`, `senha.js:9`.
- [x] Tamanhos fora da escala `--t1..--t7`: `style.css:168,266,157`.
- [x] Motivo do cancelamento sem dica 3–200 + `minlength`. `balanca.js:71`.
- [x] Espaçamento fora da grade 4px (9, 10, 14, 6, 7, 11, 34, 46px). `style.css:112,122,172,199,208,215,249,261,295,300,373,406`. Medir altura de campos/botões depois.

## P3 — se sobrar tempo
**Front / CSS**
- [x] Durações fixas; usar `--rapido`/`--medio`. `style.css:124,173,255,329,388`.
- [x] Cor fora de token: `#000` (`:316`), `rgb(29 27 23/…)` (`:182,183,226,396`).
- [x] Números mágicos: `top:76px` (`:414`), `z-index:7` (`:373`).
- [x] Preload só de 400/600; labels usam 500, placas 700. `index.html:8`.
- [x] `theme-color` #e8e5dc vs fundo #f2f0ea. `index.html:6`.
- [x] CSS duplicado: reduced-motion (`:388` e `:489`), `.patio th:first-child` (`:378-379`), seletor `:198`.
- [x] Classes sem CSS removidas
- [x] `.barra span` anima `width`: usar `transform: scaleX`. `style.css:329`, `atualizador.js:99`.
- [x] Peso 700 fora da placa → 600: `.inicial` (`:262`), `.nao-enviado` (`:320`).
- [x] Tracking negativo em h1–h3 → 0. `style.css:98`.
- [x] `.alternar` min-height 32px; 44px em `pointer: coarse`. `style.css:384`.
- [x] Ícones 22px/1.75 vs padrão 18px/1.5. `icones.js:13`.
- [x] Hover em `.card` e `.menu-linha > summary`. `style.css:430,221`.
- [x] `safe-area` em `.login`/`.login-marca`. `style.css:233,463`.

**Front / HTML e JS**
- [x] `h3` sem `h2` (`importar.js:11`); telas sem `h1` (`main.js:144`, `senha.js:9`).
- [x] "Pular para o conteúdo" é `<button>`; usar `<a href>`. `main.js:201`.
- [x] `aviso` usa `role=status` também para erro. `util.js:62`.
- [x] `aria-live` nos contadores. `balanca.js:38`, `portaria.js:19`.
- [x] `spellcheck="false"`/`autocomplete="off"` em e-mail e buscas. `login.js:17`, `usuarios.js:33,51`, `balanca.js:47`, `bases.js:18`, `importar.js:17`.
- [x] Botão "Entrando…" sem `aria-busy`. `login.js:28`, `senha.js:32`, `usuarios.js:115`, `portaria.js:118`, `registrar.js:159`.
- [x] `aria-label` do `<summary>` ≠ texto visível "Mais". `usuarios.js:171`.
- [x] Reflow forçado. `comum.js:107`.
- [x] `toLocaleString` → `Intl.NumberFormat`. `patiamento.js:74,98`.
- [x] content-visibility nos cards da portaria (linhas de tabela ficaram de fora: quebra sticky)
- [x] Copy: reticências em placeholders (`bases.js:18`, `patiamento.js:47`, `portaria.js:15`, `balanca.js:72`), "VAZIO." (`portaria.js:29`), "PLACA liberado" → "Saída de X registrada" (`portaria.js:124`), aspas retas (`usuarios.js:96`).
- [x] Dica de atalho Ctrl+Enter só em `title`. `registrar.js:42`. "Não enviado" só em `title`. `balanca.js:228`.

**Back-end / SQL / CI**
- [x] `tentarDeNovo` não removido após sucesso; remonta a tela. `main.js:105`.
- [x] `saidaPeloBotao` fica `true` ao sair offline. `main.js:116`.
- [x] Data da chegada validada só por regex no banco. `chegada.sql:249`.
- [x] Lacre: `\s` do JS ≠ Postgres (NBSP). `util.js:20`, `schema.sql:75`.
- [x] Extensão: `host_permissions` amplo e `localhost` no content script. `manifest.json:7,13`.
- [x] Plugin Android aceita qualquer URL https. `AtualizadorPlugin.java:118`.
- [x] `apk.yml`: `persist-credentials: false`, `--target "$GITHUB_SHA"`; filtro `!src/chegada/**` errado (`:19`, `:42`, `:108`).
- [x] `offline.js:38,75`: erro de cota engolido; JSON corrompido apaga a fila.
- [x] Timers de `Promise.race` nunca limpos. `offline.js:124`, `api.js:123`.
- [x] `chegada_transito` sem índice por placa. `chegada.sql:393`.
- [x] Advisory lock cobre só uma chave. `chegada.sql:266`.
- [x] Sem `set search_path` em `normalizar_lacre`, `hora_do_aparelho`, `chegada_texto`, `chegada_placa`.
- [x] "Sem acesso" apaga `perfis` e perde `pode_apagar_historico`. `usuarios/index.ts:143`.
- [x] Código morto removido, incluindo suporte a schema antigo (schema atual agora é obrigatório)
- [x] Sem preconnect ao Supabase. `index.html:8`.

## Automação `.claude/` (claude-code-setup)
- [x] Hook PreToolUse: bloquear edição de `assinatura/` e `.env*`.
- [x] Hook PostToolUse: `npm test` ao editar `supabase/*.sql`.
- [x] Subagente `ui-reviewer` com PRODUCT.md/DESIGN.md.

## Não coberto
- Sem verificação visual (foco cortado, espaçamento, hover do menu lateral).
- `taste-skill` não se aplica (é para site novo).
- Não lidos por inteiro: `telas/login.js`, `usuarios.js`, `api-demo.js`, `AtualizadorPlugin.java` (só grep).

## Em aberto / decidido depois da conferência
- [ ] `registrar_saida` sem limite de tentativas de lacre (`schema.sql:172`). Contar falhas exige não dar `raise` (rollback apaga o contador) e muda o contrato com APKs antigos. Decidir.
- Paginação da balança: descartada. 500 linhas ≈ 4 ms de HTML + 80 ms de layout no PC; há aviso "Mostrando os 500 mais recentes".
- `style.css` `@media print` mantém 11px de propósito (quebra de página).
- `util.js` normaliza lacre com espaços ASCII e `schema.sql` com `\s` do Postgres: diferem só com espaços Unicode raros.
- Conferência (agente): 58 feitos, 3 parciais, 2 não feitos; os 2 reais (foco da portaria, `--target` no `apk.yml`) foram corrigidos. "Sem acesso" já usa `status neutro` (falso positivo).

