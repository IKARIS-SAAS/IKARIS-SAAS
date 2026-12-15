-- =====================================================================
-- IKARIS-SAAS · Migración 0008 · Superadministradores de plataforma
-- Decisión del propietario: los superadministradores ven y administran
-- TODAS las empresas activas aunque no tengan membresía. El resto de los
-- usuarios sigue necesitando una asignación explícita por empresa.
-- Además: un administrador de empresa no puede modificar ni desactivar a
-- un superadministrador, y solo un superadministrador crea a otro.
-- =====================================================================

-- Empresas visibles: membresía activa, o todas las activas si es superadmin.
create or replace function app.my_company_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.company_id
  from public.company_members m
  join public.companies c on c.id = m.company_id and c.status = 'active'
  join public.profiles p on p.id = m.user_id and p.status = 'active'
  where m.user_id = auth.uid() and m.status = 'active'
  union
  select c.id from public.companies c
  where c.status = 'active' and app.is_platform_admin();
$$;

create or replace function app.is_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.current_member_id(p_company_id) is not null
      or (app.is_platform_admin()
          and exists (select 1 from public.companies c where c.id = p_company_id and c.status = 'active'));
$$;

-- El superadministrador tiene todos los permisos con alcance empresa.
create or replace function app.permission_scope(p_company_id uuid, p_permission text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app.is_platform_admin()
         and exists (select 1 from public.companies c where c.id = p_company_id and c.status = 'active')
         and exists (select 1 from public.permissions p where p.key = p_permission)
      then 'company'
    else (
      select rp.scope
      from public.member_roles mr
      join public.role_permissions rp on rp.role_id = mr.role_id and rp.company_id = mr.company_id
      where mr.company_id = p_company_id
        and mr.member_id = app.current_member_id(p_company_id)
        and rp.permission_key = p_permission
      order by app.scope_rank(rp.scope) desc
      limit 1)
  end;
$$;

-- Acceso a registros: con alcance empresa no se requiere membresía.
create or replace function app.can_access_record(
  p_company_id uuid,
  p_permission text,
  p_owner_member_id uuid,
  p_department_id uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text := app.permission_scope(p_company_id, p_permission);
  v_me uuid := app.current_member_id(p_company_id);
  v_my_dept uuid;
begin
  if v_scope is null then
    return false;
  end if;
  if v_scope = 'company' then
    return true;
  end if;
  if v_me is null then
    return false;
  end if;
  if p_owner_member_id = v_me then
    return true;
  end if;
  if v_scope = 'department' then
    select department_id into v_my_dept from public.company_members where id = v_me;
    return v_my_dept is not null and (
      p_department_id = v_my_dept
      or exists (select 1 from public.company_members o
                 where o.id = p_owner_member_id and o.company_id = p_company_id
                   and o.department_id = v_my_dept)
    );
  end if;
  if v_scope = 'team' then
    return exists (
      select 1 from public.team_members mine
      join public.team_members other on other.team_id = mine.team_id
      where mine.member_id = v_me and other.member_id = p_owner_member_id
        and mine.company_id = p_company_id
    );
  end if;
  return false;
end;
$$;

-- Contexto: el superadministrador recibe todos los permisos aunque no sea miembro.
create or replace function public.get_my_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.current_member_id(p_company_id);
  v_platform boolean := app.is_platform_admin();
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  return jsonb_build_object(
    'company', (select jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'folio_prefix', c.folio_prefix)
                from public.companies c where c.id = p_company_id),
    'member', (select jsonb_build_object('id', m.id, 'department_id', m.department_id, 'position_id', m.position_id)
               from public.company_members m where m.id = v_member),
    'isPlatformAdmin', v_platform,
    'roles', case when v_platform
      then jsonb_build_array(jsonb_build_object('key', 'platform_admin', 'name', 'Superadministrador'))
      else coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name) order by r.name)
                     from public.member_roles mr join public.roles r on r.id = mr.role_id
                     where mr.member_id = v_member), '[]'::jsonb)
      end,
    'permissions', case when v_platform
      then (select jsonb_object_agg(p.key, 'company') from public.permissions p)
      else coalesce((
        select jsonb_object_agg(x.permission_key, x.scope)
        from (
          select distinct on (rp.permission_key) rp.permission_key, rp.scope
          from public.member_roles mr
          join public.role_permissions rp on rp.role_id = mr.role_id
          where mr.member_id = v_member
          order by rp.permission_key, app.scope_rank(rp.scope) desc
        ) x), '{}'::jsonb)
      end
  );
