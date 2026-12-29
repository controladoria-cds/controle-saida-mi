# Migração Supabase -> Firebase (2026-12-29)

Plano do agente Opus, só com leitura do repositório. `(confirmar)` = de memória, provar antes de depender.

## Ideia central
- Security Rules fazem o papel do servidor; cadastro, saída e cancelamento via `runTransaction` + `getAfter()`.
- Única fila continua a de `offline.js` (nada de `setDoc` solto em Saída).
- UID Firebase = UUID Supabase; ID de saída antiga = id atual em texto; saída nova = `idCliente`.

## Coleções
- `perfis/{uid}` (papel `null` = sem acesso), `saidas/{id}` (sem lacre), `saidas_lacre/{id}`, `placas_pendentes/{placa}` (trava), `auditoria`.
- `chegadas/{id}` (sem CPF/lacre, itens embutidos; id numérico), `chegadas_privado/{id}`, `chegada_chaves` (duplicidade).
- `chegada_importacoes/{id}` + `partes/{n}` (grupos em JSON, < 500 mil caracteres) + `privado/{n}`.
- Lacre: portaria grava `conferido` em documento que não lê; a regra compara com o valor cadastrado.

## Mais fraco que hoje
- Auditoria gravada pelo app.
- Finalizar chegada continua automático e imediato (decidido): índice `chegada_aberta/{placa}` = `{id}` (sem CPF/lacre), lido pela portaria; a transação da saída marca a ficha, e a regra só deixa a portaria mudar status e hora. Provar na etapa 2.
- Apagar histórico em lotes, não atômico.
- Parte das validações da Chegada fica só no app.
- Cadastro aberto no Auth (login sem perfil não lê nada).
- Sessão do APK em IndexedDB, não em Preferences.

## Interface e erros
- `permission-denied` serve para lacre errado, placa repetida e login vencido: reler no servidor; só é recusa com causa identificada, senão fica na fila.
- `offline.js` sem paginação por offset; "Trocar senha" pede a atual; "Nova senha" alheia vira e-mail de redefinição; "Excluir" vira "Sem acesso".
- Criar usuário por 2ª instância do app.

## Cota (50 mil leituras/dia)
- Polling atual estoura (~84 mil por aparelho): usar `onSnapshot` em memória + cache persistente.

## Etapas
1. Provar Auth: importar 1 login bcrypt e entrar com a senha atual; e-mail de redefinição chega.
2. `firestore.rules`, índices, testes no emulador só no GitHub Actions (Java).
3. Login e Saída (`config.js`, `api.js`, `offline.js`, `util.js`, `senha.js`).
4. Usuários.
5. Chegada (reaproveitar filtros em memória da demo; manter `chegada_aberta` ao registrar, editar e excluir).
6. CSP, `pages.yml`, `apk.yml`, `.env*`, hooks.
7. `scripts/migrar.mjs` rodando no Actions (repo público: log só com contagens, sem artefato). Ordem: logins, perfis, lacres, saídas, travas, auditoria, chegadas, relatórios. Verificar contagens.
8. Backup (export via Admin SDK, cifrado) com restauração testada.
9. Virada: ensaio; filas vazias + backup; congelar escritas no Supabase; migrar; merge; atualizar todos os aparelhos; entrar sem tocar em Sair.
10. Após 30 dias, remover `supabase/`, `teste-firebase/`, `migrar.yml`.

## Rollback
- Antes da 1ª gravação nova: devolver permissões e reverter merge. Depois: CSV e relançar à mão.

## Manual no console
- Conferir região São Paulo; Auth e-mail/senha; conta de serviço como segredo no GitHub (nunca no chat); variáveis `firebaseConfig`; publicar regras/índices; SQL de congelamento.

## Em aberto
- E-mails dos logins são caixas reais?
- Dia/hora da virada e quem atualiza os celulares.
