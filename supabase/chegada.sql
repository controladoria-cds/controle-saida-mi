-- Chegada de Veículo (Supabase / PostgreSQL). Rodar no SQL Editor DEPOIS de schema.sql.
-- Pode rodar de novo sem perder dados.
--
-- Quem acessa: balança e admin. Portaria não vê nada daqui: sem política de leitura nas
-- tabelas e toda função confere o papel (chegada_autorizado). A regra vale no banco, não só no app.
-- Ninguém grava nas tabelas direto: só as funções chegada_*.

-- ------------------------------------------------------------------ tabelas
create table if not exists public.chegadas (
  id                bigint generated always as identity primary key,
  fluxo             text not null check (fluxo in ('carregamento', 'recebimento')),
  chave             text not null,
  ficha             jsonb not null check (jsonb_typeof(ficha) = 'object' and octet_length(ficha::text) < 20000),
  registrado_em     timestamptz not null default now(),
  registrado_por    uuid references auth.users (id),
  registrado_por_nome text,
  unique (fluxo, chave)
);
create index if not exists chegadas_por_chave on public.chegadas (chave);

-- Cada importação é um relatório XLSX (Programação = carregamento, Trânsito = recebimento).
-- Vale a última concluída de cada fluxo; as anteriores ficam só como histórico.
create table if not exists public.chegada_importacoes (
  id          bigint generated always as identity primary key,
  fluxo       text not null check (fluxo in ('carregamento', 'recebimento')),
  arquivo     text not null check (length(arquivo) between 1 and 200),
  linhas      integer not null default 0,
  ignoradas   integer not null default 0,
  concluida   boolean not null default false,
  criado_em   timestamptz not null default now(),
  criado_por  uuid references auth.users (id)
);
create index if not exists chegada_importacoes_fluxo on public.chegada_importacoes (fluxo, id);
-- 'ravex' = Base Ravex (Datagrid): só consulta de SPE, placas, motorista, telefone, transportadora e cidade destino.
alter table public.chegada_importacoes drop constraint if exists chegada_importacoes_fluxo_check;
alter table public.chegada_importacoes add constraint chegada_importacoes_fluxo_check check (fluxo in ('carregamento', 'recebimento', 'ravex'));

-- Um grupo = as linhas do relatório que pertencem a uma viagem (ou placa); chaves = 'V:SPE' e 'P:PLACA'.
create table if not exists public.chegada_grupos (
  id           bigint generated always as identity primary key,
  importacao_id bigint not null references public.chegada_importacoes (id) on delete cascade,
  chaves       text[] not null,
  registros    jsonb not null check (jsonb_typeof(registros) = 'array')
);
create index if not exists chegada_grupos_chaves on public.chegada_grupos using gin (chaves);
create index if not exists chegada_grupos_importacao on public.chegada_grupos (importacao_id);

create table if not exists public.chegada_itens (
  chegada_id bigint not null references public.chegadas (id) on delete cascade,
  ordem      integer not null,
  origem     bigint references public.chegada_grupos (id) on delete set null,
  dados      jsonb not null,
  primary key (chegada_id, ordem)
);
-- Sem ele, apagar grupos de uma importação antiga varre os itens a cada grupo (on delete set null).
create index if not exists chegada_itens_origem on public.chegada_itens (origem);

-- ------------------------------------------------------------------ apoio
create or replace function public.chegada_autorizado()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.meu_papel(), '') not in ('balança', 'admin') then
    raise exception 'Sem permissão para a Chegada de Veículo.';
  end if;
end $$;

-- Só leitura do Patiamento (chegada_patio e chegada_transito): também Comercial e Logística.
create or replace function public.chegada_ver_patio()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.meu_papel(), '') not in ('balança', 'admin', 'comercial', 'logística') then
    raise exception 'Sem permissão para o Patiamento.';
  end if;
end $$;

create or replace function public.chegada_texto(t text)
returns text language sql immutable set search_path = '' as $$ select upper(regexp_replace(coalesce(t, ''), '^\s+|\s+$', '', 'g')) $$;

create or replace function public.chegada_placa(t text)
returns text language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g'))
$$;
-- chegada_transito casa grupos só de placa por placa registrada (carreta ou cavalo).
create index if not exists chegadas_placa_carreta on public.chegadas (fluxo, public.chegada_placa(ficha->>'carreta'));
create index if not exists chegadas_placa_cavalo on public.chegadas (fluxo, public.chegada_placa(ficha->>'cavalo'));

