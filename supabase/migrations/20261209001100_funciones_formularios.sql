-- =====================================================================
-- IKARIS-SAAS · Migración 0011 · Lógica de formularios, registros y aprobaciones
--
-- Regla de seguridad del Bloque 2:
--  * LECTURAS: funciones para "authenticated" que filtran por permisos del
--    formulario, alcance y campos sensibles.
--  * ESCRITURAS: funciones "svc_*" ejecutables SOLO con la clave secreta
--    (la API). La API valida los datos con el motor compartido y luego
--    llama la función indicando el usuario verificado (p_actor). La función
--    adopta la identidad de ese usuario y vuelve a comprobar TODOS los
--    permisos en la base de datos. Así nadie puede guardar datos sin
--    validar llamando a Supabase directamente.
-- =====================================================================

-- La API (service_role) actúa como el usuario verificado durante la transacción.
create or replace function app.act_as(p_actor uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  if p_actor is null or not exists (select 1 from public.profiles where id = p_actor and status = 'active') then
    perform app.raise_error('forbidden', 'Usuario no válido');
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', p_actor, 'role', 'authenticated')::text, true);
end;
$$;

create or replace function app.next_folio(p_company_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next int;
  v_prefix text;
begin
  insert into public.folio_counters (company_id, last_value) values (p_company_id, 1)
  on conflict (company_id) do update set last_value = public.folio_counters.last_value + 1
  returning last_value into v_next;
  select folio_prefix into v_prefix from public.companies where id = p_company_id;
  return v_prefix || '-' || lpad(v_next::text, greatest(4, length(v_next::text)), '0');
end;
$$;

create or replace function app.eval_condition(p_cond jsonb, p_data jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_actual jsonb;
  v_text text;
  v_value text;
  v_a numeric;
  v_b numeric;
begin
  if p_cond is null or jsonb_typeof(p_cond) <> 'object' then
    return true;
  end if;
  v_actual := p_data -> (p_cond ->> 'field');
  v_value := p_cond ->> 'value';
  if jsonb_typeof(v_actual) = 'array' then
    if p_cond ->> 'op' = 'eq' then return v_actual ? v_value; end if;
    if p_cond ->> 'op' = 'neq' then return not (v_actual ? v_value); end if;
    return false;
  end if;
  v_text := p_data ->> (p_cond ->> 'field');
  case p_cond ->> 'op'
    when 'eq' then return coalesce(v_text, '') = coalesce(v_value, '');
    when 'neq' then return coalesce(v_text, '') <> coalesce(v_value, '');
    when 'filled' then return coalesce(v_text, '') <> '';
    when 'empty' then return coalesce(v_text, '') = '';
    else
      if v_text !~ '^-?\d+(\.\d+)?$' or v_value !~ '^-?\d+(\.\d+)?$' then
        return false;
      end if;
      v_a := v_text::numeric;
      v_b := v_value::numeric;
      return case p_cond ->> 'op'
        when 'gt' then v_a > v_b when 'gte' then v_a >= v_b
        when 'lt' then v_a < v_b when 'lte' then v_a <= v_b else false end;
  end case;
end;
$$;

-- Pasos que aplican a una respuesta según las condiciones (ej. monto > 10,000).
create or replace function app.applicable_steps(p_workflow jsonb, p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(s order by ord), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_workflow -> 'steps', '[]'::jsonb)) with ordinality as t(s, ord)
  where app.eval_condition(s -> 'condition', p_data);
$$;

-- Usuarios que pueden aprobar un paso.
create or replace function app.step_approver_user_ids(p_company_id uuid, p_step jsonb, p_department_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct m.user_id
  from public.company_members m
  join public.profiles p on p.id = m.user_id and p.status = 'active'
  where m.company_id = p_company_id and m.status = 'active'
    and (
      (p_step -> 'approver' ->> 'type' = 'member' and m.id::text = p_step -> 'approver' ->> 'id')
      or (p_step -> 'approver' ->> 'type' in ('role', 'role_in_department')
          and exists (select 1 from public.member_roles mr
                      where mr.member_id = m.id and mr.role_id::text = p_step -> 'approver' ->> 'id')
          and (p_step -> 'approver' ->> 'type' = 'role' or m.department_id = p_department_id))
    );
$$;

create or replace function app.step_approver_label(p_company_id uuid, p_step jsonb)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_step -> 'approver' ->> 'type'
    when 'member' then coalesce((select nullif(pr.full_name, '') from public.company_members m join public.profiles pr on pr.id = m.user_id
                                 where m.company_id = p_company_id and m.id::text = p_step -> 'approver' ->> 'id'), 'Persona no disponible')
    when 'role' then coalesce((select r.name from public.roles r where r.company_id = p_company_id and r.id::text = p_step -> 'approver' ->> 'id'), 'Rol no disponible')
    else coalesce((select r.name from public.roles r where r.company_id = p_company_id and r.id::text = p_step -> 'approver' ->> 'id'), 'Rol no disponible') || ' del departamento'
  end;
$$;

create or replace function app.is_record_approver(p_record_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  select company_id, status, steps, current_step, department_id, owner_user_id into r
  from public.records where id = p_record_id and deleted_at is null;
  if r.status is distinct from 'in_review' or r.current_step is null then
    return false;
  end if;
  if app.is_platform_admin() then
    return true;
  end if;
  if r.owner_user_id = auth.uid() then
    return false; -- nadie aprueba su propia solicitud
  end if;
  return auth.uid() in (select app.step_approver_user_ids(r.company_id, r.steps -> r.current_step, r.department_id));
end;
$$;

-- ¿El usuario actual puede ver este registro?
create or replace function app.can_view_record(p_record_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_rights jsonb;
  v_dept uuid;
begin
  select company_id, form_id, owner_user_id, department_id, status, deleted_at into r
  from public.records where id = p_record_id;
  if r.company_id is null or not app.is_member(r.company_id) then
    return false;
  end if;
  if r.owner_user_id = auth.uid() then
    return true;
  end if;
  if r.status = 'draft' then
    return false; -- los borradores son privados
  end if;
  if r.deleted_at is not null then
    return app.has_permission(r.company_id, 'responses.restore', 'company');
  end if;
  if app.is_record_approver(p_record_id)
     or exists (select 1 from public.record_approvals a where a.record_id = p_record_id and a.actor_id = auth.uid()) then
    return true;
  end if;
  v_rights := app.form_rights(r.company_id, r.form_id);
  if v_rights ->> 'view' = 'company' then
    return true;
  end if;
  if v_rights ->> 'view' = 'department' then
    select department_id into v_dept from public.company_members where id = app.current_member_id(r.company_id);
    return v_dept is not null and v_dept = r.department_id;
  end if;
  return false;
end;
$$;

-- Claves de campos sensibles que el usuario actual NO puede ver.
create or replace function app.hidden_keys(p_company_id uuid, p_form_id uuid, p_schema jsonb)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when (app.form_rights(p_company_id, p_form_id) ->> 'sensitive')::boolean then '{}'::text[]
  else coalesce((
    select array_agg(f ->> 'key')
    from jsonb_array_elements(coalesce(p_schema -> 'sections', '[]'::jsonb)) s,
         jsonb_array_elements(coalesce(s -> 'fields', '[]'::jsonb)) f
    where coalesce((f ->> 'sensitive')::boolean, false)), '{}'::text[])
  end;
$$;

-- Esquema sin los campos ocultos para el usuario.
create or replace function app.visible_schema(p_schema jsonb, p_hidden text[])
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('sections', coalesce(jsonb_agg(
    s || jsonb_build_object('fields', coalesce((
      select jsonb_agg(f order by o) from jsonb_array_elements(s -> 'fields') with ordinality as x(f, o)
      where not ((f ->> 'key') = any (p_hidden))), '[]'::jsonb))
    order by so), '[]'::jsonb))
  from jsonb_array_elements(coalesce(p_schema -> 'sections', '[]'::jsonb)) with ordinality as t(s, so);
$$;

create or replace function app.notify(
  p_company_id uuid, p_user_ids uuid[], p_type text, p_title text, p_body text, p_record_id uuid, p_dedupe text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (company_id, user_id, type, title, body, record_id, dedupe_key)
  select distinct p_company_id, u, p_type, p_title, p_body, p_record_id, p_dedupe || ':' || u::text
  from unnest(p_user_ids) as u
  where u is not null and u is distinct from auth.uid()
  on conflict (user_id, dedupe_key) do nothing;
$$;

create or replace function app.record_event(p_company_id uuid, p_record_id uuid, p_type text, p_summary text, p_comment text default null, p_changes jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.record_events (company_id, record_id, actor_id, type, summary, comment, changes)
  values (p_company_id, p_record_id, auth.uid(), p_type, p_summary, p_comment, coalesce(p_changes, '{}'::jsonb));
$$;

-- Inicia (o reinicia) la revisión: calcula pasos y notifica al primer aprobador.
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
    update public.records set status = 'approved', steps = v_steps, current_step = null, step_started_at = null,
           submitted_at = now(), decided_at = now()
     where id = p_record_id;
    perform app.record_event(r.company_id, p_record_id, 'approved', 'Aprobada automáticamente (el formulario no tiene pasos de aprobación aplicables)');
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

-- Acciones disponibles para el usuario actual (las muestra la interfaz; cada acción se vuelve a validar).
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
  v_actions := array_append(v_actions, 'comment');
  if (v_rights ->> 'export')::boolean or v_owner then v_actions := array_append(v_actions, 'export'); end if;
  return v_actions;
end;
$$;

-- =====================================================================
-- LECTURAS (authenticated)
-- =====================================================================

create or replace function public.list_forms(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.name)
    from (
      select f.name, jsonb_build_object(
        'id', f.id, 'code', f.code, 'name', f.name, 'description', f.description, 'category', f.category,
        'status', f.status, 'hasUnpublishedChanges', f.has_unpublished_changes,
        'version', (select v.version from public.form_versions v where v.id = f.current_version_id),
        'rights', app.form_rights(p_company_id, f.id),
        'updatedAt', f.updated_at
      ) as j, app.form_rights(p_company_id, f.id) as rights, f.status
      from public.forms f where f.company_id = p_company_id
    ) x
    where (x.rights ->> 'manage')::boolean
       or (x.status = 'published' and ((x.rights ->> 'respond')::boolean or x.rights ->> 'view' <> 'none'))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_form(p_company_id uuid, p_form_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f record;
  v_rights jsonb;
  v_manage boolean;
  v_version record;
begin
  select * into f from public.forms where id = p_form_id and company_id = p_company_id;
  v_rights := app.form_rights(p_company_id, p_form_id);
  v_manage := coalesce((v_rights ->> 'manage')::boolean, false);
  if f.id is null or not (v_manage or (f.status = 'published' and ((v_rights ->> 'respond')::boolean or v_rights ->> 'view' <> 'none'))) then
    perform app.raise_error('not_found', 'El formulario no existe o no tienes acceso');
  end if;
  select * into v_version from public.form_versions where id = f.current_version_id;
  return jsonb_build_object(
    'id', f.id, 'code', f.code, 'name', f.name, 'description', f.description, 'category', f.category,
    'status', f.status, 'hasUnpublishedChanges', f.has_unpublished_changes, 'rights', v_rights,
    'currentVersion', case when v_version.id is null then null else jsonb_build_object(
        'id', v_version.id, 'version', v_version.version,
        'schema', app.visible_schema(v_version.schema, app.hidden_keys(p_company_id, p_form_id, v_version.schema)),
        'workflow', v_version.workflow, 'publishedAt', v_version.published_at) end,
    'draft', case when v_manage then jsonb_build_object('schema', f.draft_schema, 'workflow', f.draft_workflow) else null end,
    'access', case when v_manage then coalesce((
        select jsonb_agg(jsonb_build_object(
          'principalType', a.principal_type, 'principalId', a.principal_id,
          'principalName', case a.principal_type
             when 'role' then (select r.name from public.roles r where r.id = a.principal_id)
             when 'department' then (select d.name from public.departments d where d.id = a.principal_id)
             else (select coalesce(nullif(p.full_name, ''), p.email::text) from public.company_members m join public.profiles p on p.id = m.user_id where m.id = a.principal_id) end,
          'canRespond', a.can_respond, 'viewScope', a.view_scope, 'canEdit', a.can_edit,
          'canExport', a.can_export, 'canViewSensitive', a.can_view_sensitive) order by a.principal_type, a.principal_id)
        from public.form_access a where a.form_id = f.id), '[]'::jsonb) else null end,
    'versions', case when v_manage then coalesce((
        select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'publishedAt', v.published_at,
               'records', (select count(*) from public.records r where r.form_version_id = v.id)) order by v.version desc)
        from public.form_versions v where v.form_id = f.id), '[]'::jsonb) else null end
  );
end;
$$;

-- Opciones para campos de relación (miembros, departamentos o registros de otro formulario).
create or replace function public.relation_options(p_company_id uuid, p_target text, p_form_id uuid default null, p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  if p_target = 'member' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'label', coalesce(nullif(p.full_name, ''), p.email::text)) order by p.full_name)
      from public.company_members m join public.profiles p on p.id = m.user_id
      where m.company_id = p_company_id and m.status = 'active'
        and (v_search is null or p.full_name ilike '%' || v_search || '%' or p.email::text ilike '%' || v_search || '%')), '[]'::jsonb);
  elsif p_target = 'department' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.name) order by d.name)
      from public.departments d where d.company_id = p_company_id and d.is_active
        and (v_search is null or d.name ilike '%' || v_search || '%')), '[]'::jsonb);
  elsif p_target = 'record' then
    -- Solo registros aprobados del formulario relacionado que el usuario puede ver.
    return coalesce((select jsonb_agg(x.j) from (
      select jsonb_build_object('id', r.id, 'label', r.folio || coalesce(' · ' || (
          select r.data ->> (f ->> 'key') from public.form_versions v,
                 jsonb_array_elements(v.schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
          where v.id = r.form_version_id and f ->> 'type' in ('text') and not coalesce((f ->> 'sensitive')::boolean, false)
          limit 1), '')) as j
      from public.records r
      where r.company_id = p_company_id and r.form_id = p_form_id and r.deleted_at is null and r.status = 'approved'
        and (v_search is null or r.folio ilike '%' || v_search || '%' or r.data::text ilike '%' || v_search || '%')
        and app.can_view_record(r.id)
      order by r.created_at desc limit 50) x), '[]'::jsonb);
  end if;
  perform app.raise_error('invalid', 'Tipo de relación no válido');
  return null;
end;
$$;

-- Tabla de respuestas: búsqueda, filtros, orden y paginación en el servidor.
create or replace function public.list_records(p_company_id uuid, p_form_id uuid, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rights jsonb := app.form_rights(p_company_id, p_form_id);
  v_view text := v_rights ->> 'view';
  v_me uuid := auth.uid();
  v_dept uuid;
  v_restore boolean := app.has_permission(p_company_id, 'responses.restore', 'company');
  v_schema jsonb;
  v_hidden text[];
  v_size int := least(greatest(coalesce((p_params ->> 'pageSize')::int, 20), 1), 1000);
  v_page int := greatest(coalesce((p_params ->> 'page')::int, 1), 1);
  v_where text;
  v_order text;
  v_sort text := coalesce(p_params -> 'sort' ->> 'field', 'created_at');
  v_dir text := case when lower(coalesce(p_params -> 'sort' ->> 'dir', 'desc')) = 'asc' then 'asc' else 'desc' end;
  v_filter jsonb;
  v_items jsonb;
  v_total int;
  v_counts jsonb;
begin
  if not app.is_member(p_company_id) or not exists (select 1 from public.forms where id = p_form_id and company_id = p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a este formulario');
  end if;
  if v_size > 100 and not ((v_rights ->> 'export')::boolean) then
    v_size := 100;
  end if;
  select department_id into v_dept from public.company_members where id = app.current_member_id(p_company_id);
  select v.schema into v_schema from public.forms f join public.form_versions v on v.id = f.current_version_id where f.id = p_form_id;
  v_hidden := app.hidden_keys(p_company_id, p_form_id, coalesce(v_schema, '{}'::jsonb));

  -- Visibilidad (equivalente a app.can_view_record, calculada una vez por consulta)
  v_where := format($w$ r.company_id = %L and r.form_id = %L
    and (r.owner_user_id = %L or (r.status <> 'draft' and (
          %L = 'company'
          or (%L = 'department' and r.department_id is not distinct from %L and %L is not null)
          or exists (select 1 from public.record_approvals a where a.record_id = r.id and a.actor_id = %L)
          or app.is_record_approver(r.id)))) $w$,
    p_company_id, p_form_id, v_me, v_view, v_view, v_dept, v_dept, v_me);

  if coalesce((p_params ->> 'deleted')::boolean, false) and v_restore then
    v_where := v_where || ' and r.deleted_at is not null';
  else
    v_where := v_where || ' and r.deleted_at is null';
  end if;

  if nullif(p_params ->> 'search', '') is not null then
    v_where := v_where || format(' and (r.folio ilike %1$L or r.data::text ilike %1$L or exists (select 1 from public.profiles op where op.id = r.owner_user_id and op.full_name ilike %1$L))',
      '%' || replace(replace(p_params ->> 'search', '%', '\%'), '_', '\_') || '%');
  end if;
  if nullif(p_params ->> 'owner', '') is not null then
    v_where := v_where || format(' and r.owner_user_id::text = %L', p_params ->> 'owner');
  end if;
  if nullif(p_params ->> 'from', '') is not null then
    v_where := v_where || format(' and coalesce(r.submitted_at, r.created_at) >= %L::date', p_params ->> 'from');
  end if;
  if nullif(p_params ->> 'to', '') is not null then
    v_where := v_where || format(' and coalesce(r.submitted_at, r.created_at) < (%L::date + 1)', p_params ->> 'to');
  end if;
  if coalesce((p_params ->> 'mine')::boolean, false) then
    v_where := v_where || ' and app.is_record_approver(r.id)';
  end if;
  if jsonb_typeof(p_params -> 'ids') = 'array' then
    v_where := v_where || format(' and r.id::text in (select jsonb_array_elements_text(%L::jsonb))', p_params -> 'ids');
  end if;
  for v_filter in select * from jsonb_array_elements(coalesce(p_params -> 'filters', '[]'::jsonb)) loop
    continue when (v_filter ->> 'field') !~ '^[a-z][a-z0-9_]{0,39}$' or (v_filter ->> 'field') = any (v_hidden);
    case v_filter ->> 'op'
      when 'eq' then v_where := v_where || format(' and (r.data ->> %L = %L or (jsonb_typeof(r.data -> %L) = ''array'' and r.data -> %L ? %L))',
                    v_filter ->> 'field', v_filter ->> 'value', v_filter ->> 'field', v_filter ->> 'field', v_filter ->> 'value');
      when 'contains' then v_where := v_where || format(' and r.data ->> %L ilike %L', v_filter ->> 'field', '%' || (v_filter ->> 'value') || '%');
      when 'gte' then v_where := v_where || format(' and (case when r.data ->> %1$L ~ ''^-?\d+(\.\d+)?$'' then (r.data ->> %1$L)::numeric end) >= %2$L::numeric', v_filter ->> 'field', v_filter ->> 'value');
      when 'lte' then v_where := v_where || format(' and (case when r.data ->> %1$L ~ ''^-?\d+(\.\d+)?$'' then (r.data ->> %1$L)::numeric end) <= %2$L::numeric', v_filter ->> 'field', v_filter ->> 'value');
      else null;
    end case;
  end loop;

  -- Conteos por estado (para las pestañas), sin aplicar el filtro de estado
  execute format('select coalesce(jsonb_object_agg(status, n), ''{}''::jsonb) from (select r.status, count(*) n from public.records r where %s group by r.status) c', v_where)
    into v_counts;

  if nullif(p_params ->> 'status', '') is not null then
    v_where := v_where || format(' and r.status = %L', p_params ->> 'status');
  end if;

  v_order := case
    when v_sort in ('folio', 'created_at', 'submitted_at', 'updated_at', 'status') then format('r.%I %s nulls last', v_sort, v_dir)
    when v_sort ~ '^data\.[a-z][a-z0-9_]{0,39}$' and not (substr(v_sort, 6) = any (v_hidden)) then
      format('(case when r.data ->> %1$L ~ ''^-?\d+(\.\d+)?$'' then (r.data ->> %1$L)::numeric end) %2$s nulls last, r.data ->> %1$L %2$s nulls last', substr(v_sort, 6), v_dir)
    else 'r.created_at desc' end || ', r.id';

  execute format('select count(*) from public.records r where %s', v_where) into v_total;

  execute format($q$
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'folio', r.folio, 'status', r.status, 'data', r.data - %L::text[],
      'ownerUserId', r.owner_user_id,
      'ownerName', coalesce(nullif(op.full_name, ''), op.email::text),
      'departmentName', d.name,
      'currentStepName', case when r.status = 'in_review' then r.steps -> r.current_step ->> 'name' end,
      'assignees', case when r.status = 'in_review' then (
          select string_agg(coalesce(nullif(ap.full_name, ''), ap.email::text), ', ')
          from public.profiles ap where ap.id in (select app.step_approver_user_ids(r.company_id, r.steps -> r.current_step, r.department_id))) end,
      'revision', r.revision, 'version', r.version, 'formVersionId', r.form_version_id,
      'createdAt', r.created_at, 'submittedAt', r.submitted_at, 'updatedAt', r.updated_at, 'decidedAt', r.decided_at,
      'deletedAt', r.deleted_at
    ) order by ord), '[]'::jsonb)
    from (
      select r.*, row_number() over (order by %s) as ord
      from public.records r where %s
      order by %s limit %s offset %s
    ) r
    left join public.profiles op on op.id = r.owner_user_id
    left join public.departments d on d.id = r.department_id
  $q$, v_hidden, v_order, v_where, v_order, v_size, (v_page - 1) * v_size) into v_items;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size,
                            'counts', v_counts, 'hiddenKeys', to_jsonb(v_hidden), 'rights', v_rights);
