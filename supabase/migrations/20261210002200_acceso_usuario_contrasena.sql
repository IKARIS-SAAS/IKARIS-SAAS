-- 0022 · Usuario y contraseña; cuentas administradas sin correo de invitación.
-- Ejecutar una sola vez, después de las migraciones existentes hasta 0021 y departamentos.
begin;
create table app.login_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  must_change_password boolean not null default false,
  credential_version uuid,
  pending boolean not null default false,
  updated_at timestamptz not null default now()
);
revoke all on app.login_accounts from public,anon,authenticated;

create or replace function app.seed_login_account()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_name text; v_base text;
begin
  v_base := left(regexp_replace(lower(split_part(new.email::text,'@',1)), '[^a-z0-9._-]', '', 'g'),32);
  if length(v_base)<3 or v_base !~ '^[a-z0-9]' then v_base := 'usuario_' || left(replace(new.id::text,'-',''),16); end if;
  v_name := v_base;
  while exists(select 1 from app.login_accounts where username=v_name) loop
    v_name := left(v_base,22)||'_'||left(replace(gen_random_uuid()::text,'-',''),8);
  end loop;
  insert into app.login_accounts(user_id,username) values(new.id,v_name);
  return new;
end;
$$;
-- Las cuentas existentes conservan su contraseña. El administrador original recibe "admin" si está disponible.
do $$ declare r record; v_name text; v_base text;
begin
 for r in select id,email from public.profiles order by is_platform_admin desc,created_at,id loop
  v_base := left(regexp_replace(lower(split_part(r.email::text,'@',1)), '[^a-z0-9._-]', '', 'g'),32);
  if length(v_base)<3 or v_base !~ '^[a-z0-9]' then v_base := 'usuario_'||left(replace(r.id::text,'-',''),16); end if;
  v_name := v_base;
  while exists(select 1 from app.login_accounts where username=v_name) loop
   v_name := left(v_base,22)||'_'||left(replace(gen_random_uuid()::text,'-',''),8);
  end loop;
  insert into app.login_accounts(user_id,username) values(r.id,v_name);
 end loop;
end $$;
create trigger profiles_login_account after insert on public.profiles for each row execute function app.seed_login_account();

create or replace function app.login_ready()
returns boolean language sql stable security definer set search_path='' as $$
 select app.is_service_role() or exists (
  select 1 from app.login_accounts a join public.profiles p on p.id=a.user_id
  where a.user_id=auth.uid() and p.status='active' and not a.must_change_password and not a.pending
    and (a.credential_version is null or a.credential_version::text = coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->'app_metadata'->>'ikaris_credential_version',''))
 );
$$;

