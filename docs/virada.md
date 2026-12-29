# Virada Supabase -> Firebase

Comandos no **Bash**, na pasta do projeto. `R=controladoria-cds/controle-saida-mi`.

## 1. Preparar (dias antes)
- [ ] Console Firebase: Authentication com e-mail/senha (cadastro fica aberto); Firestore em São Paulo.
- [ ] Publicar regras e índices: `npx firebase-tools login` e `npx firebase-tools deploy --only firestore --project ID`.
- [ ] Conta de serviço: Configurações do projeto > Contas de serviço > Gerar nova chave privada. Salvar **fora da pasta do projeto** (o repositório é público), `gh secret set FIREBASE_SERVICE_ACCOUNT -R $R < ~/Downloads/chave.json` e apagar o arquivo. Nunca colar em chat.
- [ ] Google Cloud > IAM: dar à conta `firebase-adminsdk-...` o papel "Firebase Authentication Admin" (sem ele o backup falha).
- [ ] Guardar fora do GitHub: Authentication > Users > ⋮ > Password hash parameters (usados na restauração).
- [ ] Variáveis (firebaseConfig do app Web): `gh variable set FIREBASE_API_KEY -R $R`, e o mesmo para `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`.
- [ ] O botão "Run workflow" só existe para arquivo que está na `main`: levar **só** `.github/workflows/migrar.yml` para a `main` (PR separado).

## 2. Ensaio
- [ ] `gh workflow run migrar.yml -R $R --ref firebase -f modo=ensaio` (só lê e conta).
- [ ] Opcional: `-f modo=gravar` e testar o app (`npm run dev` na branch). **Não** registrar nada de teste; se registrar, apague no console **todas** as coleções do Firestore (inclusive `auditoria`, `contadores` e `migracao`) antes da virada.

## 3. Virada
- [ ] Avisar balança e portaria: **parar de operar** até o fim da virada.
- [ ] Todos os celulares com internet e sem fila pendente nem "não aceitos".
- [ ] Actions > "Backup do banco" > Run workflow (Supabase) e esperar terminar.
- [ ] Congelar o Supabase (SQL Editor). Ninguém grava; a leitura continua:

```sql
create or replace function public.congelado() returns trigger language plpgsql as $$
begin raise exception 'Sistema em manutenção. Atualize o app.' using errcode = '55000'; end $$;
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create or replace trigger congelado before insert or update or delete on public.%I for each statement execute function public.congelado()', t);
  end loop;
end $$;
```

- [ ] Recarregar (F5) os PCs abertos e não registrar nada até o app novo.
- [ ] `gh workflow run migrar.yml -R $R --ref firebase -f modo=gravar`. Precisa terminar em "Migração concluída".
- [ ] Merge de `firebase` na `main` (publica o site e gera o APK).
- [ ] Atualizar todos os aparelhos **sem tocar em Sair** antes; entrar com a senha de sempre.
- [ ] Testar: cadastro na balança, saída na portaria, uma chegada.
- [ ] Actions > "Backup do banco" > Run workflow com "completo" marcado.

## Rollback
- **Antes da primeira gravação no app novo:** descongelar e reverter o merge (o APK só anda para a frente: a reversão gera uma versão nova).

```sql
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('drop trigger if exists congelado on public.%I', t);
  end loop;
end $$;
```

- **Depois:** o que foi gravado no Firebase não volta sozinho: parar de operar, exportar em CSV pelo app, descongelar (SQL acima), reverter o merge e relançar à mão.

## Depois de 30 dias
- Remover `supabase/`, `teste-firebase/`, `migrar.yml`, o job `backup` (Supabase) e os segredos/variáveis do Supabase.
