-- 0024 · La lista de Usuarios muestra también a los superadministradores (solo lectura).
-- Ejecutar una sola vez, después de 20261215002300_contrasenas_visibles_direccion.sql.
-- Los superadministradores no son miembros de cada empresa (entran a todas), por eso no aparecían.
begin;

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
    select m.id, m.user_id, m.status, m.department_id, m.position_id, m.created_at, p.email, p.full_name, la.username, d.name as department_name, ps.name as position_name, false as is_platform
    from public.company_members m
    join public.profiles p on p.id = m.user_id
    left join app.login_accounts la on la.user_id=p.id
    left join public.departments d on d.id = m.department_id and d.company_id = m.company_id
    left join public.positions ps on ps.id = m.position_id and ps.company_id = m.company_id
    where m.company_id = p_company_id
      and (p_status is null or m.status = p_status)
      and (v_search is null or p.full_name ilike '%' || v_search || '%' or la.username ilike '%' || v_search || '%' or d.name ilike '%' || v_search || '%')
    union all
    -- Superadministradores: entran a todas las empresas sin ser miembros; se muestran de solo lectura.
    select p.id, p.id, 'active', null, null, p.created_at, p.email, p.full_name, la.username, null, null, true
    from public.profiles p
    left join app.login_accounts la on la.user_id = p.id
    where p.is_platform_admin and p.status = 'active'
      and not exists (select 1 from public.company_members m where m.company_id = p_company_id and m.user_id = p.id)
      and (p_status is null or p_status = 'active')
      and (v_search is null or p.full_name ilike '%' || v_search || '%' or la.username ilike '%' || v_search || '%')
  )
  select
    (select count(*) from base),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'username', b.username,
      'canManageCredentials', not b.is_platform and app.can_manage_login(p_company_id,b.id),
      'isPlatformAdmin', b.is_platform or exists(select 1 from public.profiles pa where pa.id = b.user_id and pa.is_platform_admin),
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
    ) order by b.is_platform desc, b.full_name, b.email), '[]'::jsonb)
  into v_total, v_items
  from (select * from base order by is_platform desc, full_name, email limit v_size offset (v_page - 1) * v_size) b;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end;
$$;

notify pgrst,'reload schema';
commit;
