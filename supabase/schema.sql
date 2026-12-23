-- Controle de Saída - MI: esquema do banco (Supabase / PostgreSQL).
-- Rodar inteiro no SQL Editor do projeto Supabase. Pode rodar de novo sem perder dados.
--
-- Papéis (tabela perfis):
--   balança -> cadastra placa + lacre e cancela pendentes (PC)
--   portaria   -> vê pendentes e registra a saída conferindo o lacre (APK)
--   admin      -> as duas coisas
--   comercial, logística -> só consultam o Patiamento (chegada.sql); não veem saídas
-- Usuário logado sem linha em "perfis" não vê nada.
--
-- Nenhum usuário altera "saidas" diretamente: só insere (balança) e usa as funções
-- registrar_saida / cancelar_saida, que conferem papel, status e lacre.

-- ------------------------------------------------------------------ tabelas
create table if not exists public.perfis (
  id         uuid primary key references auth.users (id) on delete cascade,
  nome       text not null,
  papel      text not null, -- a função da pessoa; valores na regra perfis_papel_check abaixo
  criado_em  timestamptz not null default now()
);

-- Migração (24/11/2026): o papel "escritorio" passou a se chamar "balança".
-- Refaz a regra de papéis e converte quem já tinha o nome antigo.
alter table public.perfis drop constraint if exists perfis_papel_check;
update public.perfis set papel = 'balança' where papel = 'escritorio';
alter table public.perfis add constraint perfis_papel_check
  check (papel in ('balança', 'portaria', 'admin', 'comercial', 'logística'));

-- Quem pode apagar o histórico pelo app (botão "Apagar histórico" na tela da Balança).
-- Só se liga por SQL, login a login: nem a aba Usuários nem o papel admin dão isso.
alter table public.perfis add column if not exists pode_apagar_historico boolean not null default false;

create table if not exists public.saidas (
  id                  bigint generated always as identity primary key,
  placa               text not null check (placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  lacre               text check (length(btrim(lacre)) between 1 and 40), -- sempre null depois do cadastro: o valor fica em saidas_lacre
  observacao          text check (observacao is null or length(observacao) <= 200),
  status              text not null default 'pendente'
                        check (status in ('pendente', 'liberado', 'cancelado')),
  criado_em           timestamptz not null default now(),
  criado_por          uuid references auth.users (id),
  criado_por_nome     text,
  saida_em            timestamptz,
  saida_por           uuid references auth.users (id),
  saida_por_nome      text,
  cancelado_em        timestamptz,
  cancelado_por       uuid references auth.users (id),
  cancelado_por_nome  text,
  motivo_cancelamento text
);

-- Modo offline (24/11/2026): o app gera um id no aparelho para cada cadastro (reenviar
-- depois de uma falha de rede não duplica) e manda a hora real em que tudo aconteceu.
alter table public.saidas add column if not exists id_cliente uuid;
create unique index if not exists saidas_id_cliente on public.saidas (id_cliente) where id_cliente is not null;

-- Lacre escondido da portaria (09/12/2026). O app continua mandando "lacre" no insert; o gatilho
-- guarda o valor em saidas_lacre (só balança/admin leem, fora do Realtime) e deixa em saidas só
-- sal + hash (para conferir sem mostrar) e a flag lacre_vazio (cadastro "VAZIO": a portaria só confirma).
alter table public.saidas alter column lacre drop not null;
alter table public.saidas add column if not exists lacre_sal text;
alter table public.saidas add column if not exists lacre_hash text;
alter table public.saidas add column if not exists lacre_vazio boolean not null default false;

-- Deferrable: o gatilho BEFORE INSERT grava aqui antes de a linha de saidas existir.
-- Por isso nunca usar upsert/on conflict em saidas (a FK adiada não é conferida a tempo).
create table if not exists public.saidas_lacre (
  id_saida bigint primary key references public.saidas (id) on delete cascade deferrable initially deferred,
  lacre    text not null
);

-- Mesma placa não pode ter duas saídas pendentes ao mesmo tempo.
create unique index if not exists saidas_placa_pendente on public.saidas (placa) where status = 'pendente';
create index if not exists saidas_criado_em on public.saidas (criado_em desc);
create index if not exists saidas_saida_em on public.saidas (saida_em desc) where saida_em is not null;
create index if not exists saidas_cancelado_em on public.saidas (cancelado_em desc) where cancelado_em is not null;

-- Auditoria: exclusões, edições de chegada e falhas do gatilho da saída. Só as funções do banco gravam; só admin lê.
-- quem sem FK: o registro sobrevive à exclusão do login e não a impede.
create table if not exists public.auditoria (
  id        bigint generated always as identity primary key,
  quando    timestamptz not null default now(),
  quem      uuid,
  quem_nome text,
  acao      text not null,
  quantos   integer not null default 0,
  detalhe   jsonb not null default '{}'
);

-- ------------------------------------------------------------------ funções
create or replace function public.meu_papel()
returns text language sql stable security definer set search_path = public as $$
  select papel from public.perfis where id = auth.uid()
$$;

create or replace function public.meu_nome()
returns text language sql stable security definer set search_path = public as $$
  select nome from public.perfis where id = auth.uid()
$$;

create or replace function public.auditar(p_acao text, p_quantos integer, p_detalhe jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.auditoria (quem, quem_nome, acao, quantos, detalhe)
    values (auth.uid(), public.meu_nome(), p_acao, p_quantos, p_detalhe)
$$;

-- Lacre para comparar: maiúsculas, sem espaços, sem zeros à esquerda (mesma regra do app, util.js).
create or replace function public.normalizar_lacre(t text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(upper(regexp_replace(coalesce(t, ''), '\s+', '', 'g')), '^0+(?=.)', '')
$$;

-- sha256(sal + lacre normalizado) em hexa. O app calcula igual (util.js, hashLacre) para
-- conferir sem rede. Só as funções do banco chamam (sem grant para authenticated).
create or replace function public.hash_lacre(p_sal text, p_lacre text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p_sal, '') || public.normalizar_lacre(p_lacre), 'UTF8')), 'hex')
$$;

