# tests/

| Arquivo | Conteúdo |
|---|---|
| `sql.test.mjs` | Roda o `supabase/schema.sql` duas vezes num Postgres em memória (PGlite), simula os papéis do Supabase (`anon`, `authenticated`, `auth.uid()`) e confere: cadastro com campos do servidor, placa pendente sem duplicar, reenvio offline pelo `id_cliente`, `registrar_saida` (papel, lacre, reenvio), `cancelar_saida` (motivo obrigatório), hora do aparelho, `apagar_historico` só com permissão e anônimo bloqueado. Rodar: `npm test` |
| `chegada.test.mjs` | Regras do banco da Chegada |
| `offline.test.mjs` | Fila offline: recusa x erro temporário, reenvio, troca de login, CSV |
| `usuarios.test.mjs` | Edge Function `usuarios` |
| `extensao.test.mjs`, `relatorio.test.mjs` | Extensão WMS e leitura dos relatórios |
| `regras/` | `firestore.rules` no emulador (precisa de Java; roda no GitHub): `npm run test:regras`. `apoio.mjs` mostra as gravações |
| `cliente/` | Cliente real (`src/`) nos emuladores Auth + Firestore: `npm run test:cliente` |
- `migrar.test.mjs`: conversões da migração e do backup (sem rede).
