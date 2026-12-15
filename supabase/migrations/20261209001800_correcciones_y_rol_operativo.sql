-- =====================================================================
-- 0018 · Correcciones a la versión de Saúl + rol Operativo
--  1. Cambiar un "Estado personalizado" ya no anula aprobaciones (función
--     dedicada svc_set_record_field y svc_save_record ignora esos campos
--     al decidir si reinicia la revisión).
--  2. Permiso nuevo responses.change_status en lugar del rol fijo
--     company_admin (asignable desde Roles y permisos).
--  3. Rol Operativo: responder y ver solo lo propio, sin tablero.
-- =====================================================================
begin;

insert into public.permissions (key, module, action, label, is_sensitive, sort_order)
values ('responses.change_status', 'responses', 'change_status', 'Cambiar estado de respuestas (administrativo)', false, 39)
on conflict (key) do nothing;

-- Los administradores de empresa existentes reciben el permiso nuevo.
insert into public.role_permissions (company_id, role_id, permission_key, scope)
select r.company_id, r.id, 'responses.change_status', 'company'
from public.roles r where r.key = 'company_admin'
on conflict do nothing;

-- Usuarios activos de la empresa con un permiso y alcance mínimo (para avisos).
create or replace function app.users_with_permission(p_company_id uuid, p_permission text, p_min_scope text default 'own')
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct m.user_id
  from public.company_members m
  join public.profiles p on p.id = m.user_id and p.status = 'active'
  join public.member_roles mr on mr.member_id = m.id and mr.company_id = m.company_id
  join public.role_permissions rp on rp.role_id = mr.role_id and rp.company_id = m.company_id
  where m.company_id = p_company_id and m.status = 'active'
    and rp.permission_key = p_permission
    and app.scope_rank(rp.scope) >= app.scope_rank(p_min_scope);
$$;

-- ---------------------------------------------------------------------
-- Rol Operativo
-- ---------------------------------------------------------------------
create or replace function app.seed_operativo_role(p_company_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role uuid;
begin
  select id into v_role from public.roles where company_id = p_company_id and key = 'operativo';
  if v_role is null then
    insert into public.roles (company_id, key, name, description, is_system)
    values (p_company_id, 'operativo', 'Operativo', 'Responde formularios y consulta solo sus propias solicitudes', true)
    returning id into v_role;
    insert into public.role_permissions (company_id, role_id, permission_key, scope)
    select p_company_id, v_role, key, case when key = 'forms.view' then 'company' else 'own' end
    from public.permissions
    where key in ('forms.view', 'responses.view', 'responses.create', 'responses.edit', 'responses.submit');
  end if;
  return v_role;
end;
$$;

-- Empresas existentes: crear el rol y darle en cada formulario los mismos
-- accesos que tiene Colaborador (responder; ver solo lo propio).
do $$
declare
  c record;
  v_role uuid;
begin
  for c in select id from public.companies loop
    v_role := app.seed_operativo_role(c.id);
    insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive)
    select a.company_id, a.form_id, 'role', v_role, a.can_respond, case when a.view_scope = 'none' then 'none' else 'own' end, false, false, false
    from public.form_access a
    join public.roles col on col.id = a.principal_id and col.key = 'colaborador'
    where a.company_id = c.id and a.principal_type = 'role'
    on conflict do nothing;
  end loop;
end;
$$;

-- Empresas nuevas: un disparador agrega Operativo a la plantilla de roles.
create or replace function app.after_company_insert_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- platform_create_company ya llama a seed_company_roles; aquí solo se agrega Operativo.
  perform app.seed_operativo_role(new.id);
  return new;
end;
$$;

-- Accesos iniciales de formularios nuevos: Operativo como Colaborador.
create or replace function app.seed_form_access(p_company_id uuid, p_form_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive)
  select p_company_id, p_form_id, 'role', r.id,
         true,
         case r.key when 'colaborador' then 'own' when 'operativo' then 'own' when 'rrhh' then 'own' when 'coordinacion' then 'department' else 'company' end,
         r.key = 'company_admin',
         r.key in ('company_admin', 'direccion', 'finanzas', 'coordinacion'),
         r.key in ('company_admin', 'direccion')
  from public.roles r where r.company_id = p_company_id
  on conflict do nothing;
$$;

-- ---------------------------------------------------------------------
-- Funciones corregidas
-- ---------------------------------------------------------------------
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
      array(select app.users_with_permission(r.company_id, 'responses.change_status', 'company')),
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
  if not app.has_permission(p_company_id, 'responses.change_status', 'company') then
    perform app.raise_error('forbidden', 'No tienes permiso para cambiar el estado de una respuesta');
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