-- Hora que veio do aparelho (operação feita sem rede), limitada ao intervalo aceitável:
-- de 7 dias atrás até agora (até 5 min no futuro vira "agora": relógio adiantado).
-- Fora disso, ou sem hora, vale a hora do servidor. p_minimo: não antes desta hora.
create or replace function public.hora_do_aparelho(p_quando timestamptz, p_minimo timestamptz default null)
returns timestamptz language sql stable set search_path = '' as $$
  select greatest(
    case
      when p_quando is null
        or p_quando > now() + interval '5 minutes'
        or p_quando < now() - interval '7 days' then now()
      else least(p_quando, now())
    end,
    coalesce(p_minimo, '-infinity'::timestamptz))
$$;

-- No cadastro, quem grava é o servidor: autor, status e campos de saída não vêm do app.
-- criado_em vem do app só no envio de um cadastro feito sem rede (limitado acima).
create or replace function public.saidas_antes_de_inserir()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lacre text := btrim(coalesce(new.lacre, ''));
begin
  new.placa := upper(regexp_replace(new.placa, '[^A-Za-z0-9]', '', 'g'));
  if length(v_lacre) not between 1 and 40 then
    raise exception 'Informe o lacre (1 a 40 caracteres).';
  end if;
  new.lacre_sal := gen_random_uuid()::text;
  -- Só um prefixo (3 hex) do hash fica exposto: dá para conferir sem rede, mas não revela o lacre.
  new.lacre_hash := left(public.hash_lacre(new.lacre_sal, v_lacre), 3);
  new.lacre_vazio := public.normalizar_lacre(v_lacre) = 'VAZIO';
  insert into public.saidas_lacre (id_saida, lacre) values (new.id, v_lacre);
  -- 'VAZIO' não é segredo; APKs antigos ainda esperam lacre não nulo para mostrar o cartão.
  new.lacre := case when new.lacre_vazio then 'VAZIO' end;
  new.observacao := nullif(btrim(coalesce(new.observacao, '')), '');
  new.status := 'pendente';
  new.criado_em := public.hora_do_aparelho(new.criado_em);
  new.criado_por := auth.uid();
  new.criado_por_nome := public.meu_nome();
  new.saida_em := null; new.saida_por := null; new.saida_por_nome := null;
  new.cancelado_em := null; new.cancelado_por := null; new.cancelado_por_nome := null;
  new.motivo_cancelamento := null;
  return new;
end $$;

drop trigger if exists saidas_antes_de_inserir on public.saidas;
create trigger saidas_antes_de_inserir before insert on public.saidas
  for each row execute function public.saidas_antes_de_inserir();

