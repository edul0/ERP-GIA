-- Uma linha por registro (gia_records), no lugar do JSON único da empresa.
-- Não apaga nada: só COPIA a base de gia_workspaces para gia_records.
-- A coluna gia_workspaces.data continua intacta como backup.
-- Roda tudo numa transação: se qualquer conferência falhar, nada é gravado.
begin;

create sequence public.gia_records_change_seq;

create table public.gia_records (
 workspace_id text not null references public.gia_workspaces(id),
 category text not null check (category in ('expenses','drivers','trucks','maintenance','trackingData')),
 id text not null,
 data jsonb not null,
 position double precision not null default 0,
 version integer not null default 1,
 change_seq bigint not null default nextval('public.gia_records_change_seq'),
 deleted_at timestamptz,
 updated_by text,
 updated_at timestamptz not null default now(),
 primary key (workspace_id, category, id)
);
create index gia_records_load on public.gia_records(workspace_id, deleted_at, position);
create index gia_records_seq on public.gia_records(workspace_id, change_seq desc);

-- Versões anteriores de cada registro (antes de cada alteração ou exclusão).
create table public.gia_record_history (
 workspace_id text not null, category text not null, id text not null, version integer not null,
 data jsonb not null, deleted_at timestamptz, updated_by text, updated_at timestamptz not null,
 saved_at timestamptz not null default now(),
 primary key (workspace_id, category, id, version)
);

alter table public.gia_records enable row level security;
alter table public.gia_record_history enable row level security;
revoke all on public.gia_records, public.gia_record_history from anon, authenticated;
grant all on public.gia_records, public.gia_record_history to service_role;
grant usage, select on sequence public.gia_records_change_seq to service_role;
create policy "Backend only" on public.gia_records for all to anon, authenticated using(false) with check(false);
create policy "Backend only" on public.gia_record_history for all to anon, authenticated using(false) with check(false);

-- Cópia da base atual (mesma ordem da tela). Id repetido ou vazio faz a transação falhar, sem gravar nada.
insert into public.gia_records(workspace_id, category, id, data, position)
select w.id, c.category, coalesce(e.value->>'id', e.value->>'driverId'), e.value, e.ord
from public.gia_workspaces w
cross join unnest(array['expenses','drivers','trucks','maintenance','trackingData']) as c(category)
cross join lateral jsonb_array_elements(coalesce(w.data->c.category, '[]'::jsonb)) with ordinality as e(value, ord)
where w.id = 'user:u2';

-- Conferência: cada categoria precisa ter exatamente a mesma quantidade de registros.
do $$
declare c text; antes integer; depois integer;
begin
 foreach c in array array['expenses','drivers','trucks','maintenance','trackingData'] loop
  select coalesce(jsonb_array_length(data->c), 0) into antes from public.gia_workspaces where id = 'user:u2';
  select count(*) into depois from public.gia_records where workspace_id = 'user:u2' and category = c;
  if coalesce(antes, 0) <> depois then raise exception 'Conferência falhou em %: % na base, % copiados', c, antes, depois; end if;
  raise notice '% : % registros copiados', c, depois;
 end loop;
end $$;

-- Antes de cada alteração: guarda a versão anterior, sobe a versão e respeita a reserva de fichas de despesa.
create function public.gia_record_before() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 new.updated_at := now();
 new.change_seq := nextval('public.gia_records_change_seq');
 if tg_op = 'UPDATE' then
  if new.data is not distinct from old.data and new.deleted_at is not distinct from old.deleted_at and new.position is not distinct from old.position then return null; end if;
  if old.category = 'expenses' and exists(select 1 from public.gia_editing where workspace_id = old.workspace_id and record_id = old.id and user_id <> new.updated_by and expires_at > now()) then
   raise exception 'Record being edited' using errcode = 'P0002';
  end if;
  insert into public.gia_record_history(workspace_id, category, id, version, data, deleted_at, updated_by, updated_at)
  values (old.workspace_id, old.category, old.id, old.version, old.data, old.deleted_at, old.updated_by, old.updated_at)
  on conflict do nothing;
  new.version := old.version + 1;
 end if;
 return new;
