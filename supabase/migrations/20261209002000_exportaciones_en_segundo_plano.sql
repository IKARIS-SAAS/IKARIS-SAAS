-- =====================================================================
-- 0020 · Bloque 3: exportaciones grandes en segundo plano.
--  - La API crea el trabajo; un proceso de la API lo toma (SKIP LOCKED),
--    consulta los registros COMO el usuario que lo pidió (mismos permisos,
--    alcance y campos sensibles), sube el archivo a un bucket privado y
--    avisa al usuario. Los archivos caducan a los 7 días.
-- =====================================================================
begin;

create table public.export_jobs (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  form_id      uuid not null,
  format       text not null check (format in ('xlsx')),
  params       jsonb not null default '{}'::jsonb,
  description  text[] not null default '{}',
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'expired')),
  row_count    int,
  file_path    text check (file_path is null or file_path like company_id::text || '/%'),
  file_name    text,
  error        text,
  attempts     int not null default 0,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  expires_at   timestamptz,
  unique (company_id, id),
  foreign key (company_id, form_id) references public.forms (company_id, id) on delete cascade
);
create index export_jobs_queue_idx on public.export_jobs (created_at) where status = 'queued';
create index export_jobs_user_idx on public.export_jobs (user_id, company_id, created_at desc);
alter table public.export_jobs enable row level security;

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('exports', 'exports', false, 104857600)
    on conflict (id) do nothing;
  end if;
end;
$$;

-- Mis exportaciones (lectura)
create or replace function public.list_my_export_jobs(p_company_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', j.id, 'formId', j.form_id, 'formName', f.name, 'format', j.format, 'status', j.status,
    'rowCount', j.row_count, 'fileName', j.file_name, 'error', j.error, 'description', to_jsonb(j.description),
    'createdAt', j.created_at, 'finishedAt', j.finished_at, 'expiresAt', j.expires_at) order by j.created_at desc), '[]'::jsonb)
  from (select * from public.export_jobs where user_id = auth.uid() and company_id = p_company_id
        order by created_at desc limit 30) j
  left join public.forms f on f.id = j.form_id;
$$;

-- Crear trabajo (comprueba el derecho de exportar como el usuario)
create or replace function public.svc_create_export_job(p_actor uuid, p_company_id uuid, p_form_id uuid, p_format text, p_params jsonb, p_description text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.act_as(p_actor);
  if not coalesce((app.form_rights(p_company_id, p_form_id) ->> 'export')::boolean, false) then
    perform app.raise_error('forbidden', 'No tienes permiso para exportar este formulario');
  end if;
  if (select count(*) from public.export_jobs where user_id = p_actor and status in ('queued', 'running')) >= 3 then
    perform app.raise_error('rate_limited', 'Ya tienes 3 exportaciones en proceso. Espera a que terminen');
  end if;
  insert into public.export_jobs (company_id, user_id, form_id, format, params, description)
  values (p_company_id, p_actor, p_form_id, p_format, coalesce(p_params, '{}'::jsonb), coalesce(p_description, '{}'))
  returning id into v_id;
  return v_id;
end;
$$;

-- Tomar el siguiente trabajo (reintenta los "running" abandonados > 15 min, hasta 3 intentos)
create or replace function public.svc_claim_export_job()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j record;
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  update public.export_jobs set status = 'failed', error = 'No se pudo completar después de varios intentos', finished_at = now()
   where status = 'running' and started_at < now() - interval '15 minutes' and attempts >= 3;
  select * into j from public.export_jobs
   where status = 'queued' or (status = 'running' and started_at < now() - interval '15 minutes')
   order by created_at limit 1 for update skip locked;
  if j.id is null then
    return null;
  end if;
  update public.export_jobs set status = 'running', started_at = now(), attempts = attempts + 1 where id = j.id;
  return jsonb_build_object('id', j.id, 'companyId', j.company_id, 'userId', j.user_id, 'formId', j.form_id,
                            'format', j.format, 'params', j.params, 'description', to_jsonb(j.description));
end;
$$;

create or replace function public.svc_finish_export_job(p_job_id uuid, p_ok boolean, p_file_path text, p_file_name text, p_rows int, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  j record;
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  update public.export_jobs
     set status = case when p_ok then 'done' else 'failed' end,
         file_path = p_file_path, file_name = p_file_name, row_count = p_rows, error = left(p_error, 500),
         finished_at = now(), expires_at = case when p_ok then now() + interval '7 days' end
   where id = p_job_id
   returning * into j;
  if j.id is null then
    return;
  end if;
  insert into public.notifications (company_id, user_id, type, title, body, dedupe_key)
  values (j.company_id, j.user_id, case when p_ok then 'export_ready' else 'export_failed' end,
          case when p_ok then 'Tu exportación está lista' else 'No se pudo generar tu exportación' end,
          case when p_ok then coalesce(p_rows, 0) || ' registro(s) · disponible 7 días' else left(p_error, 200) end,
          'export:' || j.id)
  on conflict (user_id, dedupe_key) do nothing;
end;
$$;

-- Descarga: solo el dueño, misma empresa, vigente
create or replace function public.svc_export_file(p_actor uuid, p_company_id uuid, p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j record;
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  select * into j from public.export_jobs where id = p_job_id and company_id = p_company_id and user_id = p_actor;
  if j.id is null or j.status <> 'done' or j.expires_at < now() then
    perform app.raise_error('not_found', 'La exportación no existe o ya caducó');
  end if;
  return jsonb_build_object('path', j.file_path, 'fileName', j.file_name);
end;
$$;

-- Caducados: devuelve rutas para borrar del bucket
create or replace function public.svc_expire_export_jobs()
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths text[];
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  with e as (
    update public.export_jobs set status = 'expired'
    where status = 'done' and expires_at < now()
    returning file_path
  )
  select coalesce(array_agg(file_path) filter (where file_path is not null), '{}') into v_paths from e;
  return v_paths;
end;
$$;

-- Lecturas COMO un usuario (para el proceso en segundo plano, que no tiene su token)
create or replace function public.svc_list_records_as(p_actor uuid, p_company_id uuid, p_form_id uuid, p_params jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.act_as(p_actor);
  return public.list_records(p_company_id, p_form_id, p_params);
end;
$$;

create or replace function public.svc_get_form_as(p_actor uuid, p_company_id uuid, p_form_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.act_as(p_actor);
  return public.get_form(p_company_id, p_form_id);
end;
$$;

revoke all on function public.svc_create_export_job(uuid, uuid, uuid, text, jsonb, text[]),
  public.svc_claim_export_job(), public.svc_finish_export_job(uuid, boolean, text, text, int, text),
  public.svc_export_file(uuid, uuid, uuid), public.svc_expire_export_jobs(),
  public.svc_list_records_as(uuid, uuid, uuid, jsonb), public.svc_get_form_as(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.svc_create_export_job(uuid, uuid, uuid, text, jsonb, text[]),
  public.svc_claim_export_job(), public.svc_finish_export_job(uuid, boolean, text, text, int, text),
  public.svc_export_file(uuid, uuid, uuid), public.svc_expire_export_jobs(),
  public.svc_list_records_as(uuid, uuid, uuid, jsonb), public.svc_get_form_as(uuid, uuid, uuid)
  to service_role;
revoke all on function public.list_my_export_jobs(uuid) from public, anon;
grant execute on function public.list_my_export_jobs(uuid) to authenticated;

commit;
