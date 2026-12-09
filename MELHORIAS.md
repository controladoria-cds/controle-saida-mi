# Melhorias propostas (auditoria de 2026-12-09)

- Origem: 5 revisões só de leitura (front, back/SQL/CI, unslop, web-design-guidelines, claude-code-setup).
- Nada aplicado ainda. `npm test` 38/38, build ok, detector impeccable sem achados.
- Veredito unslop: slop leve; identidade própria do produto.
- Achados vêm de leitura/grep; conferir no código e no navegador antes de corrigir.

## P1 — antes da próxima versão
- [ ] **Saída offline pode se perder** com token vencido + rede oscilando: erro 42501/"JWT expired" vira recusa. `src/api.js:142`, `src/offline.js:291`. Tratar como sem conexão. Reproduzir antes.
- [ ] **Build sem variáveis do Supabase vira demonstração** e publica Release `--latest`. `apk.yml:68,106`, `pages.yml:38`. Falhar o build se `SUPABASE_URL`/`ANON_KEY` vazias.
- [ ] **Foco vai ao body** após salvar/cancelar (card removido). `portaria.js:121`, `balanca.js:255`, `comum.js:66`. Focar `#busca` após `carregar()`.
- [ ] **Contorno de foco cortado** em `.abas`, `.sistemas` (celular), `.tabela-rolagem`. `style.css:297,475,206`. Padding 4px ou offset negativo.

## P2
**Dados e segurança**
- [ ] Cadastro offline não confere placa duplicada na cópia local. `offline.js:227`.
- [ ] Lacre chega ao cliente da portaria (política `saidas_ler`, Realtime, cache). `schema.sql:209`. Decisão de design: só se for exigência de segurança.
- [ ] Atualizador pode baixar/instalar duas vezes. `atualizador.js:164`.
- [ ] Sem CSP. `index.html:3` (aplicar só no build; `'unsafe-inline'` em style por causa de `atualizador.js:99`).
- [ ] Extensão WMS lança em dobro após o limite de 150 s. `extensao-wms/background.js:20`.
- [ ] Autoatualização da extensão confia em qualquer push em `main`. Proteger `main` com PR.

**Acessibilidade**
- [ ] `#faixa-rede` com `aria-live` + `hidden` não é anunciada. `main.js:245,333`.
- [ ] Região `#aviso` (`role=status`) criada só na 1ª chamada; mover para `index.html`. `util.js:61`.
- [ ] Erro de senhas diferentes não foca o campo nem usa `aria-describedby`. `senha.js:29`; idem `registrar.js:75`.
- [ ] Sem nome acessível: `nav.filtro` (`balanca.js:37,41`, `comum.js:24`), `#dlg-recusas` (`main.js:348`), `<aside class="lateral">` (`main.js:205`).
- [ ] `scroll-padding-top`/`scroll-margin` para sticky `.cabeca`, `.busca-portaria`, `.lateral`. `style.css:83`.
- [ ] `.btn:active` sem feedback e tap-highlight zerado. `style.css:127,89`.

**Interface e copy**
- [ ] "Sem acesso" em vermelho (classe `cancelado`). `usuarios.js:167`.
- [ ] "Carregando…" em texto; usar `esqueleto()`. `balanca.js:62`, `usuarios.js:56`, `portaria.js:20`, `importar.js:12`.
- [ ] "Conta" vs "Trocar senha". `main.js:283`, `main.js:221`, `senha.js:9`.
- [ ] Tamanhos fora da escala `--t1..--t7`: `style.css:168,266,157`.
- [ ] Motivo do cancelamento sem dica 3–200 + `minlength`. `balanca.js:71`.
- [ ] Espaçamento fora da grade 4px (9, 10, 14, 6, 7, 11, 34, 46px). `style.css:112,122,172,199,208,215,249,261,295,300,373,406`. Medir altura de campos/botões depois.

## P3 — se sobrar tempo
**Front / CSS**
- [ ] Durações fixas; usar `--rapido`/`--medio`. `style.css:124,173,255,329,388`.
- [ ] Cor fora de token: `#000` (`:316`), `rgb(29 27 23/…)` (`:182,183,226,396`).
- [ ] Números mágicos: `top:76px` (`:414`), `z-index:7` (`:373`).
- [ ] Preload só de 400/600; labels usam 500, placas 700. `index.html:8`.
- [ ] `theme-color` #e8e5dc vs fundo #f2f0ea. `index.html:6`.
- [ ] CSS duplicado: reduced-motion (`:388` e `:489`), `.patio th:first-child` (`:378-379`), seletor `:198`.
- [ ] Classes sem CSS: `chg-*`, `.campo`, `.tabela`.
- [ ] `.barra span` anima `width`: usar `transform: scaleX`. `style.css:329`, `atualizador.js:99`.
- [ ] Peso 700 fora da placa → 600: `.inicial` (`:262`), `.nao-enviado` (`:320`).
- [ ] Tracking negativo em h1–h3 → 0. `style.css:98`.
- [ ] `.alternar` min-height 32px; 44px em `pointer: coarse`. `style.css:384`.
- [ ] Ícones 22px/1.75 vs padrão 18px/1.5. `icones.js:13`.
- [ ] Hover em `.card` e `.menu-linha > summary`. `style.css:430,221`.
- [ ] `safe-area` em `.login`/`.login-marca`. `style.css:233,463`.

