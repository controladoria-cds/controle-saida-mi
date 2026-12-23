# HANDOFF (2026-12-23)
- Auditoria inteira na `main` (site e APK v1.0.46). SQL já rodado no Supabase.
- Pendente (usuário): republicar Edge Function `usuarios`; segredos `SUPABASE_DB_URL` (session pooler 5432) e `BACKUP_SENHA`.
- Depois dos segredos: `gh workflow run backup.yml`, testar restauração.
- Testar extensão no WMS real e APK no aparelho.
- Antigo: login Comercial/Logística no site real; extensão na loja do Edge em revisão. Push: `git -c http.sslBackend=schannel push org main`.
