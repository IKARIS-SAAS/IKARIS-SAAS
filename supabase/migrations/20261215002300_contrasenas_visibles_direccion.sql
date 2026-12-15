-- 0023 · Contraseñas visibles para Dirección, usuario = nombre.apellido, sin cambio obligatorio.
-- Ejecutar una sola vez, después de 20261210002200_acceso_usuario_contrasena.sql.
--
-- Decisión del cliente: quien administra usuarios debe poder VER y EDITAR la contraseña de
-- sus colaboradores. Supabase Auth guarda la contraseña con hash (no reversible), así que la
-- API guarda además una copia CIFRADA (AES-256-GCM, llave CREDENTIALS_KEY que solo conoce la API).
-- La base nunca tiene la contraseña en texto plano ni la llave para descifrarla.
begin;

alter table app.login_accounts add column if not exists password_cipher text;

-- Las contraseñas que asigna Dirección ya no son temporales.
update app.login_accounts set must_change_password = false where must_change_password and not pending;

-- Alta: guarda la copia cifrada y no obliga a cambiarla.
drop function if exists public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid);
create or replace function public.svc_create_login_member(p_actor uuid,p_company_id uuid,p_user_id uuid,p_username text,p_role_keys text[],p_department_id uuid,p_position_id uuid,p_version uuid,p_cipher text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_member uuid;
begin
 perform app.act_as(p_actor);
 perform app.check_login_assignments(p_company_id,p_role_keys,p_department_id,p_position_id);
 update app.login_accounts set username=lower(trim(p_username)),must_change_password=false,credential_version=p_version,pending=false,password_cipher=p_cipher,updated_at=now() where user_id=p_user_id;
 if not found then perform app.raise_error('not_found','No se encontró el perfil de la nueva cuenta'); end if;
 v_member := public.admin_add_member(p_company_id,p_user_id,p_role_keys,p_department_id,p_position_id);
 perform app.audit(p_company_id,'login.created','company_member',v_member,'Se creó un acceso con usuario y contraseña','{}'::jsonb);
 return v_member;
exception when unique_violation then perform app.raise_error('conflict','Ese nombre de usuario ya está ocupado');return null;
end;
$$;

-- Editar contraseña (y usuario): misma autorización que antes, ya sin cambio obligatorio.
create or replace function public.admin_begin_login_reset(p_company_id uuid,p_member_id uuid,p_username text,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
 if not app.can_manage_login(p_company_id,p_member_id) then perform app.raise_error('forbidden','No puedes editar esta cuenta. Las cuentas compartidas o superiores requieren al superadministrador'); end if;
 select user_id into v_user from public.company_members where id=p_member_id and company_id=p_company_id;
 update app.login_accounts set username=lower(trim(p_username)),credential_version=p_version,must_change_password=false,pending=true,updated_at=now() where user_id=v_user;
 if not found then perform app.raise_error('not_found','No se encontró la cuenta de acceso'); end if;
 perform app.audit(p_company_id,'login.password_changed','company_member',p_member_id,'Dirección cambió la contraseña del acceso','{}'::jsonb);
 return jsonb_build_object('userId',v_user);
exception when unique_violation then perform app.raise_error('conflict','Ese nombre de usuario ya está ocupado');return null;
end;
$$;

drop function if exists public.svc_finish_login_reset(uuid,uuid);
create or replace function public.svc_finish_login_reset(p_user_id uuid,p_version uuid,p_cipher text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not app.is_service_role() then perform app.raise_error('forbidden','Operación reservada al servidor'); end if;
 update app.login_accounts set pending=false,password_cipher=p_cipher,updated_at=now() where user_id=p_user_id and credential_version=p_version and pending;
 if not found then perform app.raise_error('conflict','El acceso cambió durante la operación. Reintenta'); end if;
end;
$$;

drop function if exists public.svc_finish_own_password(uuid,uuid);
create or replace function public.svc_finish_own_password(p_user_id uuid,p_version uuid,p_cipher text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not app.is_service_role() then perform app.raise_error('forbidden','Operación reservada al servidor'); end if;
 update app.login_accounts set must_change_password=false,password_cipher=p_cipher,updated_at=now() where user_id=p_user_id and credential_version is not distinct from p_version and not pending;
 if not found then perform app.raise_error('conflict','Tu acceso fue cambiado por Dirección durante la operación. Contacta a tu administrador'); end if;
end;
$$;

-- Copias cifradas solo de las cuentas que el usuario actual puede administrar en esta empresa.
create or replace function public.admin_member_password_ciphers(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform app.require_permission(p_company_id,'users.manage','company');
 return coalesce((
  select jsonb_object_agg(m.id, la.password_cipher)
  from public.company_members m
  join app.login_accounts la on la.user_id=m.user_id
  where m.company_id=p_company_id and app.can_manage_login(p_company_id,m.id)
 ),'{}'::jsonb);
end;
$$;

-- Primer usuario libre: base, base2, base3… (base = nombre.apellido, normalizado en la API).
create or replace function public.admin_suggest_username(p_company_id uuid,p_base text)
returns text language plpgsql stable security definer set search_path='' as $$
declare v_base text := left(lower(trim(coalesce(p_base,''))),29); v_try text; i int := 1;
begin
 perform app.require_permission(p_company_id,'users.manage','company');
 if v_base !~ '^[a-z0-9][a-z0-9._-]{2,28}$' then perform app.raise_error('invalid','Escribe nombre y apellido para sugerir el usuario'); end if;
 loop
  v_try := case when i=1 then v_base else v_base||i::text end;
  exit when not exists(select 1 from app.login_accounts where username=v_try);
  i := i+1;
  if i>999 then perform app.raise_error('conflict','No hay variantes libres de ese usuario'); end if;
 end loop;
 return v_try;
end;
$$;

-- Lista de usuarios: agrega los permisos efectivos (máximo alcance por permiso).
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
      and (v_search is null or p.full_name ilike '%' || v_search || '%' or la.username ilike '%' || v_search || '%' or d.name ilike '%' || v_search || '%')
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
                         where mr.member_id = b.id), '[]'::jsonb),
      'permissions', coalesce((select jsonb_agg(jsonb_build_object('key', x.permission_key, 'label', x.label, 'scope', x.scope) order by x.sort_order)
                         from (select distinct on (rp.permission_key) rp.permission_key, pe.label, pe.sort_order, rp.scope
                               from public.member_roles mr
                               join public.role_permissions rp on rp.role_id = mr.role_id and rp.company_id = mr.company_id
                               join public.permissions pe on pe.key = rp.permission_key
                               where mr.member_id = b.id
                               order by rp.permission_key, app.scope_rank(rp.scope) desc) x), '[]'::jsonb)
    ) order by b.full_name, b.email), '[]'::jsonb)
  into v_total, v_items
  from (select * from base order by full_name, email limit v_size offset (v_page - 1) * v_size) b;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end;
$$;

revoke all on function public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid,text), public.svc_finish_login_reset(uuid,uuid,text), public.svc_finish_own_password(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid,text), public.svc_finish_login_reset(uuid,uuid,text), public.svc_finish_own_password(uuid,uuid,text) to service_role;
revoke all on function public.admin_member_password_ciphers(uuid), public.admin_suggest_username(uuid,text) from public,anon;
grant execute on function public.admin_member_password_ciphers(uuid), public.admin_suggest_username(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