**Front / HTML e JS**
- [ ] `h3` sem `h2` (`importar.js:11`); telas sem `h1` (`main.js:144`, `senha.js:9`).
- [ ] "Pular para o conteúdo" é `<button>`; usar `<a href>`. `main.js:201`.
- [ ] `aviso` usa `role=status` também para erro. `util.js:62`.
- [ ] `aria-live` nos contadores. `balanca.js:38`, `portaria.js:19`.
- [ ] `spellcheck="false"`/`autocomplete="off"` em e-mail e buscas. `login.js:17`, `usuarios.js:33,51`, `balanca.js:47`, `bases.js:18`, `importar.js:17`.
- [ ] Botão "Entrando…" sem `aria-busy`. `login.js:28`, `senha.js:32`, `usuarios.js:115`, `portaria.js:118`, `registrar.js:159`.
- [ ] `aria-label` do `<summary>` ≠ texto visível "Mais". `usuarios.js:171`.
- [ ] Reflow forçado. `comum.js:107`.
- [ ] `toLocaleString` → `Intl.NumberFormat`. `patiamento.js:74,98`.
- [ ] Listas longas sem `content-visibility: auto`. `balanca.js:219`, `patiamento.js:94`.
- [ ] Copy: reticências em placeholders (`bases.js:18`, `patiamento.js:47`, `portaria.js:15`, `balanca.js:72`), "VAZIO." (`portaria.js:29`), "PLACA liberado" → "Saída de X registrada" (`portaria.js:124`), aspas retas (`usuarios.js:96`).
- [ ] Dica de atalho Ctrl+Enter só em `title`. `registrar.js:42`. "Não enviado" só em `title`. `balanca.js:228`.

**Back-end / SQL / CI**
- [ ] `tentarDeNovo` não removido após sucesso; remonta a tela. `main.js:105`.
- [ ] `saidaPeloBotao` fica `true` ao sair offline. `main.js:116`.
- [ ] Data da chegada validada só por regex no banco. `chegada.sql:249`.
- [ ] Lacre: `\s` do JS ≠ Postgres (NBSP). `util.js:20`, `schema.sql:75`.
- [ ] Extensão: `host_permissions` amplo e `localhost` no content script. `manifest.json:7,13`.
- [ ] Plugin Android aceita qualquer URL https. `AtualizadorPlugin.java:118`.
- [ ] `apk.yml`: `persist-credentials: false`, `--target "$GITHUB_SHA"`; filtro `!src/chegada/**` errado (`:19`, `:42`, `:108`).
- [ ] `offline.js:38,75`: erro de cota engolido; JSON corrompido apaga a fila.
- [ ] Timers de `Promise.race` nunca limpos. `offline.js:124`, `api.js:123`.
- [ ] `chegada_transito` sem índice por placa. `chegada.sql:393`.
- [ ] Advisory lock cobre só uma chave. `chegada.sql:266`.
- [ ] Sem `set search_path` em `normalizar_lacre`, `hora_do_aparelho`, `chegada_texto`, `chegada_placa`.
- [ ] "Sem acesso" apaga `perfis` e perde `pode_apagar_historico`. `usuarios/index.ts:143`.
- [ ] Código morto: import `normalizarLacre` (`api.js:9`), `ehSemConexao` duplica `ehErroDeRede` (`main.js:121`), suporte a schema antigo (`api.js:113,230`), script `android:apk`.
- [ ] Sem preconnect ao Supabase. `index.html:8`.

## Automação `.claude/` (claude-code-setup)
- [ ] Hook PreToolUse: bloquear edição de `assinatura/` e `.env*`.
- [ ] Hook PostToolUse: `npm test` ao editar `supabase/*.sql`.
- [ ] Subagente `ui-reviewer` com PRODUCT.md/DESIGN.md.

## Não coberto
- Sem verificação visual (foco cortado, espaçamento, hover do menu lateral).
- `taste-skill` não se aplica (é para site novo).
- Não lidos por inteiro: `telas/login.js`, `usuarios.js`, `api-demo.js`, `AtualizadorPlugin.java` (só grep).