-- ------------------------------------------------------------------ importar relatório
-- Em 3 passos para o navegador mandar lotes pequenos: iniciar, lotes, concluir.
-- Só no concluir a importação passa a valer; um envio interrompido não troca o relatório ativo.
create or replace function public.chegada_importar_iniciar(p_fluxo text, p_arquivo text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public.chegada_autorizado();
  if p_fluxo not in ('carregamento', 'recebimento', 'ravex') then raise exception 'Fluxo inválido.'; end if;
  insert into public.chegada_importacoes (fluxo, arquivo, criado_por)
    values (p_fluxo, left(btrim(coalesce(p_arquivo, '')), 200), auth.uid())
    returning id into v_id;
  return v_id;
end $$;

-- p_grupos: [{"keys": ["V:123", "P:ABC1D23"], "rows": [{...}, ...]}, ...]
create or replace function public.chegada_importar_lote(p_id bigint, p_grupos jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare g jsonb; n integer := 0;
begin
  perform public.chegada_autorizado();
  if not exists (select 1 from public.chegada_importacoes where id = p_id and not concluida and criado_por = auth.uid()) then
    raise exception 'Importação não encontrada ou já concluída.';
  end if;
  if jsonb_typeof(p_grupos) is distinct from 'array' or jsonb_array_length(p_grupos) > 2000 then
    raise exception 'Lote inválido.';
  end if;
  for g in select * from jsonb_array_elements(p_grupos) loop
    if jsonb_typeof(g->'keys') is distinct from 'array' or jsonb_typeof(g->'rows') is distinct from 'array'
       or jsonb_array_length(g->'keys') = 0 or jsonb_array_length(g->'rows') > 5000 then
      raise exception 'Lote inválido.';
    end if;
    insert into public.chegada_grupos (importacao_id, chaves, registros)
      values (p_id, array(select jsonb_array_elements_text(g->'keys')), g->'rows');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.chegada_importar_concluir(p_id bigint, p_linhas integer, p_ignoradas integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  if not exists (select 1 from public.chegada_grupos where importacao_id = p_id) then
    raise exception 'O relatório não tem linhas utilizáveis.';
  end if;
  -- Valem as importações na ordem em que foram iniciadas: uma mais antiga que termina depois não vira a ativa.
  if exists (select 1 from public.chegada_importacoes a, public.chegada_importacoes b
              where a.id = p_id and b.fluxo = a.fluxo and b.concluida and b.id > a.id) then
    raise exception 'Já existe uma importação mais nova deste relatório. Importe o arquivo de novo.';
  end if;
  update public.chegada_importacoes
     set concluida = true, linhas = greatest(coalesce(p_linhas, 0), 0), ignoradas = greatest(coalesce(p_ignoradas, 0), 0)
   where id = p_id and not concluida and criado_por = auth.uid();
  if not found then raise exception 'Importação não encontrada ou já concluída.'; end if;
  -- Importações antigas sem uso saem: guarda só a ativa e a anterior de cada fluxo.
  delete from public.chegada_importacoes i
   where i.concluida and i.fluxo = (select fluxo from public.chegada_importacoes where id = p_id)
     and i.id not in (select id from public.chegada_importacoes
                       where concluida and fluxo = i.fluxo order by id desc limit 2);
  delete from public.chegada_importacoes where not concluida and criado_em < now() - interval '1 day';
end $$;

-- Relatório ativo de cada fluxo.
create or replace function public.chegada_importacoes_ativas()
returns table (id bigint, fluxo text, arquivo text, linhas integer, ignoradas integer, criado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  return query
    select i.id, i.fluxo, i.arquivo, i.linhas, i.ignoradas, i.criado_em
      from public.chegada_importacoes i
     where i.concluida and i.id = (select max(x.id) from public.chegada_importacoes x where x.concluida and x.fluxo = i.fluxo)
     order by i.fluxo;
end $$;

-- ------------------------------------------------------------------ buscar no relatório ativo
-- p_viagem: SPE digitada; p_placas: placas digitadas (qualquer formato). Devolve os grupos que casam.
create or replace function public.chegada_buscar(p_viagem text, p_placas text[] default '{}')
returns table (id bigint, fluxo text, registros jsonb)
language plpgsql stable security definer set search_path = public as $$
declare v_chaves text[];
begin
  perform public.chegada_autorizado();
  v_chaves := array(
    select 'V:' || public.chegada_texto(p_viagem) where public.chegada_texto(p_viagem) <> ''
    union all
    select 'P:' || public.chegada_placa(p) from unnest(coalesce(p_placas, '{}')) p where public.chegada_placa(p) <> '');
  if coalesce(array_length(v_chaves, 1), 0) = 0 then return; end if;
  return query
    select g.id, i.fluxo, g.registros
      from public.chegada_grupos g
      join public.chegada_importacoes i on i.id = g.importacao_id and i.concluida
     where g.chaves && v_chaves
       and i.fluxo <> 'ravex'
       and i.id = (select max(x.id) from public.chegada_importacoes x where x.concluida and x.fluxo = i.fluxo)
     order by i.fluxo, g.id
     limit 20;
end $$;

-- Base Ravex: consulta livre (SPE, placa, motorista...) na importação ativa. Não entra na ficha nem no trânsito.
create or replace function public.chegada_ravex_consultar(p_busca text)
returns table (registros jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  if length(public.chegada_texto(p_busca)) < 3 then return; end if;
  return query
    select g.registros
      from public.chegada_grupos g
      join public.chegada_importacoes i on i.id = g.importacao_id and i.concluida and i.fluxo = 'ravex'
     where i.id = (select max(x.id) from public.chegada_importacoes x where x.concluida and x.fluxo = 'ravex')
       and strpos(upper(coalesce((select string_agg(t.value, ' ') from jsonb_array_elements(g.registros) r, jsonb_each_text(r) t), '')),
                  public.chegada_texto(p_busca)) > 0
     order by g.id
     limit 50;
end $$;

-- ------------------------------------------------------------------ registrar e editar chegada
-- Limpa e valida a ficha (registrar e editar). Devolve só os campos conhecidos.
create or replace function public.chegada_normalizar(p_fluxo text, p_ficha jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ficha jsonb := coalesce(p_ficha, '{}');
  v_viagem text; v_placa text;
  v_k text; v_v jsonb; v_s text; v_lim integer; v_novo jsonb;
  v_rotulos constant jsonb := '{"viagem":"SPE / Viagem","carreta":"Placa da carreta","cavalo":"Placa do cavalo","filial":"Filial embarque",
    "chegada":"Data e hora de chegada","status":"Status","destino":"Destino","motorista":"Motorista","cpf":"CPF do motorista",
    "telefone":"Telefone","transportadora":"Transportadora","cntr":"CNTR","tipoCarreta":"Carreta","tipoTruck":"Truck","op":"OP","oe":"OE",
    "lacre":"Lacre","pesoAberto":"Peso aberto","nfPalete":"NF palete","cnpj01":"CNPJ 01","paletes01":"Paletes 01","cnpj03":"CNPJ 03",
    "paletes03":"Paletes 03","observacoes":"Observações"}';
begin
  if jsonb_typeof(v_ficha) <> 'object' then raise exception 'Selecione um fluxo e informe os dados da ficha.'; end if;
  -- Mesmas regras de normalizarFicha (src/chegada/campos.js): chaves desconhecidas são descartadas.
  v_novo := '{}';
  for v_k, v_v in select key, value from jsonb_each(v_ficha) loop
    if not jsonb_exists(v_rotulos, v_k) or jsonb_typeof(v_v) = 'null' then continue; end if;
    if jsonb_typeof(v_v) <> 'string' then raise exception 'Revise o campo %.', v_rotulos->>v_k; end if;
    v_lim := case when v_k = 'observacoes' then 2000 else 150 end; -- CASE fora do IF: o plpgsql corta o IF no primeiro THEN
    if char_length((jsonb_build_array(v_v) ->> 0)) > v_lim then
      raise exception 'Revise o campo %.', v_rotulos->>v_k;
    end if;
    v_s := btrim((jsonb_build_array(v_v) ->> 0));
    if v_k = 'status' and v_s = 'No Pátio' then v_s := 'Aguardando pátio'; end if; -- abas abertas com o app antigo
    if v_k = 'status' and v_s not in ('', 'Aguardando pátio', 'Finalizado') then raise exception 'Opção inválida em Status.'; end if;
    if v_k = 'pesoAberto' and v_s not in ('', 'Sim', 'Não') then raise exception 'Opção inválida em Peso aberto.'; end if;
    if v_k in ('tipoCarreta', 'tipoTruck') and v_s not in ('', 'X') then raise exception 'Tipo de veículo inválido.'; end if;
    if v_k in ('paletes01', 'paletes03') and v_s <> '' and v_s !~ '^\d{1,9}$' then
      raise exception 'Informe uma quantidade inteira válida em %.', v_rotulos->>v_k;
    end if;
    v_novo := v_novo || jsonb_build_object(v_k, v_s);
  end loop;
  v_ficha := v_novo;

  if coalesce(v_ficha->>'status', '') = '' then v_ficha := jsonb_set(v_ficha, '{status}', '"Aguardando pátio"'); end if;
  if coalesce(btrim(v_ficha->>'chegada'), '') = '' then
    v_ficha := jsonb_set(v_ficha, '{chegada}',
      to_jsonb(to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS')));
  end if;
  if (v_ficha->>'chegada') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$' then
    raise exception 'Informe uma data e hora de chegada válidas.';
  end if;
  begin -- a regex deixa passar 2026-02-31 ou 25:99: o cast confere de verdade
    perform (v_ficha->>'chegada')::timestamp;
  exception when others then
    raise exception 'Informe uma data e hora de chegada válidas.';
  end;

  v_viagem := nullif(btrim(v_ficha->>'viagem'), '');
  v_placa := coalesce(nullif(public.chegada_placa(v_ficha->>'carreta'), ''), public.chegada_placa(v_ficha->>'cavalo'));
  if v_viagem is null and v_placa = '' then raise exception 'Informe a SPE/Viagem ou uma placa.'; end if;
  -- A saída da portaria acha a chegada pela placa, então ela é obrigatória (mesmas regras de normalizarFicha).
  if v_placa = '' then raise exception 'Informe a placa da carreta ou do cavalo.'; end if;
  if btrim(coalesce(v_ficha->>'motorista', '')) = '' then raise exception 'Informe o nome do motorista.'; end if;
  if public.chegada_placa('0' || coalesce(v_ficha->>'cpf', '')) !~ '^0\d{11}$' then
    raise exception 'Informe o CPF do motorista com 11 dígitos.';
  end if;
  if regexp_replace(coalesce(v_ficha->>'telefone', ''), '\D', '', 'g') !~ '^\d{10,11}$' then
    raise exception 'Informe o telefone do motorista com DDD (10 ou 11 dígitos).';
  end if;
  if p_fluxo = 'recebimento' and btrim(coalesce(v_ficha->>'lacre', '')) = '' then
    raise exception 'Informe o lacre: é obrigatório no Recebimento.';
  end if;
  return v_ficha;
end $$;

-- Trava a chave de busca da ficha já normalizada e recusa duplicada. p_id: a própria chegada, ao editar.
-- Erros esperados pelo app: começam com [duplicada] ou [outra-base].
create or replace function public.chegada_reservar_chave(p_fluxo text, p_ficha jsonb, p_confirmar_outra_base boolean, p_id bigint default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_ficha jsonb := p_ficha;
  v_viagem text; v_placa text; v_chave text; v_outro text; v_label text; v_k1 text; v_k2 text;
begin
  v_viagem := nullif(btrim(v_ficha->>'viagem'), '');
  v_placa := coalesce(nullif(public.chegada_placa(v_ficha->>'carreta'), ''), public.chegada_placa(v_ficha->>'cavalo'));
  v_chave := case when v_viagem is not null then public.chegada_texto(v_viagem)
                  else E'\u0001placa:' || v_placa || ':' || left(v_ficha->>'chegada', 10) end;
  v_label := case when v_viagem is not null then 'Esta SPE/Viagem' else 'Esta placa, na mesma data,' end;

  -- Trava as duas chaves de placa (carreta e cavalo), sempre na mesma ordem (sem deadlock), para
  -- duas fichas simultâneas (uma pela carreta, outra pelo cavalo) não passarem juntas pela checagem.
  if v_viagem is null then
    v_k1 := E'placa:' || public.chegada_placa(v_ficha->>'carreta') || ':' || left(v_ficha->>'chegada', 10);
    v_k2 := E'placa:' || public.chegada_placa(v_ficha->>'cavalo') || ':' || left(v_ficha->>'chegada', 10);
    -- placa vazia gera chave comum a todas as fichas do dia: só trava as chaves que têm placa
    if v_k1 !~ '^placa::' and v_k2 !~ '^placa::' then
      perform pg_advisory_xact_lock(hashtext(least(v_k1, v_k2)));
      if v_k1 <> v_k2 then perform pg_advisory_xact_lock(hashtext(greatest(v_k1, v_k2))); end if;
    elsif v_k1 !~ '^placa::' then perform pg_advisory_xact_lock(hashtext(v_k1));
    elsif v_k2 !~ '^placa::' then perform pg_advisory_xact_lock(hashtext(v_k2));
    end if;
  else
    perform pg_advisory_xact_lock(hashtext(v_chave));
  end if;
  -- Sem SPE, a mesma placa no mesmo dia é duplicada mesmo se uma ficha usou a carreta e a outra o cavalo.
  if v_viagem is null and exists (
       select 1 from public.chegadas c
        where c.fluxo = p_fluxo and c.id is distinct from p_id and c.chave in (
          E'\u0001placa:' || public.chegada_placa(v_ficha->>'carreta') || ':' || left(v_ficha->>'chegada', 10),
          E'\u0001placa:' || public.chegada_placa(v_ficha->>'cavalo') || ':' || left(v_ficha->>'chegada', 10))) then
    raise exception '[duplicada] % já está na Base de %.', v_label, case p_fluxo when 'carregamento' then 'Expedição' else 'Recebimento' end;
  end if;
  if exists (select 1 from public.chegadas where chave = v_chave and fluxo = p_fluxo and id is distinct from p_id) then
    raise exception '[duplicada] % já está na Base de %.', v_label, case p_fluxo when 'carregamento' then 'Expedição' else 'Recebimento' end;
  end if;
  select fluxo into v_outro from public.chegadas where chave = v_chave and id is distinct from p_id limit 1;
  if v_outro is not null and not coalesce(p_confirmar_outra_base, false) then
    raise exception '[outra-base] % já está na Base de %. Deseja registrá-la também neste fluxo?', v_label,
      case v_outro when 'carregamento' then 'Expedição' else 'Recebimento' end;
  end if;
  return v_chave;
end $$;

create or replace function public.chegada_registrar(
  p_fluxo text, p_ficha jsonb, p_itens jsonb default '[]', p_origem bigint default null,
  p_confirmar_outra_base boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_ficha jsonb; v_chave text; v_id bigint; v_item jsonb; v_ordem integer := 0;
  v_nome text[] := array['carregamento', 'recebimento'];
begin
  perform public.chegada_autorizado();
  if p_fluxo is null or not (p_fluxo = any (v_nome)) then raise exception 'Selecione um fluxo e informe os dados da ficha.'; end if;
  if p_itens is null then p_itens := '[]'; end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) > 3000 then
    raise exception 'Revise os itens da carga e a origem do relatório.';
  end if;
  if p_origem is not null and not exists (
       select 1 from public.chegada_grupos g join public.chegada_importacoes i on i.id = g.importacao_id
        where g.id = p_origem and i.fluxo = p_fluxo and i.concluida
          and i.id = (select max(x.id) from public.chegada_importacoes x where x.concluida and x.fluxo = i.fluxo)) then
    raise exception 'Revise os itens da carga e a origem do relatório.';
  end if;

  v_ficha := public.chegada_normalizar(p_fluxo, p_ficha);
  v_chave := public.chegada_reservar_chave(p_fluxo, v_ficha, p_confirmar_outra_base);

  insert into public.chegadas (fluxo, chave, ficha, registrado_por, registrado_por_nome)
    values (p_fluxo, v_chave, v_ficha, auth.uid(), public.meu_nome())
    returning id into v_id;
  for v_item in select * from jsonb_array_elements(p_itens) loop
    insert into public.chegada_itens (chegada_id, ordem, origem, dados) values (v_id, v_ordem, p_origem, v_item);
    v_ordem := v_ordem + 1;
  end loop;
  return v_id;
end $$;

-- Corrige a ficha de uma chegada. Campo que não veio fica como estava; '' limpa. Status, saída e WMS não mudam por aqui.
-- SPE que já existe na outra base é aceita: no registro isso é só uma confirmação, não um bloqueio.
create or replace function public.chegada_editar(p_id bigint, p_ficha jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_antes public.chegadas; v_ficha jsonb; v_chave text;
begin
  perform public.chegada_autorizado();
  if jsonb_typeof(p_ficha) is distinct from 'object' then raise exception 'Informe os dados da ficha.'; end if;
  select * into v_antes from public.chegadas where id = p_id for update;
  if not found then raise exception 'Chegada não encontrada.'; end if;
  v_ficha := v_antes.ficha || p_ficha || jsonb_build_object('status', v_antes.ficha->'status');
  if btrim(coalesce(v_ficha->>'chegada', '')) = '' then -- vazia viraria "agora" em chegada_normalizar
    v_ficha := v_ficha || jsonb_build_object('chegada', v_antes.ficha->'chegada');
  end if;
  v_ficha := public.chegada_normalizar(v_antes.fluxo, v_ficha)
    || (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_antes.ficha) where key in ('status', 'saida', 'wms'));
  v_chave := public.chegada_reservar_chave(v_antes.fluxo, v_ficha, true, p_id);
  update public.chegadas set ficha = v_ficha, chave = v_chave where id = p_id;
  perform public.auditar('chegada_editar', 1, jsonb_build_object('id', p_id, 'antes', v_antes.ficha, 'depois', v_ficha));
end $$;

-- Muda o status. p_de é o status que a tela mostrava: se outra pessoa mudou antes, não sobrescreve.
create or replace function public.chegada_mudar_status(p_id bigint, p_de text, p_para text)
returns text language plpgsql security definer set search_path = public as $$
declare v_atual text;
begin
  perform public.chegada_autorizado();
  if p_para = 'No Pátio' then p_para := 'Aguardando pátio'; end if; -- abas abertas com o app antigo
  if p_de = 'No Pátio' then p_de := 'Aguardando pátio'; end if;
  if p_para is null or p_para not in ('Aguardando pátio', 'Finalizado') then raise exception 'Status inválido.'; end if;
  select ficha->>'status' into v_atual from public.chegadas where id = p_id for update;
  if not found then raise exception 'Chegada não encontrada.'; end if;
  if coalesce(v_atual, '') is distinct from coalesce(p_de, '') then
    raise exception '[conflito] O status foi alterado por outra pessoa. Atualize a ficha.';
  end if;
  update public.chegadas set ficha = (case when p_para = 'Aguardando pátio' then ficha - 'saida' else ficha end) || jsonb_build_object('status', p_para)
   where id = p_id;
  return p_para;
end $$;

-- Apaga uma chegada (e os itens, por cascata). Só login com perfis.pode_apagar_historico (ligado por SQL). Não tem volta.
create or replace function public.chegada_apagar(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_detalhe jsonb;
begin
  perform public.chegada_autorizado();
  if not coalesce((select pode_apagar_historico from public.perfis where id = auth.uid()), false) then
    raise exception 'Seu usuário não tem permissão para apagar chegadas.';
  end if;
  delete from public.chegadas where id = p_id
    returning jsonb_build_object('id', id, 'fluxo', fluxo, 'registrado_em', registrado_em, 'ficha', ficha) into v_detalhe;
  if not found then raise exception 'Chegada não encontrada.'; end if;
  perform public.auditar('chegada_apagar', 1, v_detalhe);
end $$;

-- Resultado do lançamento no WMS (feito pela extensão do navegador): fica na ficha, em ficha.wms.
-- A chegada nunca depende dele: sem lançamento, ficha.wms não existe.
create or replace function public.chegada_wms_status(p_id bigint, p_status text, p_msg text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  if p_status is null or p_status not in ('Lançada', 'Erro') then raise exception 'Status do WMS inválido.'; end if;
  update public.chegadas
     set ficha = ficha || jsonb_build_object('wms', jsonb_build_object('status', p_status, 'msg', left(coalesce(p_msg, ''), 300), 'em', now()))
   where id = p_id
     and (p_status <> 'Erro' or coalesce(ficha->'wms'->>'status', '') <> 'Lançada'); -- um Erro atrasado não apaga um sucesso
  if not found and not exists (select 1 from public.chegadas where id = p_id) then raise exception 'Chegada não encontrada.'; end if;
end $$;

-- ------------------------------------------------------------------ listas
-- A assinatura antiga (4 parâmetros) sai: com as duas, a chamada sem p_de/p_ate ficaria ambígua.
drop function if exists public.chegada_listar(text, text, integer, integer);
create or replace function public.chegada_listar(
  p_fluxo text default '', p_busca text default '', p_limite integer default 26, p_deslocamento integer default 0,
  p_de date default null, p_ate date default null)
returns table (id bigint, fluxo text, viagem text, carreta text, cavalo text, status text, chegada text, destino text, wms text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  return query
    select c.id, c.fluxo, c.ficha->>'viagem', c.ficha->>'carreta', c.ficha->>'cavalo',
           c.ficha->>'status', c.ficha->>'chegada', c.ficha->>'destino', c.ficha->'wms'->>'status'
      from public.chegadas c
     where (coalesce(p_fluxo, '') = '' or c.fluxo = p_fluxo)
       and strpos(upper(coalesce(c.ficha->>'viagem', '') || ' ' || coalesce(c.ficha->>'carreta', '') || ' ' || coalesce(c.ficha->>'cavalo', '')),
                  public.chegada_texto(p_busca)) > 0
       and (p_de is null or left(c.ficha->>'chegada', 10) >= to_char(p_de, 'YYYY-MM-DD'))
       and (p_ate is null or left(c.ficha->>'chegada', 10) <= to_char(p_ate, 'YYYY-MM-DD'))
     order by c.id desc
     limit least(greatest(coalesce(p_limite, 26), 1), 5000) offset greatest(coalesce(p_deslocamento, 0), 0);
end $$;

create or replace function public.chegada_obter(p_id bigint)
returns table (id bigint, fluxo text, ficha jsonb, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_autorizado();
  return query
    select c.id, c.fluxo, c.ficha,
           coalesce((select jsonb_agg(i.dados order by i.ordem) from public.chegada_itens i where i.chegada_id = c.id), '[]'::jsonb)
      from public.chegadas c where c.id = p_id;
end $$;

-- Patiamento: uma linha por item da carga (ou uma linha sem item quando a ficha não tem). CPF e lacre não saem.
-- Fica para abas abertas com o app antigo; o app novo usa chegada_patio2.
create or replace function public.chegada_patio(
  p_fluxo text default '', p_busca text default '', p_limite integer default 200, p_deslocamento integer default 0)
returns table (id bigint, fluxo text, ficha jsonb, origem bigint, dados jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_ver_patio();
  return query
    select c.id, c.fluxo, c.ficha - '{cpf,lacre}'::text[], p.origem, p.dados
      from public.chegadas c left join public.chegada_itens p on p.chegada_id = c.id
     where (coalesce(p_fluxo, '') = '' or c.fluxo = p_fluxo)
       and (strpos(upper(coalesce(c.ficha->>'viagem', '') || ' ' || coalesce(c.ficha->>'carreta', '') || ' ' || coalesce(c.ficha->>'cavalo', '')),
                   public.chegada_texto(p_busca)) > 0
         or exists (select 1 from public.chegada_itens y where y.chegada_id = c.id
                     and strpos(upper(coalesce((select string_agg(t.value, ' ') from jsonb_each_text(y.dados) t), '')),
                                public.chegada_texto(p_busca)) > 0))
     order by c.id desc, p.ordem
     limit least(greatest(coalesce(p_limite, 200), 1), 20000) offset greatest(coalesce(p_deslocamento, 0), 0);
end $$;

-- Patiamento: uma linha por chegada, com os itens num array; o limite conta chegadas. CPF e lacre não saem.
create or replace function public.chegada_patio2(
  p_fluxo text default '', p_busca text default '', p_limite integer default 200, p_deslocamento integer default 0,
  p_de date default null, p_ate date default null)
returns table (id bigint, fluxo text, ficha jsonb, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_ver_patio();
  return query
    select c.id, c.fluxo, c.ficha - '{cpf,lacre}'::text[],
           coalesce((select jsonb_agg(jsonb_build_object('origem', i.origem, 'dados', i.dados) order by i.ordem)
                       from public.chegada_itens i where i.chegada_id = c.id), '[]'::jsonb)
      from public.chegadas c
     where (coalesce(p_fluxo, '') = '' or c.fluxo = p_fluxo)
       and (p_de is null or left(c.ficha->>'chegada', 10) >= to_char(p_de, 'YYYY-MM-DD'))
       and (p_ate is null or left(c.ficha->>'chegada', 10) <= to_char(p_ate, 'YYYY-MM-DD'))
       and (strpos(upper(coalesce(c.ficha->>'viagem', '') || ' ' || coalesce(c.ficha->>'carreta', '') || ' ' || coalesce(c.ficha->>'cavalo', '')),
                   public.chegada_texto(p_busca)) > 0
         or exists (select 1 from public.chegada_itens y where y.chegada_id = c.id
                     and strpos(upper(coalesce((select string_agg(t.value, ' ') from jsonb_each_text(y.dados) t), '')),
                                public.chegada_texto(p_busca)) > 0))
     order by c.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 20000) offset greatest(coalesce(p_deslocamento, 0), 0);
end $$;

-- Em trânsito: viagens do último relatório importado de cada fluxo que ainda não têm chegada.
-- Com SPE, casa pela SPE. Grupo só de placa casa pela placa de uma chegada em ou depois da data de embarque do grupo
-- (sem data no relatório, vale o dia da importação). CPF e lacre não saem.
create or replace function public.chegada_transito(
  p_fluxo text default '', p_busca text default '', p_limite integer default 200, p_deslocamento integer default 0)
returns table (id bigint, fluxo text, registros jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.chegada_ver_patio();
  return query
    select g.id, i.fluxo,
           coalesce((select jsonb_agg(r.v - '{cpf,lacre}'::text[] order by r.n)
                       from jsonb_array_elements(g.registros) with ordinality r(v, n)), '[]'::jsonb)
      from public.chegada_grupos g
      join public.chegada_importacoes i on i.id = g.importacao_id and i.concluida
     where i.id = (select max(x.id) from public.chegada_importacoes x where x.concluida and x.fluxo = i.fluxo)
       and (coalesce(p_fluxo, '') = '' or i.fluxo = p_fluxo)
       and i.fluxo <> 'ravex'
       and not exists (
         select 1 from public.chegadas c
          where c.fluxo = i.fluxo
            and (c.chave = any (array(select substr(k, 3) from unnest(g.chaves) k where k like 'V:%'))
              or (not exists (select 1 from unnest(g.chaves) k where k like 'V:%')
                  and left(c.ficha->>'chegada', 10) >= coalesce(nullif(g.registros->0->>'embarque', ''),
                                                             to_char(i.criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'))
                  and (public.chegada_placa(c.ficha->>'carreta') = any (array(select substr(k, 3) from unnest(g.chaves) k where k like 'P:%'))
                    or public.chegada_placa(c.ficha->>'cavalo') = any (array(select substr(k, 3) from unnest(g.chaves) k where k like 'P:%'))))))
       and (public.chegada_texto(p_busca) = ''
         or strpos(upper(coalesce((select string_agg(t.value, ' ') from jsonb_array_elements(g.registros) r, jsonb_each_text(r) t), '')),
                   public.chegada_texto(p_busca)) > 0)
     order by g.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 20000) offset greatest(coalesce(p_deslocamento, 0), 0);
end $$;
-- Saída da portaria: ao liberar a saída de uma placa, finaliza a chegada "Aguardando pátio" dessa placa
-- (carreta ou cavalo). Com mais de uma, a mais recente. Sem chegada, a portaria segue como sempre.
create or replace function public.chegada_finalizar_por_saida()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '2s' as $$
declare v_id bigint;
begin
  select c.id into v_id from public.chegadas c
   where c.ficha->>'status' = 'Aguardando pátio'
     and new.placa in (public.chegada_placa(c.ficha->>'carreta'), public.chegada_placa(c.ficha->>'cavalo'))
     and c.ficha->>'chegada' <= to_char(coalesce(new.saida_em, now()) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS') -- saída offline anterior à chegada não vale
   order by c.ficha->>'chegada' desc, c.id desc limit 1 for update;
  if v_id is not null then
    update public.chegadas
       set ficha = ficha || jsonb_build_object('status', 'Finalizado', 'saida',
             to_char(coalesce(new.saida_em, now()) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS'))
     where id = v_id;
  end if;
  return null;
exception when others then
  raise warning 'chegada_finalizar_por_saida: %', sqlerrm; -- nunca trava a portaria
  begin
    perform public.auditar('erro_finalizar_chegada', 0, jsonb_build_object('saida', new.id, 'placa', new.placa, 'erro', sqlerrm));
  exception when others then null; -- nem a falha da própria auditoria
  end;
  return null;
end $$;
create index if not exists chegadas_aguardando on public.chegadas (id) where ficha->>'status' = 'Aguardando pátio';
drop trigger if exists chegada_saida on public.saidas;
create trigger chegada_saida after update of status on public.saidas
  for each row when (old.status is distinct from 'liberado' and new.status = 'liberado')
  execute function public.chegada_finalizar_por_saida();
-- Migração: o status antigo "No Pátio" virou "Aguardando pátio".
update public.chegadas set ficha = jsonb_set(ficha, '{status}', '"Aguardando pátio"') where ficha->>'status' = 'No Pátio';
-- ------------------------------------------------------------------ permissões
alter table public.chegadas enable row level security;
alter table public.chegada_importacoes enable row level security;
alter table public.chegada_grupos enable row level security;
alter table public.chegada_itens enable row level security;
-- Sem nenhuma política: ninguém lê ou grava direto. Tudo passa pelas funções acima (security definer).

revoke all on public.chegadas, public.chegada_importacoes, public.chegada_grupos, public.chegada_itens from anon, authenticated;

revoke execute on function public.chegada_autorizado() from public, anon, authenticated;
revoke execute on function public.chegada_ver_patio() from public, anon, authenticated;
revoke execute on function public.chegada_texto(text) from public, anon;
revoke execute on function public.chegada_placa(text) from public, anon;
revoke execute on function public.chegada_importar_iniciar(text, text) from public, anon;
revoke execute on function public.chegada_importar_lote(bigint, jsonb) from public, anon;
revoke execute on function public.chegada_importar_concluir(bigint, integer, integer) from public, anon;
revoke execute on function public.chegada_importacoes_ativas() from public, anon;
revoke execute on function public.chegada_buscar(text, text[]) from public, anon;
revoke execute on function public.chegada_wms_status(bigint, text, text) from public, anon;
revoke execute on function public.chegada_ravex_consultar(text) from public, anon;
revoke execute on function public.chegada_registrar(text, jsonb, jsonb, bigint, boolean) from public, anon;
revoke execute on function public.chegada_normalizar(text, jsonb) from public, anon, authenticated;
revoke execute on function public.chegada_reservar_chave(text, jsonb, boolean, bigint) from public, anon, authenticated;
revoke execute on function public.chegada_editar(bigint, jsonb) from public, anon;
revoke execute on function public.chegada_mudar_status(bigint, text, text) from public, anon;
revoke execute on function public.chegada_apagar(bigint) from public, anon;
revoke execute on function public.chegada_listar(text, text, integer, integer, date, date) from public, anon;
revoke execute on function public.chegada_obter(bigint) from public, anon;
revoke execute on function public.chegada_patio(text, text, integer, integer) from public, anon;
revoke execute on function public.chegada_patio2(text, text, integer, integer, date, date) from public, anon;
revoke execute on function public.chegada_transito(text, text, integer, integer) from public, anon;
revoke execute on function public.chegada_finalizar_por_saida() from public, anon, authenticated;
grant execute on function public.chegada_importar_iniciar(text, text) to authenticated;
grant execute on function public.chegada_importar_lote(bigint, jsonb) to authenticated;
grant execute on function public.chegada_importar_concluir(bigint, integer, integer) to authenticated;
grant execute on function public.chegada_importacoes_ativas() to authenticated;
grant execute on function public.chegada_buscar(text, text[]) to authenticated;
grant execute on function public.chegada_wms_status(bigint, text, text) to authenticated;
grant execute on function public.chegada_ravex_consultar(text) to authenticated;
grant execute on function public.chegada_registrar(text, jsonb, jsonb, bigint, boolean) to authenticated;
grant execute on function public.chegada_editar(bigint, jsonb) to authenticated;
grant execute on function public.chegada_mudar_status(bigint, text, text) to authenticated;
grant execute on function public.chegada_apagar(bigint) to authenticated;
grant execute on function public.chegada_listar(text, text, integer, integer, date, date) to authenticated;
grant execute on function public.chegada_obter(bigint) to authenticated;
grant execute on function public.chegada_patio(text, text, integer, integer) to authenticated;
grant execute on function public.chegada_patio2(text, text, integer, integer, date, date) to authenticated;
grant execute on function public.chegada_transito(text, text, integer, integer) to authenticated;
