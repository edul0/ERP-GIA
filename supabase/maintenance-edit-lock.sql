-- Estende a reserva de ficha (gia_editing) às manutenções.
-- Não apaga nem altera dados: só substitui a função do gatilho, mantendo histórico e auditoria.
create or replace function public.gia_preserve_version() returns trigger language plpgsql security invoker set search_path='' as $$
declare category text; before_record jsonb; after_record jsonb; record_key text; actor text;
begin
 if new.revision <> old.revision+1 then raise exception 'Invalid workspace revision'; end if;
 select username into actor from public.gia_users where id=new.updated_by;
 foreach category in array array['expenses','drivers','trucks','maintenance','trackingData'] loop
  for record_key in select distinct value->>'id' from (
   select value from jsonb_array_elements(coalesce(old.data->category,'[]'::jsonb))
   union all select value from jsonb_array_elements(coalesce(new.data->category,'[]'::jsonb))
  ) records where value->>'id' is not null loop
   select value into before_record from jsonb_array_elements(coalesce(old.data->category,'[]'::jsonb)) where value->>'id'=record_key;
   select value into after_record from jsonb_array_elements(coalesce(new.data->category,'[]'::jsonb)) where value->>'id'=record_key;
   if before_record is distinct from after_record then
    if category in ('expenses','maintenance') and exists(select 1 from public.gia_editing where workspace_id=old.id and record_id=record_key and user_id<>new.updated_by and expires_at>now()) then raise exception 'Record being edited' using errcode='P0002'; end if;
    insert into public.gia_audit(workspace_id,revision,actor_id,actor_name,entity,entity_id,action,label)
    values(old.id,new.revision,new.updated_by,coalesce(actor,'Sistema'),category,record_key,
      case when before_record is null then 'created' when after_record is null then 'deleted' else 'updated' end,
      left(coalesce(after_record->>'invoice',before_record->>'invoice',after_record->>'plate',before_record->>'plate',after_record->>'name',before_record->>'name',after_record->>'description',before_record->>'description',record_key),160));
   end if;
  end loop;
 end loop;
 insert into public.gia_workspace_history(workspace_id,revision,data) values(old.id,old.revision,old.data) on conflict do nothing;
 return new;
end $$;
