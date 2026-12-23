# HANDOFF (2026-12-23)
- Branch `melhorias-auditoria`: auditoria inteira corrigida, NÃO está na main.
- Antes do merge: rodar `schema.sql` e `chegada.sql` no Supabase, republicar Edge Function `usuarios`.
- Segredos GitHub `SUPABASE_DB_URL` (session pooler 5432) e `BACKUP_SENHA` (repo público).
- Depois: rodar backup à mão, testar restauração, extensão no WMS real e APK no aparelho.
- Antigo: login Comercial/Logística no site real; extensão na loja do Edge em revisão. Push: `git -c http.sslBackend=schannel push`.