create or replace function public.svc_login_identity(p_username text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not app.is_service_role() then perform app.raise_error('forbidden','Operación reservada al servidor'); end if;
 return (select jsonb_build_object('id',p.id,'email',p.email,'active',p.status='active','pending',a.pending)
 from app.login_accounts a join public.profiles p on p.id=a.user_id where a.username=lower(trim(p_username)));
end;
$$;

create or replace function public.get_login_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a record; v_claim text;
begin
 select la.*,p.email,p.status into a from app.login_accounts la join public.profiles p on p.id=la.user_id where la.user_id=auth.uid();
 v_claim := nullif(current_setting('request.jwt.claims',true),'')::jsonb->'app_metadata'->>'ikaris_credential_version';
 if a.user_id is null or a.status<>'active' or a.pending or (a.credential_version is not null and a.credential_version::text is distinct from v_claim) then
  perform app.raise_error('unauthorized','Tu acceso cambió. Vuelve a iniciar sesión con tus credenciales actuales');
 end if;
 return jsonb_build_object('username',a.username,'mustChangePassword',a.must_change_password,'email',a.email,'version',a.credential_version);
end;
$$;

-- Validación compartida por la preautorización y por la transacción final.
create or replace function app.check_login_assignments(p_company_id uuid,p_role_keys text[],p_department_id uuid,p_position_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_role record;
begin
 perform app.require_permission(p_company_id,'users.manage','company');
 if cardinality(p_role_keys) is null or cardinality(p_role_keys)<1 or exists(
  select 1 from unnest(p_role_keys) k where not exists(select 1 from public.roles r where r.company_id=p_company_id and r.key=k)
 ) then perform app.raise_error('invalid','Selecciona roles válidos de esta empresa'); end if;
 for v_role in select id from public.roles where company_id=p_company_id and key=any(p_role_keys) loop perform app.assert_can_grant_role(p_company_id,v_role.id); end loop;
 if not app.is_platform_admin() and exists(select 1 from public.role_permissions rp join public.roles r on r.id=rp.role_id and r.company_id=rp.company_id where r.company_id=p_company_id and r.key=any(p_role_keys) and app.scope_rank(rp.scope)>coalesce(app.scope_rank(app.permission_scope(p_company_id,rp.permission_key)),0)) then perform app.raise_error('forbidden','No puedes asignar permisos superiores a los tuyos'); end if;
 if p_department_id is not null and not exists(select 1 from public.departments where id=p_department_id and company_id=p_company_id and is_active) then perform app.raise_error('invalid','Selecciona un departamento activo de esta empresa'); end if;
 if p_position_id is not null and not exists(select 1 from public.positions where id=p_position_id and company_id=p_company_id and is_active and (department_id is null or department_id=p_department_id)) then perform app.raise_error('invalid','Selecciona un puesto activo del departamento elegido'); end if;
end;
$$;
create or replace function public.admin_check_new_login(p_company_id uuid,p_username text,p_role_keys text[],p_department_id uuid,p_position_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform app.check_login_assignments(p_company_id,p_role_keys,p_department_id,p_position_id);
 if exists(select 1 from app.login_accounts where username=lower(trim(p_username))) then perform app.raise_error('conflict','Ese nombre de usuario ya está ocupado'); end if;
end;
$$;

create or replace function public.svc_create_login_member(p_actor uuid,p_company_id uuid,p_user_id uuid,p_username text,p_role_keys text[],p_department_id uuid,p_position_id uuid,p_version uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_member uuid;
begin
 perform app.act_as(p_actor);
 perform app.check_login_assignments(p_company_id,p_role_keys,p_department_id,p_position_id);
 update app.login_accounts set username=lower(trim(p_username)),must_change_password=true,credential_version=p_version,pending=false,updated_at=now() where user_id=p_user_id;
 if not found then perform app.raise_error('not_found','No se encontró el perfil de la nueva cuenta'); end if;
 v_member := public.admin_add_member(p_company_id,p_user_id,p_role_keys,p_department_id,p_position_id);
 perform app.audit(p_company_id,'login.created','company_member',v_member,'Se creó un acceso con contraseña temporal','{}'::jsonb);
 return v_member;
exception when unique_violation then perform app.raise_error('conflict','Ese nombre de usuario ya está ocupado');return null;
end;
$$;

-- No permite tomar cuentas ajenas a la empresa, superiores o compartidas entre empresas.
create or replace function app.can_manage_login(p_company_id uuid,p_member_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select app.has_permission(p_company_id,'users.manage','company') and exists (
  select 1 from public.company_members m join public.profiles p on p.id=m.user_id
  where m.id=p_member_id and m.company_id=p_company_id and m.user_id<>auth.uid()
  and (app.is_platform_admin() or (
   not p.is_platform_admin
   and not exists(select 1 from public.company_members m2 where m2.user_id=m.user_id and m2.company_id<>p_company_id)
   and not exists(select 1 from public.member_roles mr join public.role_permissions rp on rp.role_id=mr.role_id and rp.company_id=mr.company_id
    where mr.member_id=m.id and app.scope_rank(rp.scope)>coalesce(app.scope_rank(app.permission_scope(p_company_id,rp.permission_key)),0))
  ))
 );
$$;
create or replace function public.admin_begin_login_reset(p_company_id uuid,p_member_id uuid,p_username text,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
 if not app.can_manage_login(p_company_id,p_member_id) then perform app.raise_error('forbidden','No puedes restablecer esta cuenta. Las cuentas compartidas o superiores requieren al superadministrador'); end if;
 select user_id into v_user from public.company_members where id=p_member_id and company_id=p_company_id;
 update app.login_accounts set username=lower(trim(p_username)),credential_version=p_version,must_change_password=true,pending=true,updated_at=now() where user_id=v_user;
 if not found then perform app.raise_error('not_found','No se encontró la cuenta de acceso'); end if;
 perform app.audit(p_company_id,'login.reset_started','company_member',p_member_id,'Se inició el restablecimiento del acceso','{}'::jsonb);
 return jsonb_build_object('userId',v_user);
exception when unique_violation then perform app.raise_error('conflict','Ese nombre de usuario ya está ocupado');return null;
end;
$$;
create or replace function public.svc_finish_login_reset(p_user_id uuid,p_version uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not app.is_service_role() then perform app.raise_error('forbidden','Operación reservada al servidor'); end if;
 update app.login_accounts set pending=false,updated_at=now() where user_id=p_user_id and credential_version=p_version and pending;
 if not found then perform app.raise_error('conflict','El acceso cambió durante la operación. Reintenta el restablecimiento'); end if;
end;
$$;
create or replace function public.svc_finish_own_password(p_user_id uuid,p_version uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not app.is_service_role() then perform app.raise_error('forbidden','Operación reservada al servidor'); end if;
 update app.login_accounts set must_change_password=false,updated_at=now() where user_id=p_user_id and credential_version is not distinct from p_version and not pending;
 if not found then perform app.raise_error('conflict','Tu acceso fue restablecido durante el cambio. Contacta a tu administrador'); end if;
end;
$$;
create or replace function app.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_platform_admin from public.profiles p
      where p.id = auth.uid() and p.status = 'active' and app.login_ready()),
    false);
$$;

create or replace function app.current_member_id(p_company_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
  from public.company_members m
  join public.companies c on c.id = m.company_id and c.status = 'active'
  join public.profiles p on p.id = m.user_id and p.status = 'active'
  where m.company_id = p_company_id and m.user_id = auth.uid() and m.status = 'active' and app.login_ready();
$$;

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
  where m.user_id = auth.uid() and m.status = 'active' and app.login_ready()
  union
  select c.id from public.companies c
  where c.status = 'active' and app.is_platform_admin();
$$;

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
  perform set_config('request.jwt.claims', json_build_object('sub', p_actor, 'role', 'authenticated', 'app_metadata', json_build_object('ikaris_credential_version', (select credential_version from app.login_accounts where user_id=p_actor)))::text, true);
end;
$$;

create or replace function public.admin_list_members(
  p_company_id uuid,
  p_search text default null,
  p_status text default null,
  p_page int default 1,
  p_page_size int default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_size int := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_total int;
  v_items jsonb;
begin
  perform app.require_permission(p_company_id, 'users.view');

  with base as (
    select m.id, m.user_id, m.status, m.department_id, m.position_id, m.created_at, p.email, p.full_name, la.username, d.name as department_name, ps.name as position_name
    from public.company_members m
    join public.profiles p on p.id = m.user_id
    left join app.login_accounts la on la.user_id=p.id
    left join public.departments d on d.id = m.department_id and d.company_id = m.company_id
    left join public.positions ps on ps.id = m.position_id and ps.company_id = m.company_id
    where m.company_id = p_company_id
      and (p_status is null or m.status = p_status)
      and (v_search is null or p.full_name ilike '%' || v_search || '%' or la.username ilike '%' || v_search || '%')
  )
  select
    (select count(*) from base),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'username', b.username,
      'canManageCredentials', app.can_manage_login(p_company_id,b.id),
      'email', b.email,
      'fullName', b.full_name,
      'status', b.status,
      'departmentId', b.department_id,
      'departmentName', b.department_name,
      'positionId', b.position_id,
      'positionName', b.position_name,
      'createdAt', b.created_at,
      'roles', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name) order by r.name)
                         from public.member_roles mr join public.roles r on r.id = mr.role_id
                         where mr.member_id = b.id), '[]'::jsonb)
    ) order by b.full_name, b.email), '[]'::jsonb)
  into v_total, v_items
  from (select * from base order by full_name, email limit v_size offset (v_page - 1) * v_size) b;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end;
$$;
revoke all on function public.svc_login_identity(text), public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid), public.svc_finish_login_reset(uuid,uuid), public.svc_finish_own_password(uuid,uuid) from public,anon,authenticated;
grant execute on function public.svc_login_identity(text), public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid), public.svc_finish_login_reset(uuid,uuid), public.svc_finish_own_password(uuid,uuid) to service_role;
revoke all on function public.get_login_state(), public.admin_check_new_login(uuid,text,text[],uuid,uuid), public.admin_begin_login_reset(uuid,uuid,text,uuid) from public,anon;
grant execute on function public.get_login_state(), public.admin_check_new_login(uuid,text,text[],uuid,uuid), public.admin_begin_login_reset(uuid,uuid,text,uuid) to authenticated;
revoke all on function app.seed_login_account(), app.check_login_assignments(uuid,text[],uuid,uuid), app.can_manage_login(uuid,uuid), app.login_ready() from public,anon;
grant execute on function app.login_ready() to authenticated,service_role;
notify pgrst,'reload schema';
commit;
-- Verifica los usuarios asignados a cuentas existentes (sin mostrar contraseñas).
select p.full_name as nombre,a.username as usuario from app.login_accounts a join public.profiles p on p.id=a.user_id order by a.username;
