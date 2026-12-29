# HANDOFF (2026-12-29)

- Proxy JBS quebra o TLS do Supabase (SEC_E_UNTRUSTED_ROOT); hosts do Google passam.
- Decidido migrar para Firebase (Spark): tudo junto, com todos os dados do Supabase (logins com hash bcrypt via `firebase auth:import`).
- Branch `firebase`. Teste passou na balança em 2026-12-29 (login, gravação, leitura, tempo real).
- Contagem OK (~3,6 mil registros). Plano em `docs/plano-firebase.md`; próximo: etapa 1 (login importado) após responder os em aberto.