end $$;

-- Depois de cada alteração: registra na auditoria (quem, o quê, quando).
create function public.gia_record_audit() returns trigger language plpgsql security invoker set search_path='' as $$
declare actor text; record_data jsonb;
begin
 if tg_op = 'UPDATE' and new.data is not distinct from old.data and new.deleted_at is not distinct from old.deleted_at then return null; end if;
 select username into actor from public.gia_users where id = new.updated_by;
 record_data := new.data;
 insert into public.gia_audit(workspace_id, revision, actor_id, actor_name, entity, entity_id, action, label)
 values (new.workspace_id, new.change_seq::integer, new.updated_by, coalesce(actor, 'Sistema'), new.category, new.id,
  case when tg_op = 'INSERT' then 'created' when new.deleted_at is not null and old.deleted_at is null then 'deleted' else 'updated' end,
  left(coalesce(record_data->>'invoice', record_data->>'plate', record_data->>'name', record_data->>'description', new.id), 160));
 return null;
end $$;

create trigger gia_record_before before insert or update on public.gia_records for each row execute function public.gia_record_before();
create trigger gia_record_audit after insert or update on public.gia_records for each row execute function public.gia_record_audit();

-- Aplica um lote de alterações numa transação só. Excluir = marcar deleted_at (nada é apagado).
create function public.gia_apply_changes(p_workspace text, p_user text, p_changes jsonb) returns bigint
language plpgsql security invoker set search_path='' as $$
declare c jsonb;
begin
 -- Um salvamento por vez na mesma base: evita que duas gravações quebrem vínculos entre si.
 perform pg_advisory_xact_lock(hashtext(p_workspace));
 for c in select value from jsonb_array_elements(p_changes) loop
  if jsonb_typeof(c->'data') = 'null' then
   update public.gia_records set deleted_at = now(), updated_by = p_user
   where workspace_id = p_workspace and category = c->>'category' and id = c->>'id' and deleted_at is null;
  elsif jsonb_typeof(c->'data') = 'object' then
   insert into public.gia_records(workspace_id, category, id, data, position, updated_by)
   values (p_workspace, c->>'category', c->>'id', c->'data', coalesce((c->>'position')::double precision, 0), p_user)
   on conflict (workspace_id, category, id) do update
   set data = excluded.data, deleted_at = null, updated_by = excluded.updated_by; -- editar não muda a posição na lista
  else
   raise exception 'Invalid change' using errcode = '22023';
  end if;
 end loop;
 -- Vínculos conferidos dentro da mesma transação: se quebrar, nada do lote é gravado.
 if exists(select 1 from public.gia_records e where e.workspace_id = p_workspace and e.category = 'expenses' and e.deleted_at is null
   and not exists(select 1 from public.gia_records d where d.workspace_id = p_workspace and d.category = 'drivers' and d.deleted_at is null and d.id = e.data->>'driverId')) then
  raise exception 'Há lançamentos associados a motoristas inexistentes.' using errcode = 'P0003';
 end if;
 if exists(select 1 from public.gia_records m where m.workspace_id = p_workspace and m.category = 'maintenance' and m.deleted_at is null
   and not exists(select 1 from public.gia_records t where t.workspace_id = p_workspace and t.category = 'trucks' and t.deleted_at is null and t.id = m.data->>'truckId')) then
  raise exception 'Há manutenções associadas a veículos inexistentes.' using errcode = 'P0003';
 end if;
 return (select coalesce(max(change_seq), 0) from public.gia_records where workspace_id = p_workspace);
end $$;

revoke all on function public.gia_record_before(), public.gia_record_audit(), public.gia_apply_changes(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.gia_apply_changes(text, text, jsonb) to service_role;

commit;
