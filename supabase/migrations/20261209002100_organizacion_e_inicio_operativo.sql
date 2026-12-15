-- =====================================================================
-- 0021 · Bloque 3: puestos y equipos (pantallas), e inicio operativo
-- ("Mis solicitudes" en todas las formas de la empresa).
-- =====================================================================
begin;

-- ---------------------------- Puestos ----------------------------
create or replace function public.list_positions(p_company_id uuid)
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
      'id', p.id, 'name', p.name, 'departmentId', p.department_id, 'departmentName', d.name, 'isActive', p.is_active,
      'memberCount', (select count(*) from public.company_members m where m.position_id = p.id and m.status = 'active')
    ) order by p.name)
    from public.positions p left join public.departments d on d.id = p.department_id
    where p.company_id = p_company_id), '[]'::jsonb);
end;
$$;

create or replace function public.admin_save_position(
  p_company_id uuid, p_position_id uuid, p_name text, p_department_id uuid, p_is_active boolean default true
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
  if p_position_id is null then
    insert into public.positions (company_id, name, department_id, is_active)
    values (p_company_id, trim(p_name), p_department_id, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.positions set name = trim(p_name), department_id = p_department_id, is_active = coalesce(p_is_active, true)
     where id = p_position_id and company_id = p_company_id
    returning id into v_id;
    if v_id is null then
      perform app.raise_error('not_found', 'El puesto no existe en esta empresa');
    end if;
  end if;
  perform app.audit(p_company_id, case when p_position_id is null then 'position.created' else 'position.updated' end,
    'position', v_id, 'Se guardó el puesto ' || trim(p_name), '{}'::jsonb);
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un puesto con ese nombre');
    return null;
  when foreign_key_violation then
    perform app.raise_error('invalid', 'El departamento no pertenece a esta empresa');
    return null;
  when check_violation then
    perform app.raise_error('invalid', 'El nombre debe tener entre 2 y 120 caracteres');
    return null;
end;
$$;

-- ---------------------------- Equipos ----------------------------
create or replace function public.list_teams(p_company_id uuid)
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
      'id', t.id, 'name', t.name, 'departmentId', t.department_id, 'departmentName', d.name, 'isActive', t.is_active,
      'leadMemberId', t.lead_member_id,
      'leadName', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.company_members m join public.profiles p on p.id = m.user_id where m.id = t.lead_member_id),
      'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', coalesce(nullif(p.full_name, ''), p.email::text)) order by p.full_name)
                  from public.team_members tm join public.company_members m on m.id = tm.member_id join public.profiles p on p.id = m.user_id
                  where tm.team_id = t.id), '[]'::jsonb)
    ) order by t.name)
    from public.teams t left join public.departments d on d.id = t.department_id
    where t.company_id = p_company_id), '[]'::jsonb);
end;
$$;

create or replace function public.admin_save_team(
  p_company_id uuid, p_team_id uuid, p_name text, p_department_id uuid, p_lead_member_id uuid,
  p_member_ids uuid[], p_is_active boolean default true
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
  if cardinality(coalesce(p_member_ids, '{}')) > 500 then
    perform app.raise_error('invalid', 'Máximo 500 integrantes por equipo');
  end if;
  if array_position(coalesce(p_member_ids, '{}'), null) is not null then
    perform app.raise_error('invalid', 'Hay un integrante vacío en la lista');
  end if;
  if p_team_id is null then
    insert into public.teams (company_id, name, department_id, lead_member_id, is_active)
    values (p_company_id, trim(p_name), p_department_id, p_lead_member_id, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.teams set name = trim(p_name), department_id = p_department_id, lead_member_id = p_lead_member_id,
                            is_active = coalesce(p_is_active, true), updated_at = now()
     where id = p_team_id and company_id = p_company_id
    returning id into v_id;
    if v_id is null then
      perform app.raise_error('not_found', 'El equipo no existe en esta empresa');
    end if;
  end if;
  -- Integrantes: las llaves compuestas rechazan miembros de otra empresa.
  delete from public.team_members where team_id = v_id and not (member_id = any (coalesce(p_member_ids, '{}')));
  insert into public.team_members (company_id, team_id, member_id)
  select p_company_id, v_id, unnest(coalesce(p_member_ids, '{}'))
  on conflict do nothing;
  perform app.audit(p_company_id, case when p_team_id is null then 'team.created' else 'team.updated' end,
    'team', v_id, 'Se guardó el equipo ' || trim(p_name), jsonb_build_object('integrantes', cardinality(coalesce(p_member_ids, '{}'))));
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un equipo con ese nombre');
    return null;
  when foreign_key_violation then
    perform app.raise_error('invalid', 'El departamento, el líder o algún integrante no pertenece a esta empresa');
    return null;
  when check_violation then
    perform app.raise_error('invalid', 'El nombre debe tener entre 2 y 120 caracteres');
    return null;
end;
$$;

-- ---------------------- Mis solicitudes (inicio) ----------------------
create or replace function public.list_my_records(p_company_id uuid)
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
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select r.status, count(*) n from public.records r
        where r.company_id = p_company_id and r.owner_user_id = auth.uid() and r.deleted_at is null
          and r.status in ('draft', 'returned', 'in_review')
        group by r.status) c),
    'items', coalesce((select jsonb_agg(x.j order by x.ord, x.updated_at desc) from (
        select jsonb_build_object('id', r.id, 'folio', r.folio, 'formId', r.form_id, 'formName', f.name, 'status', r.status,
               'stepName', case when r.status = 'in_review' then r.steps -> r.current_step ->> 'name' end,
               'updatedAt', r.updated_at, 'submittedAt', r.submitted_at) as j,
               case r.status when 'returned' then 1 when 'draft' then 2 else 3 end as ord, r.updated_at
        from public.records r join public.forms f on f.id = r.form_id
        where r.company_id = p_company_id and r.owner_user_id = auth.uid() and r.deleted_at is null
          and r.status in ('draft', 'returned', 'in_review')
        order by 2, r.updated_at desc limit 50) x), '[]'::jsonb));
end;
$$;

revoke all on function public.list_positions(uuid), public.admin_save_position(uuid, uuid, text, uuid, boolean),
  public.list_teams(uuid), public.admin_save_team(uuid, uuid, text, uuid, uuid, uuid[], boolean),
  public.list_my_records(uuid) from public, anon;
grant execute on function public.list_positions(uuid), public.admin_save_position(uuid, uuid, text, uuid, boolean),
  public.list_teams(uuid), public.admin_save_team(uuid, uuid, text, uuid, uuid, uuid[], boolean),
  public.list_my_records(uuid) to authenticated;

-- --------------- Usuarios: incluye el puesto en el listado ---------------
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
    select m.id, m.user_id, m.status, m.department_id, m.position_id, m.created_at, p.email, p.full_name, d.name as department_name, ps.name as position_name
    from public.company_members m
    join public.profiles p on p.id = m.user_id
    left join public.departments d on d.id = m.department_id and d.company_id = m.company_id
    left join public.positions ps on ps.id = m.position_id and ps.company_id = m.company_id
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

commit;