end;
$$;

create or replace function public.get_record(p_company_id uuid, p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_version record;
  v_hidden text[];
  v_form record;
begin
  select * into r from public.records where id = p_record_id and company_id = p_company_id;
  if r.id is null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  select * into v_version from public.form_versions where id = r.form_version_id;
  select id, name, code into v_form from public.forms where id = r.form_id;
  v_hidden := app.hidden_keys(p_company_id, r.form_id, v_version.schema);

  return jsonb_build_object(
    'id', r.id, 'folio', r.folio, 'status', r.status, 'revision', r.revision, 'version', r.version,
    'form', jsonb_build_object('id', v_form.id, 'name', v_form.name, 'code', v_form.code),
    'formVersion', jsonb_build_object('id', v_version.id, 'version', v_version.version,
                                      'schema', app.visible_schema(v_version.schema, v_hidden)),
    'data', r.data - v_hidden,
    'hiddenKeys', to_jsonb(v_hidden),
    'owner', (select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email::text), 'email', p.email) from public.profiles p where p.id = r.owner_user_id),
    'department', (select jsonb_build_object('id', d.id, 'name', d.name) from public.departments d where d.id = r.department_id),
    'createdBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = r.created_by),
    'updatedBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = r.updated_by),
    'createdAt', r.created_at, 'updatedAt', r.updated_at, 'submittedAt', r.submitted_at, 'decidedAt', r.decided_at,
    'deletedAt', r.deleted_at, 'deleteReason', r.delete_reason,
    'currentStep', r.current_step,
    'steps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s ->> 'id', 'name', s ->> 'name', 'approverLabel', app.step_approver_label(p_company_id, s),
        'dueHours', s -> 'dueHours',
        'state', case
           when a.decision is not null then a.decision
           when r.status = 'in_review' and r.current_step = (o - 1) then 'current'
           else 'pending' end,
        'decidedBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = a.actor_id),
        'decidedAt', a.created_at, 'comment', a.comment,
        'assignees', case when r.status = 'in_review' and r.current_step = (o - 1) then (
            select coalesce(jsonb_agg(coalesce(nullif(p.full_name, ''), p.email::text)), '[]'::jsonb)
            from public.profiles p where p.id in (select app.step_approver_user_ids(p_company_id, s, r.department_id))) end,
        'dueAt', case when r.status = 'in_review' and r.current_step = (o - 1) and (s ->> 'dueHours') is not null
                      then r.step_started_at + make_interval(hours => (s ->> 'dueHours')::int) end
      ) order by o)
      from jsonb_array_elements(r.steps) with ordinality as t(s, o)
      left join public.record_approvals a on a.record_id = r.id and a.revision = r.revision and a.step_id = s ->> 'id'), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'type', e.type, 'summary', e.summary, 'comment', e.comment,
               'changes', e.changes, 'actorName', coalesce(nullif(p.full_name, ''), p.email::text, 'Sistema'), 'createdAt', e.created_at) order by e.created_at, e.id)
      from public.record_events e left join public.profiles p on p.id = e.actor_id where e.record_id = r.id), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'authorName', coalesce(nullif(p.full_name, ''), p.email::text),
               'authorId', c.author_id, 'createdAt', c.created_at) order by c.created_at)
      from public.record_comments c left join public.profiles p on p.id = c.author_id where c.record_id = r.id), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'fieldKey', f.field_key, 'fileName', f.file_name, 'mimeType', f.mime_type,
               'sizeBytes', f.size_bytes, 'createdAt', f.created_at) order by f.created_at)
      from public.record_files f where f.record_id = r.id and f.deleted_at is null and not (f.field_key = any (v_hidden))), '[]'::jsonb),
    'actions', to_jsonb(app.record_actions(p_record_id)),
    'rights', app.form_rights(p_company_id, r.form_id)
  );
