-- =====================================================================
-- IKARIS-SAAS · Migración 0007 · Consultas administrativas
-- Listados paginados en el servidor. Comprueban permiso y empresa.
-- =====================================================================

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
    select m.id, m.user_id, m.status, m.department_id, m.created_at, p.email, p.full_name, d.name as department_name
    from public.company_members m
    join public.profiles p on p.id = m.user_id
    left join public.departments d on d.id = m.department_id and d.company_id = m.company_id
    where m.company_id = p_company_id
      and (p_status is null or m.status = p_status)
      and (v_search is null or p.full_name ilike '%' || v_search || '%' or p.email::text ilike '%' || v_search || '%')
  )
  select
    (select count(*) from base),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'email', b.email,
      'fullName', b.full_name,
      'status', b.status,
      'departmentId', b.department_id,
      'departmentName', b.department_name,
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

create or replace function public.admin_list_roles(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission(p_company_id, 'users.view', 'company') or app.has_permission(p_company_id, 'roles.manage', 'company')) then
    perform app.raise_error('forbidden', 'No tienes permiso para consultar roles');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'key', r.key, 'name', r.name, 'description', r.description, 'isSystem', r.is_system,
      'memberCount', (select count(*) from public.member_roles mr where mr.role_id = r.id),
      'permissions', coalesce((select jsonb_agg(jsonb_build_object('key', rp.permission_key, 'scope', rp.scope) order by rp.permission_key)
                               from public.role_permissions rp where rp.role_id = r.id), '[]'::jsonb)
    ) order by r.is_system desc, r.name)
    from public.roles r where r.company_id = p_company_id), '[]'::jsonb);
end;
$$;

create or replace function public.list_permissions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', key, 'module', module, 'action', action, 'label', label, 'isSensitive', is_sensitive
  ) order by sort_order), '[]'::jsonb)
  from public.permissions;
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
      'id', d.id, 'name', d.name, 'code', d.code, 'parentId', d.parent_id, 'isActive', d.is_active,
      'memberCount', (select count(*) from public.company_members m where m.department_id = d.id and m.status = 'active')
    ) order by d.name)
    from public.departments d where d.company_id = p_company_id), '[]'::jsonb);
end;
$$;

create or replace function public.admin_list_audit(p_company_id uuid, p_page int default 1, p_page_size int default 30)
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
  perform app.require_permission(p_company_id, 'audit.view', 'company');
  return jsonb_build_object(
    'total', (select count(*) from public.audit_log a where a.company_id = p_company_id),
    'page', v_page,
    'pageSize', v_size,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'action', a.action, 'entityType', a.entity_type, 'entityId', a.entity_id,
        'summary', a.summary, 'actorName', coalesce(nullif(p.full_name, ''), p.email::text, 'Sistema'), 'createdAt', a.created_at
      ) order by a.created_at desc, a.id desc)
      from (select * from public.audit_log where company_id = p_company_id
            order by created_at desc, id desc limit v_size offset (v_page - 1) * v_size) a
      left join public.profiles p on p.id = a.actor_id), '[]'::jsonb));
end;
$$;

create or replace function public.get_my_profile()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'email', p.email, 'fullName', p.full_name, 'isPlatformAdmin', p.is_platform_admin)
  from public.profiles p where p.id = auth.uid() and p.status = 'active';
$$;

create or replace function public.platform_list_companies()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'slug', c.slug, 'folio_prefix', c.folio_prefix, 'status', c.status,
      'memberCount', (select count(*) from public.company_members m where m.company_id = c.id and m.status = 'active')
    ) order by c.name)
    from public.companies c), '[]'::jsonb);
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.admin_list_members(uuid, text, text, int, int),
  public.admin_list_roles(uuid),
  public.list_permissions(),
  public.list_departments(uuid),
  public.admin_list_audit(uuid, int, int),
  public.get_my_profile(),
  public.platform_list_companies()
to authenticated, service_role;