-- Portaria registra a saída. Falha se o lacre digitado não for o cadastrado (confere pelo valor em saidas_lacre).
-- Sem limite de tentativas: lacre curto/numérico é adivinhável; ver CLAUDE.md.
-- p_quando: hora real da saída feita sem rede (opcional). Reenviar a mesma saída (mesmo
-- login) devolve o registro em vez de dar erro.
-- A versão antiga (2 parâmetros) sai: com as duas, a chamada sem p_quando ficaria ambígua.
drop function if exists public.registrar_saida(bigint, text);
create or replace function public.registrar_saida(p_id bigint, p_lacre text, p_quando timestamptz default null)
returns public.saidas language plpgsql security definer set search_path = public as $$
declare
  r public.saidas;
begin
  if public.meu_papel() not in ('portaria', 'admin') or public.meu_papel() is null then
    raise exception 'Seu usuário não tem permissão para registrar saída.';
  end if;
  select * into r from public.saidas where id = p_id for update;
  if not found then
    raise exception 'Registro não encontrado.';
  end if;
  if r.status = 'liberado' and r.saida_por = auth.uid() then
    return r;
  end if;
  if r.status <> 'pendente' then
    raise exception 'Este veículo não está mais aguardando saída.';
  end if;
  if public.normalizar_lacre((select l.lacre from public.saidas_lacre l where l.id_saida = p_id))
     is distinct from public.normalizar_lacre(p_lacre)
     or not exists (select 1 from public.saidas_lacre l where l.id_saida = p_id) then
    raise exception 'Lacre não confere. Confira o lacre ou chame a balança.';
  end if;
  update public.saidas
     set status = 'liberado', saida_em = public.hora_do_aparelho(p_quando, r.criado_em),
         saida_por = auth.uid(), saida_por_nome = public.meu_nome()
   where id = p_id
  returning * into r;
  return r;
end $$;

-- Balança cancela uma saída que ainda não aconteceu. p_quando e reenvio: como acima.
drop function if exists public.cancelar_saida(bigint, text);
create or replace function public.cancelar_saida(p_id bigint, p_motivo text default null, p_quando timestamptz default null)
returns public.saidas language plpgsql security definer set search_path = public as $$
declare
  r public.saidas;
