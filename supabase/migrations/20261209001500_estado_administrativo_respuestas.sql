-- Cambio administrativo de estado: separado de la aprobación normal por pasos.
-- Aplicar después de la migración 0011. No modifica svc_transition.
begin;
create or replace function public.svc_admin_set_record_status(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_status text,
  p_expected_version int, p_comment text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_workflow jsonb;
  v_steps jsonb;
  v_previous_approvers uuid[] := '{}';
begin
  perform app.act_as(p_actor);
  if not (app.is_platform_admin() or exists (
    select 1 from public.company_members cm
    join public.member_roles mr on mr.member_id = cm.id and mr.company_id = cm.company_id
    join public.roles ro on ro.id = mr.role_id and ro.company_id = cm.company_id
    where cm.company_id = p_company_id and cm.user_id = p_actor
      and cm.status = 'active' and ro.key = 'company_admin'
  )) then
    perform app.raise_error('forbidden', 'Solo un administrador puede cambiar el estado de una respuesta');
  end if;
  if p_status is null or p_status not in ('draft', 'in_review', 'returned', 'approved', 'rejected', 'cancelled') then
    perform app.raise_error('invalid', 'Estado no válido');
  end if;
  if v_comment is null or length(v_comment) > 1000 then
    perform app.raise_error('invalid', 'Escribe un motivo de hasta 1000 caracteres');
  end if;
  select * into r from public.records where id = p_record_id and company_id = p_company_id for update;
  if r.id is null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  if r.deleted_at is not null then
    perform app.raise_error('invalid', 'Restaura la respuesta antes de cambiar su estado');
  end if;
  if p_expected_version is null or r.version <> p_expected_version then
    perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
  end if;
  if r.status = p_status then
    return jsonb_build_object('id', r.id, 'status', r.status, 'version', r.version);
  end if;
  if r.status = 'in_review' and r.current_step is not null then
    v_previous_approvers := array(select app.step_approver_user_ids(p_company_id, r.steps -> r.current_step, r.department_id));
  end if;
  if p_status = 'in_review' then
    select workflow into v_workflow from public.form_versions where id = r.form_version_id and company_id = p_company_id;
    v_steps := app.applicable_steps(v_workflow, r.data);
    if coalesce(jsonb_array_length(v_steps), 0) = 0 then
      perform app.raise_error('invalid', 'Este formulario no tiene pasos de aprobación aplicables. Configura su flujo antes de iniciar una revisión');
    end if;
  end if;

  update public.records set
    status = case when p_status = 'in_review' then status else p_status end,
    current_step = null,
    step_started_at = null,
    steps = case when p_status = 'draft' then '[]'::jsonb else steps end,
    submitted_at = case when p_status = 'draft' then null
      when p_status in ('approved', 'rejected', 'returned', 'in_review') then coalesce(submitted_at, now()) else submitted_at end,
    decided_at = case when p_status in ('approved', 'rejected') then now() else null end,
    revision = revision + 1,
    version = version + 1,
    updated_by = p_actor
  where id = p_record_id;
  if p_status = 'in_review' then
    -- Conserva cálculo de pasos y notificación al primer aprobador.
    perform app.start_review(p_record_id);
  end if;
  perform app.record_event(p_company_id, p_record_id, 'admin_status_changed', 'Cambio administrativo de estado', v_comment,
    jsonb_build_object('from', r.status, 'to', p_status, 'previousVersion', r.version));
  perform app.audit(p_company_id, 'record.admin_status_changed', 'record', p_record_id,
    'Se cambió el estado de ' || r.folio,
    jsonb_build_object('from', r.status, 'to', p_status, 'motivo', v_comment));
  perform app.notify(p_company_id, array[r.owner_user_id] || v_previous_approvers,
    'record_status_changed', 'Cambió el estado de ' || r.folio, v_comment,
    p_record_id, 'admin-status:' || p_record_id || ':' || (r.version + 1));
  return (select jsonb_build_object('id', id, 'status', status, 'version', version)
    from public.records where id = p_record_id);
end;
$$;
revoke all on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text) to service_role;
commit;