create or replace function public.svc_save_record(
  p_actor uuid, p_company_id uuid, p_form_id uuid, p_record_id uuid, p_data jsonb,
  p_expected_version int, p_submit boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  r record;
  v_rights jsonb;
  v_id uuid;
  v_member uuid;
  v_changed text[];
  v_hidden text[];
  v_schema jsonb;
  v_owner boolean;
  v_reset boolean := false;
  v_status_keys text[];
begin
  perform app.act_as(p_actor);
  if jsonb_typeof(p_data) <> 'object' then
    perform app.raise_error('invalid', 'Datos no válidos');
  end if;
  v_rights := app.form_rights(p_company_id, p_form_id);

  if p_record_id is null then
    select * into f from public.forms where id = p_form_id and company_id = p_company_id;
    if f.id is null or f.status <> 'published' or f.current_version_id is null then
      perform app.raise_error('invalid', 'El formulario no está publicado');
    end if;
    if not (v_rights ->> 'respond')::boolean then
      perform app.raise_error('forbidden', 'No tienes permiso para responder este formulario');
    end if;
    v_member := app.current_member_id(p_company_id);
    insert into public.records (company_id, form_id, form_version_id, folio, data, owner_user_id, department_id, created_by, updated_by)
    values (p_company_id, p_form_id, f.current_version_id, app.next_folio(p_company_id), p_data, p_actor,
            (select department_id from public.company_members where id = v_member), p_actor, p_actor)
    returning id into v_id;
    perform app.record_event(p_company_id, v_id, 'created', 'Se creó el registro');
  else
    select * into r from public.records where id = p_record_id and company_id = p_company_id and form_id = p_form_id for update;
    if r.id is null or r.deleted_at is not null then
      perform app.raise_error('not_found', 'El registro no existe');
    end if;
    if r.version <> p_expected_version then
      perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
    end if;
    v_owner := r.owner_user_id = p_actor;
    if not ((v_owner and r.status in ('draft', 'returned')) or ((v_rights ->> 'edit')::boolean and r.status <> 'cancelled')) then
      perform app.raise_error('forbidden', 'No puedes editar este registro en su estado actual');
    end if;
    select schema into v_schema from public.form_versions where id = r.form_version_id;
    v_hidden := app.hidden_keys(p_company_id, p_form_id, v_schema);
    select coalesce(array_agg(k), '{}') into v_changed
    from (select jsonb_object_keys(r.data) k union select jsonb_object_keys(p_data)) keys
    where r.data -> k is distinct from p_data -> k;

    update public.records set data = p_data, updated_by = p_actor, version = version + 1 where id = p_record_id;
    v_id := p_record_id;
    if array_length(v_changed, 1) > 0 then
      perform app.record_event(p_company_id, v_id, 'updated', 'Se modificó el registro', null,
        jsonb_build_object('campos', to_jsonb(v_changed),
          'valores', coalesce((select jsonb_object_agg(k, jsonb_build_object('antes', r.data -> k, 'despues', p_data -> k))
                               from unnest(v_changed) k where not (k = any (v_hidden))), '{}'::jsonb)));
      -- Editar una solicitud en revisión o aprobada invalida la aprobación y reinicia la revisión.
      -- Los campos "Estado personalizado" son de seguimiento: cambiarlos no invalida la aprobación.
      select coalesce(array_agg(fld ->> 'key'), '{}') into v_status_keys
      from jsonb_array_elements(v_schema -> 'sections') sec, jsonb_array_elements(sec -> 'fields') fld
      where fld ->> 'type' = 'status_select';
      if r.status in ('in_review', 'approved') and exists (select 1 from unnest(v_changed) k where not (k = any (v_status_keys))) then
        v_reset := true;
        update public.records set revision = revision + 1 where id = v_id;
        perform app.record_event(p_company_id, v_id, 'approval_reset',
          case when r.status = 'approved' then 'La aprobación anterior quedó sin efecto por la modificación; se inicia una nueva revisión'
               else 'La revisión se reinició por la modificación' end);
        perform app.start_review(v_id);
        perform app.notify(p_company_id, array[r.owner_user_id], 'record_modified', 'Modificaron tu solicitud ' || r.folio,
          'Se reinició la revisión', v_id, 'modified:' || v_id || ':' || (r.version + 1));
      elsif not v_owner then
        perform app.notify(p_company_id, array[r.owner_user_id], 'record_modified', 'Modificaron tu solicitud ' || r.folio,
          null, v_id, 'modified:' || v_id || ':' || (r.version + 1));
      end if;
    end if;
  end if;

  if p_submit and not v_reset then
    select * into r from public.records where id = v_id;
    if r.owner_user_id <> p_actor or r.status not in ('draft', 'returned') then
      perform app.raise_error('forbidden', 'Solo quien creó el registro puede enviarlo');
    end if;
    if r.status = 'returned' then
      update public.records set revision = revision + 1 where id = v_id;
      perform app.record_event(p_company_id, v_id, 'resubmitted', 'Se reenvió después de correcciones');
    else
      perform app.record_event(p_company_id, v_id, 'submitted', 'Se envió a revisión');
    end if;
    perform app.start_review(v_id);
  end if;

  return (select jsonb_build_object('id', id, 'folio', folio, 'status', status, 'version', version) from public.records where id = v_id);
end;
$$;

create or replace function app.record_actions(p_record_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_rights jsonb;
  v_actions text[] := '{}';
  v_owner boolean;
begin
  select * into r from public.records where id = p_record_id;
  if r.id is null or not app.can_view_record(p_record_id) then
    return v_actions;
  end if;
  if r.deleted_at is not null then
    if app.has_permission(r.company_id, 'responses.restore', 'company') then v_actions := array_append(v_actions, 'restore'); end if;
    return v_actions;
  end if;
  v_rights := app.form_rights(r.company_id, r.form_id);
  v_owner := r.owner_user_id = auth.uid();
  if (v_owner and r.status in ('draft', 'returned')) or ((v_rights ->> 'edit')::boolean and r.status <> 'cancelled') then
    v_actions := array_append(v_actions, 'edit');
  end if;
  if v_owner and r.status in ('draft', 'returned') then v_actions := array_append(v_actions, 'submit'); end if;
  if app.is_record_approver(p_record_id) then v_actions := v_actions || array['approve', 'reject', 'return']; end if;
  if v_owner and r.status in ('draft', 'in_review', 'returned') then v_actions := array_append(v_actions, 'cancel'); end if;
  if app.has_permission(r.company_id, 'responses.delete', 'company') then v_actions := array_append(v_actions, 'delete'); end if;
  if app.has_permission(r.company_id, 'responses.change_status', 'company') then v_actions := array_append(v_actions, 'change_status'); end if;
  v_actions := array_append(v_actions, 'comment');
  if (v_rights ->> 'export')::boolean or v_owner then v_actions := array_append(v_actions, 'export'); end if;
  return v_actions;
end;
$$;

-- Edición rápida de un campo "Estado personalizado": cambia solo ese valor,
-- conserva el estado y las aprobaciones, y queda en el historial.
create or replace function public.svc_set_record_field(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_field_key text, p_value text, p_expected_version int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_schema jsonb;
  v_field jsonb;
  v_old jsonb;
begin
  perform app.act_as(p_actor);
  select * into r from public.records where id = p_record_id and company_id = p_company_id for update;
  if r.id is null or r.deleted_at is not null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  if r.version <> p_expected_version then
    perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
  end if;
  if not ('edit' = any (app.record_actions(p_record_id))) then
    perform app.raise_error('forbidden', 'No puedes editar este registro en su estado actual');
  end if;
  select schema into v_schema from public.form_versions where id = r.form_version_id;
  if p_field_key = any (app.hidden_keys(p_company_id, r.form_id, v_schema)) then
    perform app.raise_error('forbidden', 'No tienes permiso para editar este campo');
  end if;
  select fld into v_field
  from jsonb_array_elements(v_schema -> 'sections') sec, jsonb_array_elements(sec -> 'fields') fld
  where fld ->> 'key' = p_field_key limit 1;
  if v_field is null or v_field ->> 'type' <> 'status_select' then
    perform app.raise_error('invalid', 'Este campo no admite edición rápida');
  end if;
  if p_value is not null and not exists (select 1 from jsonb_array_elements(v_field -> 'options') o where o ->> 'value' = p_value) then
    perform app.raise_error('invalid', 'Selecciona una opción válida');
  end if;
  v_old := r.data -> p_field_key;
  if v_old is not distinct from to_jsonb(p_value) or (v_old is null and p_value is null) then
    return jsonb_build_object('id', r.id, 'folio', r.folio, 'status', r.status, 'version', r.version);
  end if;
  update public.records
     set data = case when p_value is null then data - p_field_key else jsonb_set(data, array[p_field_key], to_jsonb(p_value)) end,
         updated_by = p_actor, version = version + 1
   where id = p_record_id;
  perform app.record_event(p_company_id, p_record_id, 'field_updated', 'Se actualizó «' || (v_field ->> 'label') || '»', null,
    jsonb_build_object('campos', jsonb_build_array(p_field_key),
      'valores', jsonb_build_object(p_field_key, jsonb_build_object('antes', v_old, 'despues', to_jsonb(p_value)))));
  return (select jsonb_build_object('id', id, 'folio', folio, 'status', status, 'version', version) from public.records where id = p_record_id);
end;
$$;

revoke all on function public.svc_set_record_field(uuid, uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.svc_set_record_field(uuid, uuid, uuid, text, text, int) to service_role;
revoke all on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.svc_admin_set_record_status(uuid, uuid, uuid, text, int, text) to service_role;
revoke all on function public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean) from public, anon, authenticated;
grant execute on function public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean) to service_role;
revoke execute on function app.users_with_permission(uuid, text, text) from public, anon, authenticated;
revoke execute on function app.seed_operativo_role(uuid) from public, anon, authenticated;
revoke execute on function app.after_company_insert_roles() from public, anon, authenticated;

drop trigger if exists companies_seed_operativo on public.companies;
create trigger companies_seed_operativo after insert on public.companies
  for each row execute function app.after_company_insert_roles();

commit;