end;
$$;

-- Bandeja "Pendientes de mi aprobación" (todas las formas de la empresa).
create or replace function public.list_my_pending(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'folio', r.folio, 'formId', r.form_id, 'formName', f.name, 'status', r.status,
      'stepName', r.steps -> r.current_step ->> 'name',
      'ownerName', coalesce(nullif(p.full_name, ''), p.email::text),
      'submittedAt', r.submitted_at,
      'dueAt', case when (r.steps -> r.current_step ->> 'dueHours') is not null
                    then r.step_started_at + make_interval(hours => (r.steps -> r.current_step ->> 'dueHours')::int) end
    ) order by r.submitted_at)
    from public.records r
    join public.forms f on f.id = r.form_id
    join public.profiles p on p.id = r.owner_user_id
    where r.company_id = p_company_id and r.status = 'in_review' and r.deleted_at is null
      and app.is_record_approver(r.id)), '[]'::jsonb);
end;
$$;

-- Indicadores del tablero (solo registros que el usuario puede ver).
create or replace function public.dashboard_stats(p_company_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  if p_to < p_from or p_to - p_from > 366 then
    perform app.raise_error('invalid', 'Periodo no válido (máximo un año)');
  end if;
  with visible as materialized (
    select r.id, r.form_id, r.status, r.submitted_at, r.decided_at
    from public.records r
    where r.company_id = p_company_id and r.deleted_at is null and r.status <> 'draft'
      and r.submitted_at >= p_from and r.submitted_at < p_to + 1
      and app.can_view_record(r.id)
  )
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'received', (select count(*) from visible),
    'approved', (select count(*) from visible where status = 'approved'),
    'inReview', (select count(*) from visible where status = 'in_review'),
    'rejected', (select count(*) from visible where status = 'rejected'),
    'returned', (select count(*) from visible where status = 'returned'),
    'avgDecisionHours', (select round((avg(extract(epoch from (decided_at - submitted_at))) / 3600)::numeric, 1)
                         from visible where status in ('approved', 'rejected') and decided_at is not null),
    'byDay', (select coalesce(jsonb_agg(jsonb_build_object('date', d::date,
                  'received', (select count(*) from visible t where t.submitted_at::date = d::date),
                  'approved', (select count(*) from visible t where t.status = 'approved' and t.decided_at::date = d::date)) order by d), '[]'::jsonb)
              from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d),
    'byForm', (select coalesce(jsonb_agg(jsonb_build_object('formId', t.form_id, 'name', f.name, 'count', t.n) order by t.n desc), '[]'::jsonb)
               from (select form_id, count(*) n from visible group by form_id) t join public.forms f on f.id = t.form_id)
  ) into v_result;
  return v_result || jsonb_build_object(
    'myPending', (select count(*) from public.records r where r.company_id = p_company_id and r.status = 'in_review'
                  and r.deleted_at is null and app.is_record_approver(r.id)));
