-- =====================================================================
-- IKARIS-SAAS · Migración 0006 · Funciones RPC de administración
-- Todas las escrituras administrativas pasan por aquí. Cada función:
--   1) identifica al actor con auth.uid() (nunca con datos del cliente),
--   2) comprueba membresía y permiso en la empresa indicada,
--   3) aplica reglas anti-escalamiento,
--   4) escribe y audita en la MISMA transacción.
-- =====================================================================

-- ¿La llamada viene del backend con la clave secreta (service_role)?
create or replace function app.is_service_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role';
$$;

create or replace function app.require_permission(p_company_id uuid, p_permission text, p_min_scope text default 'company')
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_company_id is null or not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  if not app.has_permission(p_company_id, p_permission, p_min_scope) then
    perform app.raise_error('forbidden', 'No tienes permiso para realizar esta acción');
  end if;
end;
$$;

create or replace function app.require_platform_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.is_platform_admin() or app.is_service_role()) then
    perform app.raise_error('forbidden', 'Solo el superadministrador de la plataforma puede hacer esto');
  end if;
end;
$$;

-- Anti-escalamiento: el actor solo puede otorgar/quitar un rol si él mismo
-- tiene TODOS los permisos de ese rol con un alcance igual o mayor.
create or replace function app.assert_can_grant_role(p_company_id uuid, p_role_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.is_platform_admin() or app.is_service_role() then
    return;
  end if;
  if exists (
    select 1 from public.role_permissions rp
    where rp.role_id = p_role_id and rp.company_id = p_company_id
      and app.scope_rank(app.permission_scope(p_company_id, rp.permission_key)) < app.scope_rank(rp.scope)
  ) then
    perform app.raise_error('forbidden', 'No puedes otorgar o retirar un rol con más privilegios que los tuyos');
  end if;
end;
$$;

create or replace function app.assert_can_grant_permissions(p_company_id uuid, p_permissions jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.is_platform_admin() or app.is_service_role() then
    return;
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_permissions) as x(key text, scope text)
    where app.scope_rank(app.permission_scope(p_company_id, x.key)) < app.scope_rank(x.scope)
  ) then
    perform app.raise_error('forbidden', 'No puedes conceder permisos que tú no tienes');
  end if;
end;
$$;

-- Protección: siempre debe quedar al menos un administrador activo en la empresa.
create or replace function app.assert_not_last_admin(p_company_id uuid, p_member_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admins int;
begin
  select count(distinct m.id) into v_admins
  from public.company_members m
  join public.member_roles mr on mr.member_id = m.id and mr.company_id = m.company_id
  join public.roles r on r.id = mr.role_id and r.key = 'company_admin'
  where m.company_id = p_company_id and m.status = 'active' and m.id <> p_member_id;
  if v_admins = 0 and exists (
    select 1 from public.member_roles mr join public.roles r on r.id = mr.role_id
    where mr.member_id = p_member_id and r.key = 'company_admin'
  ) then
    perform app.raise_error('last_admin', 'La empresa debe conservar al menos un administrador activo');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Contexto del usuario actual
-- ---------------------------------------------------------------------
create or replace function public.get_my_companies()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'slug', c.slug, 'folio_prefix', c.folio_prefix
    ) order by c.name), '[]'::jsonb)
  from public.companies c
  where c.id in (select app.my_company_ids());
$$;

create or replace function public.get_my_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.current_member_id(p_company_id);
  v_result jsonb;
