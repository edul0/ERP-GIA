-- SÓ use se precisar voltar para a versão antiga do sistema (JSON único).
-- Copia os registros atuais de gia_records de volta para gia_workspaces.data.
-- Não apaga nada: gia_records continua como está e a versão anterior do JSON vai para gia_workspace_history.
-- Depois de rodar, publique a versão antiga da função gia-api e do app.
update public.gia_workspaces w
set data = w.data || (
      select jsonb_object_agg(c.category, coalesce((
        select jsonb_agg(r.data order by r.position, r.updated_at desc, r.id)
        from public.gia_records r
        where r.workspace_id = w.id and r.category = c.category and r.deleted_at is null), '[]'::jsonb))
      from unnest(array['expenses','drivers','trucks','maintenance','trackingData']) as c(category)),
    revision = w.revision + 1,
    updated_at = now()
where w.id = 'user:u2';