end;
$$;

-- Notificaciones del usuario actual
create or replace function public.list_my_notifications(p_company_id uuid, p_unread_only boolean default false, p_limit int default 30)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.notifications n where n.user_id = auth.uid() and n.company_id = p_company_id and n.read_at is null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'type', n.type, 'title', n.title, 'body', n.body,
                 'recordId', n.record_id, 'readAt', n.read_at, 'createdAt', n.created_at) order by n.created_at desc)
              from (select * from public.notifications n where n.user_id = auth.uid() and n.company_id = p_company_id
                      and (not p_unread_only or n.read_at is null)
                    order by n.created_at desc limit least(greatest(p_limit, 1), 100)) n), '[]'::jsonb));
$$;

create or replace function public.mark_notifications_read(p_company_id uuid, p_ids uuid[] default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications set read_at = now()
  where user_id = auth.uid() and company_id = p_company_id and read_at is null
    and (p_ids is null or id = any (p_ids));
$$;

-- Vistas guardadas (propias)
create or replace function public.list_saved_views(p_company_id uuid, p_form_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'config', v.config) order by v.name), '[]'::jsonb)
  from public.saved_views v where v.user_id = auth.uid() and v.company_id = p_company_id and v.form_id = p_form_id;
$$;

create or replace function public.save_saved_view(p_company_id uuid, p_form_id uuid, p_name text, p_config jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_member(p_company_id) or app.form_rights(p_company_id, p_form_id) ->> 'view' = 'none' then
    perform app.raise_error('forbidden', 'No tienes acceso a este formulario');
  end if;
  if jsonb_typeof(p_config) <> 'object' or length(p_config::text) > 8000 then
    perform app.raise_error('invalid', 'Configuración de vista no válida');
  end if;
  insert into public.saved_views (company_id, form_id, user_id, name, config)
  values (p_company_id, p_form_id, auth.uid(), trim(p_name), p_config)
  on conflict (user_id, form_id, name) do update set config = excluded.config
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.delete_saved_view(p_view_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.saved_views where id = p_view_id and user_id = auth.uid();
$$;

-- =====================================================================
-- ESCRITURAS (solo la API con clave secreta, actuando como el usuario)
-- =====================================================================

create or replace function public.svc_save_form(
  p_actor uuid, p_company_id uuid, p_form_id uuid, p_code text, p_name text, p_description text,
  p_category text, p_schema jsonb, p_workflow jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.act_as(p_actor);
  if p_form_id is null then
    perform app.require_permission(p_company_id, 'forms.create');
    insert into public.forms (company_id, code, name, description, category, draft_schema, draft_workflow, created_by, updated_by)
    values (p_company_id, upper(trim(p_code)), trim(p_name), nullif(trim(p_description), ''), nullif(trim(p_category), ''),
            p_schema, p_workflow, p_actor, p_actor)
    returning id into v_id;
    perform app.seed_form_access(p_company_id, v_id);
    perform app.audit(p_company_id, 'form.created', 'form', v_id, 'Se creó el formulario ' || trim(p_name), '{}'::jsonb);
  else
    perform app.require_permission(p_company_id, 'forms.edit');
    update public.forms
       set name = trim(p_name), description = nullif(trim(p_description), ''), category = nullif(trim(p_category), ''),
           draft_schema = p_schema, draft_workflow = p_workflow, has_unpublished_changes = true, updated_by = p_actor
     where id = p_form_id and company_id = p_company_id
    returning id into v_id;
    if v_id is null then
      perform app.raise_error('not_found', 'El formulario no existe');
    end if;
  end if;
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un formulario con esa clave');
    return null;
end;
$$;

create or replace function public.svc_publish_form(p_actor uuid, p_company_id uuid, p_form_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_version int;
  v_version_id uuid;
begin
  perform app.act_as(p_actor);
  perform app.require_permission(p_company_id, 'forms.edit');
  select * into f from public.forms where id = p_form_id and company_id = p_company_id for update;
  if f.id is null then
    perform app.raise_error('not_found', 'El formulario no existe');
  end if;
  if jsonb_array_length(coalesce(f.draft_schema -> 'sections', '[]'::jsonb)) = 0 then
    perform app.raise_error('invalid', 'Agrega al menos una sección con campos antes de publicar');
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.form_versions where form_id = p_form_id;
  insert into public.form_versions (company_id, form_id, version, schema, workflow, published_by)
  values (p_company_id, p_form_id, v_version, f.draft_schema, f.draft_workflow, p_actor)
  returning id into v_version_id;
  update public.forms set current_version_id = v_version_id, status = 'published', has_unpublished_changes = false, updated_by = p_actor
   where id = p_form_id;
  perform app.audit(p_company_id, 'form.published', 'form', p_form_id,
    'Se publicó la versión ' || v_version || ' de ' || f.name, jsonb_build_object('version', v_version));
  return v_version;
end;
$$;

create or replace function public.svc_set_form_status(p_actor uuid, p_company_id uuid, p_form_id uuid, p_status text)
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
  if p_status not in ('published', 'archived') then
    perform app.raise_error('invalid', 'Estado no válido');
  end if;
  select * into f from public.forms where id = p_form_id and company_id = p_company_id for update;
  if f.id is null then
    perform app.raise_error('not_found', 'El formulario no existe');
  end if;
  if p_status = 'published' and f.current_version_id is null then
    perform app.raise_error('invalid', 'El formulario nunca se ha publicado');
  end if;
  update public.forms set status = p_status, updated_by = p_actor where id = p_form_id;
  perform app.audit(p_company_id, case when p_status = 'archived' then 'form.archived' else 'form.reactivated' end, 'form', p_form_id,
    case when p_status = 'archived' then 'Se desactivó el formulario ' else 'Se reactivó el formulario ' end || f.name, '{}'::jsonb);
end;
$$;

create or replace function public.svc_duplicate_form(p_actor uuid, p_company_id uuid, p_form_id uuid, p_code text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_id uuid;
begin
  perform app.act_as(p_actor);
  perform app.require_permission(p_company_id, 'forms.create');
  select * into f from public.forms where id = p_form_id and company_id = p_company_id;
  if f.id is null then
    perform app.raise_error('not_found', 'El formulario no existe');
  end if;
  insert into public.forms (company_id, code, name, description, category, draft_schema, draft_workflow, created_by, updated_by)
  values (p_company_id, upper(trim(p_code)), trim(p_name), f.description, f.category, f.draft_schema, f.draft_workflow, p_actor, p_actor)
  returning id into v_id;
  insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive)
  select company_id, v_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive
  from public.form_access where form_id = p_form_id;
  perform app.audit(p_company_id, 'form.duplicated', 'form', v_id, 'Se duplicó el formulario ' || f.name, jsonb_build_object('origen', p_form_id));
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un formulario con esa clave');
    return null;
end;
$$;

create or replace function public.svc_set_form_access(p_actor uuid, p_company_id uuid, p_form_id uuid, p_rules jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule jsonb;
begin
  perform app.act_as(p_actor);
  perform app.require_permission(p_company_id, 'forms.edit');
  if not exists (select 1 from public.forms where id = p_form_id and company_id = p_company_id) then
    perform app.raise_error('not_found', 'El formulario no existe');
  end if;
  delete from public.form_access where form_id = p_form_id;
  for v_rule in select * from jsonb_array_elements(p_rules) loop
    -- El principal debe pertenecer a la MISMA empresa.
    if not (
      (v_rule ->> 'principalType' = 'role' and exists (select 1 from public.roles where id = (v_rule ->> 'principalId')::uuid and company_id = p_company_id))
      or (v_rule ->> 'principalType' = 'department' and exists (select 1 from public.departments where id = (v_rule ->> 'principalId')::uuid and company_id = p_company_id))
      or (v_rule ->> 'principalType' = 'member' and exists (select 1 from public.company_members where id = (v_rule ->> 'principalId')::uuid and company_id = p_company_id))
    ) then
      perform app.raise_error('invalid', 'Hay un rol, departamento o persona que no pertenece a esta empresa');
    end if;
    insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive)
    values (p_company_id, p_form_id, v_rule ->> 'principalType', (v_rule ->> 'principalId')::uuid,
            coalesce((v_rule ->> 'canRespond')::boolean, false), coalesce(v_rule ->> 'viewScope', 'none'),
            coalesce((v_rule ->> 'canEdit')::boolean, false), coalesce((v_rule ->> 'canExport')::boolean, false),
            coalesce((v_rule ->> 'canViewSensitive')::boolean, false));
  end loop;
  perform app.audit(p_company_id, 'form.access_changed', 'form', p_form_id, 'Se actualizaron los permisos de un formulario',
    jsonb_build_object('reglas', jsonb_array_length(p_rules)));
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Hay reglas repetidas para el mismo rol, departamento o persona');
end;
$$;

-- Crear o actualizar una respuesta. p_data YA viene validada por la API con
-- el motor compartido (y con los campos ocultos preservados).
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
      if r.status in ('in_review', 'approved') then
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

create or replace function public.svc_add_comment(p_actor uuid, p_company_id uuid, p_record_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_id uuid;
begin
  perform app.act_as(p_actor);
  select * into r from public.records where id = p_record_id and company_id = p_company_id;
  if r.id is null or r.deleted_at is not null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  insert into public.record_comments (company_id, record_id, author_id, body) values (p_company_id, p_record_id, p_actor, trim(p_body))
  returning id into v_id;
  perform app.record_event(p_company_id, p_record_id, 'commented', 'Agregó un comentario');
  -- Notificar al dueño y a quienes atienden el paso actual (excepto al autor).
  perform app.notify(p_company_id,
    array[r.owner_user_id] || array(select app.step_approver_user_ids(p_company_id, r.steps -> r.current_step, r.department_id) where r.status = 'in_review'),
    'record_commented', 'Nuevo comentario en ' || r.folio, left(trim(p_body), 140), p_record_id, 'comment:' || v_id);
  return v_id;
end;
$$;

-- Archivos: la API sube el archivo a Storage y luego lo registra aquí.
create or replace function public.svc_register_file(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_field_key text, p_storage_path text,
  p_file_name text, p_mime_type text, p_size bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_id uuid;
begin
  perform app.act_as(p_actor);
  select * into r from public.records where id = p_record_id and company_id = p_company_id;
  if r.id is null or r.deleted_at is not null then
    perform app.raise_error('not_found', 'El registro no existe');
  end if;
  if not ('edit' = any (app.record_actions(p_record_id))) then
    perform app.raise_error('forbidden', 'No puedes adjuntar archivos a este registro');
  end if;
  if p_storage_path not like p_company_id::text || '/' || p_record_id::text || '/%' then
    perform app.raise_error('invalid', 'Ruta de archivo no válida');
  end if;
  insert into public.record_files (company_id, record_id, field_key, storage_path, file_name, mime_type, size_bytes, uploaded_by)
  values (p_company_id, p_record_id, p_field_key, p_storage_path, p_file_name, p_mime_type, p_size, p_actor)
  returning id into v_id;
  perform app.record_event(p_company_id, p_record_id, 'file_added', 'Adjuntó ' || p_file_name);
  return v_id;
end;
$$;

-- Devuelve la ruta del archivo si el usuario puede verlo (para emitir URL firmada).
create or replace function public.svc_file_for_download(p_actor uuid, p_company_id uuid, p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_hidden text[];
  v_schema jsonb;
begin
  perform app.act_as(p_actor);
  select rf.*, r.form_id, r.form_version_id into f
  from public.record_files rf join public.records r on r.id = rf.record_id
  where rf.id = p_file_id and rf.company_id = p_company_id and rf.deleted_at is null;
  if f.id is null or not app.can_view_record(f.record_id) then
    perform app.raise_error('not_found', 'El archivo no existe o no tienes acceso');
  end if;
  select schema into v_schema from public.form_versions where id = f.form_version_id;
  v_hidden := app.hidden_keys(p_company_id, f.form_id, v_schema);
  if f.field_key = any (v_hidden) then
    perform app.raise_error('not_found', 'El archivo no existe o no tienes acceso');
  end if;
  return jsonb_build_object('path', f.storage_path, 'fileName', f.file_name, 'mimeType', f.mime_type);
end;
$$;

create or replace function public.svc_remove_file(p_actor uuid, p_company_id uuid, p_file_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  perform app.act_as(p_actor);
  select * into f from public.record_files where id = p_file_id and company_id = p_company_id and deleted_at is null;
  if f.id is null or not ('edit' = any (app.record_actions(f.record_id))) then
    perform app.raise_error('forbidden', 'No puedes quitar este archivo');
  end if;
  update public.record_files set deleted_at = now() where id = p_file_id;
  perform app.record_event(p_company_id, f.record_id, 'file_removed', 'Quitó ' || f.file_name);
end;
$$;

-- Datos completos (incluye campos ocultos) para que la API conserve valores
-- que el usuario no ve al guardar una edición. Solo service_role.
create or replace function public.svc_record_raw(p_company_id uuid, p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  return (select jsonb_build_object('id', r.id, 'formId', r.form_id, 'formVersionId', r.form_version_id, 'data', r.data,
                 'schema', v.schema, 'status', r.status, 'version', r.version, 'ownerUserId', r.owner_user_id)
          from public.records r join public.form_versions v on v.id = r.form_version_id
          where r.id = p_record_id and r.company_id = p_company_id);
end;
$$;

-- Existencia de referencias dentro de la misma empresa (validación de relaciones).
create or replace function public.svc_check_relations(p_company_id uuid, p_refs jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  return coalesce((
    select jsonb_agg(x ->> 'key')
    from jsonb_array_elements(p_refs) x
    where not case x ->> 'target'
      when 'member' then exists (select 1 from public.company_members m where m.company_id = p_company_id and m.id::text = x ->> 'id')
      when 'department' then exists (select 1 from public.departments d where d.company_id = p_company_id and d.id::text = x ->> 'id')
      when 'record' then exists (select 1 from public.records r where r.company_id = p_company_id and r.id::text = x ->> 'id'
                                 and r.form_id::text = x ->> 'formId' and r.deleted_at is null)
      else false end), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.list_forms(uuid), public.get_form(uuid, uuid), public.relation_options(uuid, text, uuid, text),
  public.list_records(uuid, uuid, jsonb), public.get_record(uuid, uuid), public.list_my_pending(uuid),
  public.dashboard_stats(uuid, date, date), public.list_my_notifications(uuid, boolean, int),
  public.mark_notifications_read(uuid, uuid[]), public.list_saved_views(uuid, uuid),
  public.save_saved_view(uuid, uuid, text, jsonb), public.delete_saved_view(uuid)
to authenticated, service_role;

-- Escrituras: SOLO la API.
revoke execute on function
  public.svc_save_form(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb),
  public.svc_publish_form(uuid, uuid, uuid), public.svc_set_form_status(uuid, uuid, uuid, text),
  public.svc_duplicate_form(uuid, uuid, uuid, text, text), public.svc_set_form_access(uuid, uuid, uuid, jsonb),
  public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean),
  public.svc_transition(uuid, uuid, uuid, text, int, text), public.svc_add_comment(uuid, uuid, uuid, text),
  public.svc_register_file(uuid, uuid, uuid, text, text, text, text, bigint),
  public.svc_file_for_download(uuid, uuid, uuid), public.svc_remove_file(uuid, uuid, uuid),
  public.svc_record_raw(uuid, uuid), public.svc_check_relations(uuid, jsonb)
from authenticated;
grant execute on function
  public.svc_save_form(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb),
  public.svc_publish_form(uuid, uuid, uuid), public.svc_set_form_status(uuid, uuid, uuid, text),
  public.svc_duplicate_form(uuid, uuid, uuid, text, text), public.svc_set_form_access(uuid, uuid, uuid, jsonb),
  public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean),
  public.svc_transition(uuid, uuid, uuid, text, int, text), public.svc_add_comment(uuid, uuid, uuid, text),
  public.svc_register_file(uuid, uuid, uuid, text, text, text, text, bigint),
  public.svc_file_for_download(uuid, uuid, uuid), public.svc_remove_file(uuid, uuid, uuid),
  public.svc_record_raw(uuid, uuid), public.svc_check_relations(uuid, jsonb)
to service_role;

grant execute on all functions in schema app to authenticated, service_role;
revoke execute on function app.seed_company_roles(uuid) from authenticated;
revoke execute on function app.audit(uuid, text, text, uuid, text, jsonb) from authenticated;
revoke execute on function app.notify(uuid, uuid[], text, text, text, uuid, text) from authenticated;
revoke execute on function app.record_event(uuid, uuid, text, text, text, jsonb) from authenticated;
revoke execute on function app.start_review(uuid) from authenticated;
revoke execute on function app.next_folio(uuid) from authenticated;
revoke execute on function app.seed_form_access(uuid, uuid) from authenticated;
revoke execute on function app.act_as(uuid) from authenticated;