begin
  if v_member is null then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  select jsonb_build_object(
    'company', (select jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'folio_prefix', c.folio_prefix)
                from public.companies c where c.id = p_company_id),
    'member', (select jsonb_build_object('id', m.id, 'department_id', m.department_id, 'position_id', m.position_id)
               from public.company_members m where m.id = v_member),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name) order by r.name)
                       from public.member_roles mr join public.roles r on r.id = mr.role_id
                       where mr.member_id = v_member), '[]'::jsonb),
    'permissions', coalesce((
        select jsonb_object_agg(x.permission_key, x.scope)
        from (
          select distinct on (rp.permission_key) rp.permission_key, rp.scope
          from public.member_roles mr
          join public.role_permissions rp on rp.role_id = mr.role_id
          where mr.member_id = v_member
          order by rp.permission_key, app.scope_rank(rp.scope) desc
        ) x), '{}'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

create or replace function public.update_my_profile(p_full_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform app.raise_error('forbidden', 'Sesión no válida');
  end if;
  if length(trim(coalesce(p_full_name, ''))) < 2 then
    perform app.raise_error('invalid', 'El nombre debe tener al menos 2 caracteres');
  end if;
  update public.profiles set full_name = trim(p_full_name) where id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Miembros
-- ---------------------------------------------------------------------
create or replace function public.admin_add_member(
  p_company_id uuid,
  p_user_id uuid,
  p_role_keys text[],
  p_department_id uuid default null,
  p_position_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_role record;
begin
  if not (app.is_service_role() or app.is_platform_admin()) then
    perform app.require_permission(p_company_id, 'users.manage');
  end if;
  if coalesce(array_length(p_role_keys, 1), 0) = 0 then
    perform app.raise_error('invalid', 'Asigna al menos un rol');
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    perform app.raise_error('not_found', 'El usuario no existe');
  end if;
  if exists (select 1 from public.company_members where company_id = p_company_id and user_id = p_user_id) then
    perform app.raise_error('conflict', 'El usuario ya pertenece a esta empresa');
  end if;

  insert into public.company_members (company_id, user_id, status, department_id, position_id, invited_by)
  values (p_company_id, p_user_id, 'active', p_department_id, p_position_id, auth.uid())
  returning id into v_member;

  for v_role in select r.id, r.key from public.roles r where r.company_id = p_company_id and r.key = any (p_role_keys) loop
    perform app.assert_can_grant_role(p_company_id, v_role.id);
    insert into public.member_roles (company_id, member_id, role_id, granted_by)
    values (p_company_id, v_member, v_role.id, auth.uid());
  end loop;
  if not exists (select 1 from public.member_roles where member_id = v_member) then
    perform app.raise_error('invalid', 'Ninguno de los roles indicados existe en esta empresa');
  end if;

  perform app.audit(p_company_id, 'member.added', 'company_member', v_member,
    'Se agregó un usuario a la empresa', jsonb_build_object('user_id', p_user_id, 'roles', to_jsonb(p_role_keys)));
  return v_member;
end;
$$;

create or replace function public.admin_set_member_roles(p_company_id uuid, p_member_id uuid, p_role_keys text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target_user uuid;
  v_role record;
  v_before text[];
begin
  if not (app.is_service_role() or app.is_platform_admin()) then
    perform app.require_permission(p_company_id, 'users.manage');
  end if;
  select user_id into v_target_user from public.company_members
    where id = p_member_id and company_id = p_company_id
    for update;
  if v_target_user is null then
    perform app.raise_error('not_found', 'El miembro no existe en esta empresa');
  end if;
  if v_target_user = auth.uid() then
    perform app.raise_error('forbidden', 'No puedes modificar tus propios roles');
  end if;
  if coalesce(array_length(p_role_keys, 1), 0) = 0 then
    perform app.raise_error('invalid', 'Asigna al menos un rol');
  end if;

  select coalesce(array_agg(r.key order by r.key), '{}') into v_before
  from public.member_roles mr join public.roles r on r.id = mr.role_id where mr.member_id = p_member_id;

  -- Roles que se retiran
  for v_role in
    select r.id, r.key from public.member_roles mr join public.roles r on r.id = mr.role_id
    where mr.member_id = p_member_id and not (r.key = any (p_role_keys))
  loop
    perform app.assert_can_grant_role(p_company_id, v_role.id);
    if v_role.key = 'company_admin' then
      perform app.assert_not_last_admin(p_company_id, p_member_id);
    end if;
    delete from public.member_roles where member_id = p_member_id and role_id = v_role.id;
  end loop;

  -- Roles que se agregan
  for v_role in
    select r.id, r.key from public.roles r
    where r.company_id = p_company_id and r.key = any (p_role_keys)
      and not exists (select 1 from public.member_roles mr where mr.member_id = p_member_id and mr.role_id = r.id)
  loop
    perform app.assert_can_grant_role(p_company_id, v_role.id);
    insert into public.member_roles (company_id, member_id, role_id, granted_by)
    values (p_company_id, p_member_id, v_role.id, auth.uid());
  end loop;

  if not exists (select 1 from public.member_roles where member_id = p_member_id) then
    perform app.raise_error('invalid', 'Ninguno de los roles indicados existe en esta empresa');
  end if;

  perform app.audit(p_company_id, 'member.roles_changed', 'company_member', p_member_id,
    'Se modificaron los roles de un usuario',
    jsonb_build_object('antes', to_jsonb(v_before), 'despues', to_jsonb(p_role_keys)));
end;
$$;

create or replace function public.admin_set_member_status(p_company_id uuid, p_member_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member record;
  v_role record;
begin
  if not (app.is_service_role() or app.is_platform_admin()) then
    perform app.require_permission(p_company_id, 'users.manage');
  end if;
  if p_status not in ('active', 'inactive') then
    perform app.raise_error('invalid', 'Estado no válido');
  end if;
  select id, user_id, status into v_member from public.company_members
    where id = p_member_id and company_id = p_company_id
    for update;
  if v_member.id is null then
    perform app.raise_error('not_found', 'El miembro no existe en esta empresa');
  end if;
  if v_member.user_id = auth.uid() then
    perform app.raise_error('forbidden', 'No puedes cambiar tu propio acceso');
  end if;
  if v_member.status = p_status then
    return; -- idempotente
  end if;
  -- No puedes desactivar a alguien con más privilegios que tú.
  for v_role in select role_id from public.member_roles where member_id = p_member_id loop
    perform app.assert_can_grant_role(p_company_id, v_role.role_id);
  end loop;
  if p_status = 'inactive' then
    perform app.assert_not_last_admin(p_company_id, p_member_id);
  end if;

  update public.company_members
     set status = p_status,
         deactivated_at = case when p_status = 'inactive' then now() else null end
   where id = p_member_id;

  perform app.audit(p_company_id, 'member.status_changed', 'company_member', p_member_id,
    case when p_status = 'active' then 'Se activó el acceso de un usuario' else 'Se desactivó el acceso de un usuario' end,
    jsonb_build_object('antes', v_member.status, 'despues', p_status));
end;
$$;

create or replace function public.admin_update_member_org(
  p_company_id uuid, p_member_id uuid, p_department_id uuid, p_position_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_company_id, 'users.manage', 'company') or app.has_permission(p_company_id, 'org.manage', 'company')) then
    perform app.raise_error('forbidden', 'No tienes permiso para realizar esta acción');
  end if;
  -- Las llaves foráneas compuestas impiden usar departamentos/puestos de otra empresa.
  update public.company_members
     set department_id = p_department_id, position_id = p_position_id
   where id = p_member_id and company_id = p_company_id;
  if not found then
    perform app.raise_error('not_found', 'El miembro no existe en esta empresa');
  end if;
  perform app.audit(p_company_id, 'member.org_changed', 'company_member', p_member_id,
    'Se cambió el departamento o puesto de un usuario',
    jsonb_build_object('department_id', p_department_id, 'position_id', p_position_id));
end;
$$;

-- ---------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------
create or replace function public.admin_save_role(
  p_company_id uuid,
  p_role_id uuid,          -- null = crear
  p_key text,
  p_name text,
  p_description text,
  p_permissions jsonb      -- [{"key": "responses.view", "scope": "department"}, ...]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role record;
  v_id uuid;
begin
  if not (app.is_service_role() or app.is_platform_admin()) then
    perform app.require_permission(p_company_id, 'roles.manage');
  end if;
  if jsonb_typeof(p_permissions) <> 'array' then
    perform app.raise_error('invalid', 'Lista de permisos no válida');
  end if;
  if exists (select 1 from jsonb_to_recordset(p_permissions) as x(key text, scope text)
             where x.scope not in ('own','team','department','company')
                or not exists (select 1 from public.permissions p where p.key = x.key)) then
    perform app.raise_error('invalid', 'Hay permisos o alcances no válidos');
  end if;
  perform app.assert_can_grant_permissions(p_company_id, p_permissions);

  if p_role_id is null then
    insert into public.roles (company_id, key, name, description, is_system)
    values (p_company_id, p_key, p_name, p_description, false)
    returning id into v_id;
  else
    select * into v_role from public.roles where id = p_role_id and company_id = p_company_id for update;
    if v_role.id is null then
      perform app.raise_error('not_found', 'El rol no existe en esta empresa');
    end if;
    if v_role.key = 'company_admin' then
      perform app.raise_error('forbidden', 'El rol Administrador de empresa no se puede modificar');
    end if;
    if not (app.is_service_role() or app.is_platform_admin()) and exists (
      select 1 from public.member_roles where role_id = p_role_id and member_id = app.current_member_id(p_company_id)
    ) then
      perform app.raise_error('forbidden', 'No puedes modificar un rol que tienes asignado');
    end if;
    update public.roles set name = p_name, description = p_description where id = p_role_id;
    v_id := p_role_id;
    delete from public.role_permissions where role_id = v_id;
  end if;

  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_id, x.key, x.scope
  from jsonb_to_recordset(p_permissions) as x(key text, scope text);

  perform app.audit(p_company_id,
    case when p_role_id is null then 'role.created' else 'role.updated' end,
    'role', v_id, 'Se guardó el rol ' || p_name, jsonb_build_object('permisos', p_permissions));
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un rol con esa clave o permisos duplicados');
    return null;
end;
$$;

-- ---------------------------------------------------------------------
-- Departamentos
-- ---------------------------------------------------------------------
create or replace function public.admin_save_department(
  p_company_id uuid, p_department_id uuid, p_name text, p_code text, p_parent_id uuid, p_is_active boolean default true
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
  if p_department_id is null then
    insert into public.departments (company_id, name, code, parent_id, is_active)
    values (p_company_id, trim(p_name), nullif(trim(p_code), ''), p_parent_id, coalesce(p_is_active, true))
    returning id into v_id;
  else
    if p_parent_id = p_department_id then
      perform app.raise_error('invalid', 'Un departamento no puede depender de sí mismo');
    end if;
    update public.departments
       set name = trim(p_name), code = nullif(trim(p_code), ''), parent_id = p_parent_id, is_active = coalesce(p_is_active, true)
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

-- ---------------------------------------------------------------------
-- Plataforma (superadministrador)
-- ---------------------------------------------------------------------
create or replace function public.platform_create_company(
  p_name text, p_slug text, p_folio_prefix text, p_legal_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_platform_admin();
  insert into public.companies (name, slug, folio_prefix, legal_name)
  values (trim(p_name), lower(trim(p_slug)), upper(trim(p_folio_prefix)), p_legal_name)
  returning id into v_id;
  perform app.seed_company_roles(v_id);
  perform app.audit(null, 'company.created', 'company', v_id, 'Se creó la empresa ' || trim(p_name), '{}'::jsonb);
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe una empresa con ese identificador o prefijo de folio');
    return null;
end;
$$;

create or replace function public.platform_add_company_admin(p_company_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_role uuid;
begin
  perform app.require_platform_admin();
  select id into v_role from public.roles where company_id = p_company_id and key = 'company_admin';
  if v_role is null then
    perform app.raise_error('not_found', 'La empresa no existe');
  end if;
  insert into public.company_members (company_id, user_id, status, invited_by)
  values (p_company_id, p_user_id, 'active', auth.uid())
  on conflict (company_id, user_id) do update set status = 'active', deactivated_at = null
  returning id into v_member;
  insert into public.member_roles (company_id, member_id, role_id, granted_by)
  values (p_company_id, v_member, v_role, auth.uid())
  on conflict do nothing;
  perform app.audit(p_company_id, 'member.admin_granted', 'company_member', v_member,
    'El superadministrador asignó un administrador de empresa', jsonb_build_object('user_id', p_user_id));
  return v_member;
end;
$$;

-- Permisos de ejecución: solo usuarios autenticados y el backend.
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.get_my_companies(),
  public.get_my_context(uuid),
  public.update_my_profile(text),
  public.admin_add_member(uuid, uuid, text[], uuid, uuid),
  public.admin_set_member_roles(uuid, uuid, text[]),
  public.admin_set_member_status(uuid, uuid, text),
  public.admin_update_member_org(uuid, uuid, uuid, uuid),
  public.admin_save_role(uuid, uuid, text, text, text, jsonb),
  public.admin_save_department(uuid, uuid, text, text, uuid, boolean),
  public.platform_create_company(text, text, text, text),
  public.platform_add_company_admin(uuid, uuid)
to authenticated, service_role;

grant execute on all functions in schema app to authenticated, service_role;
revoke execute on function app.seed_company_roles(uuid) from authenticated;
revoke execute on function app.audit(uuid, text, text, uuid, text, jsonb) from authenticated;
