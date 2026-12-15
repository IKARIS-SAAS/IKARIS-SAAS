-- IKARIS · 0018 · Identidad de departamentos y temática de formularios.
-- Ejecutar después de 0017. No cambia accesos ni estados de respuestas.
begin;
alter table public.departments add column if not exists icon text not null default 'building';
alter table public.departments add column if not exists color text not null default '#6366F1';
alter table public.departments add constraint departments_color_valid check (color ~ '^#[0-9a-fA-F]{6}$');
alter table public.forms add column if not exists department_id uuid;
alter table public.forms add constraint forms_theme_department_fk foreign key (company_id, department_id) references public.departments(company_id,id);
create index if not exists forms_department_theme_idx on public.forms(company_id,department_id);
drop function public.admin_save_department(uuid,uuid,text,text,uuid,boolean);
drop function public.svc_save_form(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb);
create or replace function public.admin_save_department(
  p_company_id uuid, p_department_id uuid, p_name text, p_code text, p_parent_id uuid, p_is_active boolean default true, p_icon text default null, p_color text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_permission(p_company_id, 'org.manage');
  if coalesce(p_icon, 'building') not in ('building', 'users', 'crown', 'wallet', 'calculator', 'shopping-cart', 'truck', 'package', 'wrench', 'monitor', 'megaphone', 'shield', 'briefcase', 'clipboard', 'heart', 'factory') or coalesce(p_color, '#6366F1') !~ '^#[0-9a-fA-F]{6}$' then
    perform app.raise_error('invalid', 'Icono o color no válido');
  end if;
  if p_parent_id is not null and not exists (select 1 from public.departments where id=p_parent_id and company_id=p_company_id) then
    perform app.raise_error('invalid', 'El departamento superior no pertenece a esta empresa');
  end if;
  if p_department_id is not null and p_parent_id is not null and exists (
    with recursive ancestors as (
      select id, parent_id from public.departments where id=p_parent_id and company_id=p_company_id
      union select d.id, d.parent_id from public.departments d join ancestors a on d.id=a.parent_id where d.company_id=p_company_id
    ) select 1 from ancestors where id=p_department_id
  ) then perform app.raise_error('invalid', 'La dependencia crearía un ciclo entre departamentos'); end if;
  if p_department_id is null then
    insert into public.departments (company_id, name, code, parent_id, is_active, icon, color)
    values (p_company_id, trim(p_name), nullif(trim(p_code), ''), p_parent_id, coalesce(p_is_active, true), coalesce(p_icon, 'building'), coalesce(p_color, '#6366F1'))
    returning id into v_id;
  else
    if p_parent_id = p_department_id then
      perform app.raise_error('invalid', 'Un departamento no puede depender de sí mismo');
    end if;
    update public.departments
       set icon = coalesce(p_icon, icon), color = coalesce(p_color, color), name = trim(p_name), code = nullif(trim(p_code), ''), parent_id = p_parent_id, is_active = coalesce(p_is_active, true)
     where id = p_department_id and company_id = p_company_id
    returning id into v_id;
    if v_id is null then
      perform app.raise_error('not_found', 'El departamento no existe en esta empresa');
    end if;
  end if;
  perform app.audit(p_company_id, case when p_department_id is null then 'department.created' else 'department.updated' end,
    'department', v_id, 'Se guardó el departamento ' || trim(p_name), '{}'::jsonb);
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un departamento con ese nombre');
    return null;
  when foreign_key_violation then
    perform app.raise_error('invalid', 'El departamento superior no pertenece a esta empresa');
    return null;
end;
$$;

create or replace function public.list_departments(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_company_id, 'org.view') or app.has_permission(p_company_id, 'users.view')) then
    perform app.raise_error('forbidden', 'No tienes permiso para consultar la organización');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'icon', d.icon, 'color', d.color, 'code', d.code, 'parentId', d.parent_id, 'isActive', d.is_active,
      'memberCount', (select count(*) from public.company_members m where m.department_id = d.id and m.status = 'active')
    ) order by d.name)
    from public.departments d where d.company_id = p_company_id), '[]'::jsonb);
end;
$$;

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
        'departmentId', f.department_id, 'department', (select jsonb_build_object('id', d.id, 'name', d.name, 'icon', d.icon, 'color', d.color) from public.departments d where d.id=f.department_id and d.company_id=p_company_id),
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
    'departmentId', f.department_id, 'department', (select jsonb_build_object('id', d.id, 'name', d.name, 'icon', d.icon, 'color', d.color) from public.departments d where d.id=f.department_id and d.company_id=p_company_id),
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

create or replace function public.svc_save_form(
  p_actor uuid, p_company_id uuid, p_form_id uuid, p_code text, p_name text, p_description text,
  p_category text, p_schema jsonb, p_workflow jsonb, p_department_id uuid default null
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
  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id=p_department_id and d.company_id=p_company_id
    and (d.is_active or exists(select 1 from public.forms f where f.id=p_form_id and f.company_id=p_company_id and f.department_id=d.id))
  ) then perform app.raise_error('invalid', 'Selecciona un departamento activo de esta empresa'); end if;
  if p_form_id is null then
    perform app.require_permission(p_company_id, 'forms.create');
    insert into public.forms (company_id, code, name, description, category, department_id, draft_schema, draft_workflow, created_by, updated_by)
    values (p_company_id, upper(trim(p_code)), trim(p_name), nullif(trim(p_description), ''), nullif(trim(p_category), ''),
            p_department_id, p_schema, p_workflow, p_actor, p_actor)
    returning id into v_id;
    perform app.seed_form_access(p_company_id, v_id);
    perform app.audit(p_company_id, 'form.created', 'form', v_id, 'Se creó el formulario ' || trim(p_name), '{}'::jsonb);
  else
    perform app.require_permission(p_company_id, 'forms.edit');
    update public.forms
       set department_id = p_department_id, name = trim(p_name), description = nullif(trim(p_description), ''), category = nullif(trim(p_category), ''),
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
  insert into public.forms (company_id, code, name, description, category, department_id, draft_schema, draft_workflow, created_by, updated_by)
  values (p_company_id, upper(trim(p_code)), trim(p_name), f.description, f.category, f.department_id, f.draft_schema, f.draft_workflow, p_actor, p_actor)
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

-- Catálogo de identidad para quienes diseñan: no expone miembros ni datos personales.
create or replace function public.form_theme_departments(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (app.has_permission(p_company_id,'forms.create') or app.has_permission(p_company_id,'forms.edit')) then
    perform app.raise_error('forbidden','No tienes permiso para diseñar formularios');
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'code',d.code,'parentId',d.parent_id,'isActive',d.is_active,'icon',d.icon,'color',d.color,'memberCount',0) order by d.name) from public.departments d where d.company_id=p_company_id),'[]'::jsonb);
end;
$$;
revoke all on function public.admin_save_department(uuid,uuid,text,text,uuid,boolean,text,text), public.form_theme_departments(uuid) from public,anon;
grant execute on function public.admin_save_department(uuid,uuid,text,text,uuid,boolean,text,text), public.form_theme_departments(uuid) to authenticated;
revoke all on function public.svc_save_form(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.svc_save_form(uuid,uuid,uuid,text,text,text,text,jsonb,jsonb,uuid) to service_role;
notify pgrst,'reload schema';
commit;
