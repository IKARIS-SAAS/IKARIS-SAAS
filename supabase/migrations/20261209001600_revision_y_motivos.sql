-- Los envíos quedan en revisión incluso sin pasos de aprobación.
-- Solo devolver/rechazar/cancelar exige motivo en los cambios de estado.
-- No cambia los estados de registros existentes.
begin;

create or replace function app.start_review(p_record_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_steps jsonb;
  v_form_name text;
begin
  select rec.*, v.workflow into r
  from public.records rec join public.form_versions v on v.id = rec.form_version_id
  where rec.id = p_record_id;
  select name into v_form_name from public.forms where id = r.form_id;
  v_steps := app.applicable_steps(r.workflow, r.data);

  if jsonb_array_length(v_steps) = 0 then
    update public.records set status = 'in_review', steps = v_steps, current_step = null, step_started_at = null,
           submitted_at = now(), decided_at = null
     where id = p_record_id;
    perform app.record_event(r.company_id, p_record_id, 'manual_review_pending', 'Pendiente de revisión administrativa');
    perform app.notify(r.company_id,
      array(select distinct m.user_id from public.company_members m
        join public.profiles p on p.id = m.user_id and p.status = 'active'
        join public.member_roles mr on mr.member_id = m.id and mr.company_id = m.company_id
        join public.roles ro on ro.id = mr.role_id and ro.company_id = m.company_id
        where m.company_id = r.company_id and m.status = 'active' and ro.key = 'company_admin'),
      'approval_pending', 'Revisión pendiente: ' || r.folio,
      v_form_name || ' · revisión administrativa', p_record_id,
      'manual-pending:' || p_record_id || ':' || r.revision);
    return;
  end if;

  update public.records set status = 'in_review', steps = v_steps, current_step = 0, step_started_at = now(),
         submitted_at = now(), decided_at = null
   where id = p_record_id;
  perform app.notify(r.company_id,
    array(select app.step_approver_user_ids(r.company_id, v_steps -> 0, r.department_id)),
    'approval_pending', 'Aprobación pendiente: ' || r.folio,
    v_form_name || ' · paso «' || (v_steps -> 0 ->> 'name') || '»', p_record_id,
    'pending:' || p_record_id || ':' || r.revision || ':0');
end;
$$;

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
  if length(v_comment) > 1000 then
    perform app.raise_error('invalid', 'El comentario admite hasta 1000 caracteres');
  end if;
  if p_status in ('returned', 'rejected', 'cancelled') and v_comment is null then
    perform app.raise_error('invalid', 'Escribe el motivo del cambio');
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

create or replace function public.svc_transition(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_action text, p_expected_version int, p_comment text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_step jsonb;
  v_form_name text;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
begin
  perform app.act_as(p_actor);
  select * into r from public.records where id = p_record_id and company_id = p_company_id for update;
  if r.id is null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  if r.version <> p_expected_version then
    perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
  end if;
  select name into v_form_name from public.forms where id = r.form_id;

  if p_action in ('approve', 'reject', 'return') then
    if not app.is_record_approver(p_record_id) then
      perform app.raise_error('forbidden', 'No te corresponde aprobar este paso');
    end if;
    if p_action in ('reject', 'return') and v_comment is null then
      perform app.raise_error('invalid', 'Escribe el motivo');
    end if;
    v_step := r.steps -> r.current_step;
    begin
      insert into public.record_approvals (company_id, record_id, revision, step_id, step_index, step_name, decision, actor_id, comment)
      values (p_company_id, p_record_id, r.revision, v_step ->> 'id', r.current_step, v_step ->> 'name',
              case p_action when 'approve' then 'approved' when 'reject' then 'rejected' else 'returned' end, p_actor, v_comment);
    exception when unique_violation then
      perform app.raise_error('conflict', 'Este paso ya fue resuelto por otra persona');
    end;

    if p_action = 'approve' then
      perform app.record_event(p_company_id, p_record_id, 'step_approved', 'Aprobado: ' || (v_step ->> 'name'), v_comment);
      if r.current_step + 1 < jsonb_array_length(r.steps) then
        update public.records set current_step = current_step + 1, step_started_at = now(), version = version + 1, updated_by = p_actor where id = p_record_id;
        perform app.notify(p_company_id,
          array(select app.step_approver_user_ids(p_company_id, r.steps -> (r.current_step + 1), r.department_id)),
          'approval_pending', 'Aprobación pendiente: ' || r.folio,
          v_form_name || ' · paso «' || (r.steps -> (r.current_step + 1) ->> 'name') || '»', p_record_id,
          'pending:' || p_record_id || ':' || r.revision || ':' || (r.current_step + 1));
      else
        update public.records set status = 'approved', current_step = null, decided_at = now(), version = version + 1, updated_by = p_actor where id = p_record_id;
        perform app.record_event(p_company_id, p_record_id, 'approved', 'Solicitud aprobada');
        perform app.notify(p_company_id, array[r.owner_user_id], 'record_approved', 'Aprobaron tu solicitud ' || r.folio, v_form_name, p_record_id,
          'approved:' || p_record_id || ':' || r.revision);
      end if;
    elsif p_action = 'reject' then
      update public.records set status = 'rejected', current_step = null, decided_at = now(), version = version + 1, updated_by = p_actor where id = p_record_id;
      perform app.record_event(p_company_id, p_record_id, 'rejected', 'Solicitud rechazada en «' || (v_step ->> 'name') || '»', v_comment);
      perform app.notify(p_company_id, array[r.owner_user_id], 'record_rejected', 'Rechazaron tu solicitud ' || r.folio, v_comment, p_record_id,
        'rejected:' || p_record_id || ':' || r.revision);
    else
      update public.records set status = 'returned', current_step = null, version = version + 1, updated_by = p_actor where id = p_record_id;
      perform app.record_event(p_company_id, p_record_id, 'returned', 'Devuelta para correcciones en «' || (v_step ->> 'name') || '»', v_comment);
      perform app.notify(p_company_id, array[r.owner_user_id], 'record_returned', 'Devolvieron tu solicitud ' || r.folio, v_comment, p_record_id,
        'returned:' || p_record_id || ':' || r.revision);
    end if;

  elsif p_action = 'cancel' then
    if v_comment is null then
      perform app.raise_error('invalid', 'Escribe el motivo de la cancelación');
    end if;
    if r.owner_user_id <> p_actor or r.status not in ('draft', 'in_review', 'returned') or r.deleted_at is not null then
      perform app.raise_error('forbidden', 'No puedes cancelar este registro');
    end if;
    if r.status = 'in_review' then
      perform app.notify(p_company_id,
        array(select app.step_approver_user_ids(p_company_id, r.steps -> r.current_step, r.department_id)),
        'record_cancelled', 'Se canceló la solicitud ' || r.folio, v_form_name, p_record_id, 'cancelled:' || p_record_id);
    end if;
    update public.records set status = 'cancelled', current_step = null, version = version + 1, updated_by = p_actor where id = p_record_id;
    perform app.record_event(p_company_id, p_record_id, 'cancelled', 'Se canceló el registro', v_comment);

  elsif p_action = 'delete' then
    perform app.require_permission(p_company_id, 'responses.delete');
    if r.deleted_at is not null then
      perform app.raise_error('conflict', 'El registro ya estaba eliminado');
    end if;
    if v_comment is null then
      perform app.raise_error('invalid', 'Escribe el motivo de la eliminación');
    end if;
    update public.records set deleted_at = now(), deleted_by = p_actor, delete_reason = v_comment, version = version + 1 where id = p_record_id;
    perform app.record_event(p_company_id, p_record_id, 'deleted', 'Se eliminó el registro', v_comment);
    perform app.audit(p_company_id, 'record.deleted', 'record', p_record_id, 'Se eliminó el registro ' || r.folio, jsonb_build_object('motivo', v_comment));
    perform app.notify(p_company_id, array[r.owner_user_id], 'record_deleted', 'Se eliminó tu registro ' || r.folio, v_comment, p_record_id, 'deleted:' || p_record_id || ':' || r.version);

  elsif p_action = 'restore' then
    perform app.require_permission(p_company_id, 'responses.restore');
    if r.deleted_at is null then
      perform app.raise_error('conflict', 'El registro no está eliminado');
    end if;
    update public.records set deleted_at = null, deleted_by = null, delete_reason = null, version = version + 1 where id = p_record_id;
    perform app.record_event(p_company_id, p_record_id, 'restored', 'Se restauró el registro', v_comment);
    perform app.audit(p_company_id, 'record.restored', 'record', p_record_id, 'Se restauró el registro ' || r.folio, '{}'::jsonb);
  else
    perform app.raise_error('invalid', 'Acción no válida');
  end if;

  return (select jsonb_build_object('id', id, 'status', status, 'version', version) from public.records where id = p_record_id);
end;
$$;

revoke all on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text),
  public.svc_transition(uuid, uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text),
  public.svc_transition(uuid, uuid, uuid, text, int, text) to service_role;
commit;