begin
  if public.meu_papel() not in ('balança', 'admin') or public.meu_papel() is null then
    raise exception 'Seu usuário não tem permissão para cancelar.';
  end if;
  select * into r from public.saidas where id = p_id for update;
  if not found then
    raise exception 'Registro não encontrado.';
  end if;
  if r.status = 'cancelado' and r.cancelado_por = auth.uid() then
    return r;
  end if;
  if r.status <> 'pendente' then
    raise exception 'Só dá para cancelar o que ainda aguarda saída.';
  end if;
  -- Motivo obrigatório (24/11/2026), mesma regra do app (util.js, validarMotivo).
  if length(btrim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do cancelamento (pelo menos 3 caracteres).';
  end if;
  if length(btrim(p_motivo)) > 200 then
    raise exception 'Motivo muito longo (máximo 200 caracteres).';
  end if;
  update public.saidas
     set status = 'cancelado', cancelado_em = public.hora_do_aparelho(p_quando, r.criado_em),
         cancelado_por = auth.uid(),
         cancelado_por_nome = public.meu_nome(), motivo_cancelamento = nullif(btrim(coalesce(p_motivo, '')), '')
   where id = p_id
  returning * into r;
  return r;
end $$;

-- Apaga o histórico (liberados e cancelados; com p_incluir_pendentes, também os que
-- aguardam saída). Só para login com perfis.pode_apagar_historico = true. Não tem volta.
-- delete (e não truncate) para as telas abertas receberem a mudança em tempo real.
create or replace function public.apagar_historico(p_incluir_pendentes boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer; v_de timestamptz; v_ate timestamptz;
begin
  if not coalesce((select pode_apagar_historico from public.perfis where id = auth.uid()), false) then
    raise exception 'Seu usuário não tem permissão para apagar o histórico.';
  end if;
  with d as (delete from public.saidas where coalesce(p_incluir_pendentes, false) or status <> 'pendente' returning criado_em)
    select count(*), min(criado_em), max(criado_em) into n, v_de, v_ate from d;
  perform public.auditar('apagar_historico', n, jsonb_build_object(
    'incluiu_pendentes', coalesce(p_incluir_pendentes, false), 'cadastro_de', v_de, 'cadastro_ate', v_ate));
  return n;
end $$;

-- ------------------------------------------------------------------ permissões (RLS)
alter table public.perfis enable row level security;
alter table public.saidas enable row level security;

drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select to authenticated
  using (id = auth.uid() or public.meu_papel() = 'admin');

drop policy if exists saidas_ler on public.saidas;
create policy saidas_ler on public.saidas for select to authenticated
  using (((select public.meu_papel()) in ('balança', 'portaria', 'admin'))); -- comercial/logística só veem o Patiamento

-- Lacre em claro: só balança e admin.
alter table public.saidas_lacre enable row level security;
drop policy if exists saidas_lacre_ler on public.saidas_lacre;
create policy saidas_lacre_ler on public.saidas_lacre for select to authenticated
  using (((select public.meu_papel()) in ('balança', 'admin')));

alter table public.auditoria enable row level security;
drop policy if exists auditoria_ler on public.auditoria;
create policy auditoria_ler on public.auditoria for select to authenticated
  using ((select public.meu_papel()) = 'admin');

drop policy if exists saidas_cadastrar on public.saidas;
create policy saidas_cadastrar on public.saidas for insert to authenticated
  with check (public.meu_papel() in ('balança', 'admin'));

-- Acesso pela API dado explicitamente: funciona com ou sem a opção "Grant API access
-- to new tables automatically" do projeto (o recomendado é deixá-la desligada).
-- Sem políticas de update/delete: alterações só pelas funções acima.
grant usage on schema public to authenticated;
revoke all on public.saidas from anon;
revoke all on public.perfis from anon;
revoke all on public.saidas_lacre from anon;
revoke all on public.saidas_lacre from authenticated;
grant select on public.saidas_lacre to authenticated;
grant select on public.saidas_lacre to service_role;
revoke all on public.auditoria from anon, authenticated;
grant select on public.auditoria to authenticated;
revoke update, delete, truncate on public.saidas from authenticated;
revoke insert, update, delete, truncate on public.perfis from authenticated;
grant select, insert on public.saidas to authenticated;
grant select on public.perfis to authenticated;
-- service_role = chave secreta, usada só pela Edge Function "usuarios" (aba Usuários).
-- Ignora RLS, mas sem estes grants nem consegue ler perfis (projetos sem grant automático).
grant usage on schema public to service_role;
grant select, insert, update, delete on public.perfis to service_role;
grant select on public.saidas to service_role;

revoke execute on function public.registrar_saida(bigint, text, timestamptz) from public, anon;
revoke execute on function public.cancelar_saida(bigint, text, timestamptz) from public, anon;
revoke execute on function public.hora_do_aparelho(timestamptz, timestamptz) from public, anon;
revoke execute on function public.apagar_historico(boolean) from public, anon;
revoke execute on function public.meu_papel() from public, anon;
revoke execute on function public.meu_nome() from public, anon;
revoke execute on function public.hash_lacre(text, text) from public, anon, authenticated;
revoke execute on function public.saidas_antes_de_inserir() from public, anon;
revoke execute on function public.auditar(text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_saida(bigint, text, timestamptz) to authenticated;
grant execute on function public.cancelar_saida(bigint, text, timestamptz) to authenticated;
grant execute on function public.hora_do_aparelho(timestamptz, timestamptz) to authenticated;
grant execute on function public.apagar_historico(boolean) to authenticated;
grant execute on function public.meu_papel() to authenticated;
grant execute on function public.meu_nome() to authenticated;
grant execute on function public.normalizar_lacre(text) to authenticated;

-- ------------------------------------------------------------------ migração do lacre
-- Linhas antigas (lacre em claro em saidas): copia para saidas_lacre, calcula sal/hash e anula.
-- Idempotente: depois da primeira vez não há mais lacre em claro para tratar.
insert into public.saidas_lacre (id_saida, lacre)
  select id, btrim(lacre) from public.saidas where lacre is not null and btrim(lacre) <> ''
  on conflict (id_saida) do nothing;
update public.saidas set lacre_sal = gen_random_uuid()::text where lacre is not null and lacre_sal is null;
update public.saidas
   set lacre_hash = left(public.hash_lacre(lacre_sal, lacre), 3),
       lacre_vazio = public.normalizar_lacre(lacre) = 'VAZIO'
 where lacre is not null and lacre_hash is null;
update public.saidas
   set lacre = case when lacre_vazio then 'VAZIO' end
 where lacre is not null and lacre is distinct from case when lacre_vazio then 'VAZIO' end;
update public.saidas set lacre_hash = left(lacre_hash, 3) where length(lacre_hash) > 3;

-- ------------------------------------------------------------------ tempo real
-- A tela da balança e a da portaria atualizam sozinhas quando algo muda.
do $$
begin
  alter publication supabase_realtime add table public.saidas;
exception when duplicate_object then null;
end $$;
