# HANDOFF (2026-12-29)

- Proxy JBS quebra o TLS do Supabase (SEC_E_UNTRUSTED_ROOT); hosts do Google passam.
- Decidido migrar para Firebase (Spark): tudo junto, com todos os dados do Supabase (logins com hash bcrypt via `firebase auth:import`).
- Branch `firebase`. Agora: usuário roda `teste-firebase/index.html` no PC da balança.
- Só depois de passar: plano da migração (Opus) e reescrita. `main` segue no Supabase.
