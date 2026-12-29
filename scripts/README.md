# scripts

- `importar-um-login.mjs`: etapa 1 da migração. `node scripts/importar-um-login.mjs` (`--teste` confere sem rede).
- `migrar.mjs`: Supabase -> Firestore/Auth (roda em `migrar.yml`; sem `--gravar` é ensaio).
- `backup-firestore.mjs` / `restaurar-firestore.mjs`: export e restauração (passos no topo de `backup.yml`).
