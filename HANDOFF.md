# HANDOFF (2026-12-29)

- Proxy JBS quebra o TLS do Supabase (SEC_E_UNTRUSTED_ROOT); hosts do Google passam.
- Decidido migrar para Firebase (Spark): tudo junto, com todos os dados do Supabase (logins com hash bcrypt via `firebase auth:import`).
- Branch `firebase`. Teste passou na balança em 2026-12-29 (login, gravação, leitura, tempo real).
- Etapa 1 OK (login importado entra com a senha atual, projeto controle-saida-2ac70). Contagem ~3,6 mil.
- Próximo: etapa 2 de `docs/plano-firebase.md` (firestore.rules + testes no Actions). Falta testar e-mail de redefinição.
- Terminal do usuário precisa de HTTPS_PROXY para npm/firebase.