end;
$$;

-- Protección: un administrador de empresa no toca a un superadministrador.
create or replace function app.assert_target_not_platform_admin(p_member_id uuid)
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
  if exists (select 1 from public.company_members m join public.profiles p on p.id = m.user_id
             where m.id = p_member_id and p.is_platform_admin) then
    perform app.raise_error('forbidden', 'Solo un superadministrador puede modificar a otro superadministrador');
  end if;
end;
$$;

create or replace function app.guard_platform_admin_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_target_not_platform_admin(coalesce(new.member_id, old.member_id));
  return coalesce(new, old);
end;
$$;

create or replace function app.guard_platform_admin_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_target_not_platform_admin(new.id);
  return new;
end;
$$;

-- Triggers: se aplican sin importar qué función haga el cambio.
create trigger member_roles_guard_platform_admin
  before insert or delete on public.member_roles
  for each row execute function app.guard_platform_admin_member();

create trigger company_members_guard_platform_admin
  before update of status on public.company_members
  for each row execute function app.guard_platform_admin_status();

-- ---------------------------------------------------------------------
-- Gestión de superadministradores
-- ---------------------------------------------------------------------
create or replace function public.platform_set_platform_admin(p_user_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before boolean;
begin
  perform app.require_platform_admin();
  if p_user_id = auth.uid() then
    perform app.raise_error('forbidden', 'No puedes cambiar tu propio nivel de superadministrador');
  end if;
  select is_platform_admin into v_before from public.profiles where id = p_user_id for update;
  if v_before is null then
    perform app.raise_error('not_found', 'El usuario no existe');
  end if;
  if not p_enabled and (select count(*) from public.profiles where is_platform_admin and status = 'active' and id <> p_user_id) = 0 then
    perform app.raise_error('last_admin', 'Debe quedar al menos un superadministrador activo');
  end if;
  update public.profiles set is_platform_admin = p_enabled where id = p_user_id;
  perform app.audit(null, case when p_enabled then 'platform.admin_granted' else 'platform.admin_revoked' end,
    'profile', p_user_id,
    case when p_enabled then 'Se otorgó el nivel de superadministrador' else 'Se retiró el nivel de superadministrador' end,
    jsonb_build_object('antes', v_before, 'despues', p_enabled));
end;
$$;

create or replace function public.platform_list_admins()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'fullName', p.full_name,
                                        'status', p.status, 'isSelf', p.id = auth.uid())
                     order by p.full_name, p.email)
    from public.profiles p where p.is_platform_admin), '[]'::jsonb);
end;
$$;

-- Auditoría de plataforma visible para superadministradores.
create or replace function public.platform_list_audit(p_page int default 1, p_page_size int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_size int := least(greatest(coalesce(p_page_size, 30), 1), 100);
  v_page int := greatest(coalesce(p_page, 1), 1);
begin
  perform app.require_platform_admin();
  return jsonb_build_object(
    'total', (select count(*) from public.audit_log where company_id is null),
    'page', v_page, 'pageSize', v_size,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'action', a.action, 'entityType', a.entity_type, 'entityId', a.entity_id, 'summary', a.summary,
        'actorName', coalesce(nullif(p.full_name, ''), p.email::text, 'Sistema'), 'createdAt', a.created_at
      ) order by a.created_at desc, a.id desc)
      from (select * from public.audit_log where company_id is null
            order by created_at desc, id desc limit v_size offset (v_page - 1) * v_size) a
      left join public.profiles p on p.id = a.actor_id), '[]'::jsonb));
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.get_my_context(uuid),
  public.platform_set_platform_admin(uuid, boolean),
  public.platform_list_admins(),
  public.platform_list_audit(int, int)
to authenticated, service_role;
grant execute on all functions in schema app to authenticated, service_role;
revoke execute on function app.seed_company_roles(uuid) from authenticated;
revoke execute on function app.audit(uuid, text, text, uuid, text, jsonb) from authenticated;
revoke execute on function app.guard_platform_admin_member() from authenticated;
revoke execute on function app.guard_platform_admin_status() from authenticated;
