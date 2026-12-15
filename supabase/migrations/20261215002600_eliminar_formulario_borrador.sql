-- Eliminar un formulario que NUNCA se publicó y no tiene respuestas.
-- Los publicados se archivan (svc_set_form_status): así no se pierden respuestas.
begin;

create or replace function public.svc_delete_form(p_actor uuid, p_company_id uuid, p_form_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  perform app.act_as(p_actor);
  perform app.require_permission(p_company_id, 'forms.delete');
  select * into f from public.forms where id = p_form_id and company_id = p_company_id for update;
  if f.id is null then
    perform app.raise_error('not_found', 'El formulario no existe');
  end if;
  if f.current_version_id is not null or f.status <> 'draft' then
    perform app.raise_error('invalid', 'Solo se eliminan formularios que nunca se publicaron. Los publicados se archivan');
  end if;
  if exists (select 1 from public.records r where r.form_id = p_form_id and r.company_id = p_company_id) then
    perform app.raise_error('invalid', 'El formulario tiene respuestas: archívalo en lugar de eliminarlo');
  end if;
  delete from public.forms where id = p_form_id and company_id = p_company_id;
  perform app.audit(p_company_id, 'form.deleted', 'form', p_form_id, 'Se eliminó el formulario en borrador ' || f.name,
    jsonb_build_object('code', f.code));
end;
$$;
revoke all on function public.svc_delete_form(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_delete_form(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
