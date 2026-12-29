# HANDOFF (2026-12-29)

- Proxy JBS quebra o TLS do Supabase (SEC_E_UNTRUSTED_ROOT); hosts do Google passam.
- Decidido migrar para Firebase (Spark): tudo junto, com todos os dados do Supabase (logins com hash bcrypt via `firebase auth:import`).
- Branch `firebase`. Teste passou na balança em 2026-12-29 (login, gravação, leitura, tempo real).
- Falta: contagem de linhas do Supabase (limite Spark: 20 mil gravações/dia) antes do plano.
- Depois: plano da migração (Opus) e reescrita. `main` segue no Supabase.
