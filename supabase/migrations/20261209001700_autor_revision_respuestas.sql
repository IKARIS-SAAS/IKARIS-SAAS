-- Autor de la última modificación en la tabla de respuestas.
-- Conserva los filtros, permisos y visibilidad de la consulta existente.
begin;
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
      'updatedByName', (select coalesce(nullif(up.full_name, ''), up.email::text) from public.profiles up where up.id = r.updated_by),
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
commit;
