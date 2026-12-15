-- =====================================================================
-- 002500 · Reporte de fallas, mantenimiento y reparaciones (taller)
--
-- Reutiliza el sistema de formularios: el encabezado del reporte es una
-- respuesta (records) de un formulario con kind = 'maintenance'. Folio,
-- empresa, borrador, envío, aprobación, archivos, historial, notificaciones
-- y exportaciones siguen siendo los mismos.
--
-- Se agrega:
--   1. Permisos: maintenance.view, maintenance.work, fleet.manage.
--   2. forms.kind ('generic' | 'maintenance').
--   3. Catálogo global de 26 sistemas con id estable (y la numeración
--      impresa alternativa de la hoja Reporte, solo como referencia).
--   4. Catálogo de unidades por empresa (fleet_units) y relación 'fleet_unit'.
--   5. Intervenciones (record_interventions): varias por reporte, con autor,
--      fechas, mano de obra (texto) y costo propio. Viven fuera de data
--      porque se agregan después del envío sin reiniciar la aprobación.
--   6. Archivos por intervención: record_files.intervention_id (mismo bucket).
--   7. Consulta con filtros e indicadores para Operaciones y Dirección.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Permisos
-- ---------------------------------------------------------------------
insert into public.permissions (key, module, action, label, is_sensitive, sort_order) values
  ('maintenance.view', 'maintenance', 'view', 'Consultar reportes de taller (seguimiento e indicadores)', false, 100),
  ('maintenance.work', 'maintenance', 'work', 'Registrar fallas, trabajos y mano de obra en reportes de taller', false, 101),
  ('fleet.manage',     'fleet',       'manage', 'Administrar catálogo de unidades', false, 102)
on conflict (key) do nothing;

-- Administrador de empresa: todos los permisos (como al crearlo).
insert into public.role_permissions (company_id, role_id, permission_key, scope)
select r.company_id, r.id, p.key, 'company'
from public.roles r cross join public.permissions p
where r.key = 'company_admin' and p.key in ('maintenance.view', 'maintenance.work', 'fleet.manage')
on conflict do nothing;
-- Dirección consulta todo; Coordinación su departamento.
insert into public.role_permissions (company_id, role_id, permission_key, scope)
select r.company_id, r.id, 'maintenance.view', case r.key when 'direccion' then 'company' else 'department' end
from public.roles r where r.key in ('direccion', 'coordinacion')
on conflict do nothing;

-- Empresas nuevas: los roles se crean después del alta; se agregan al crear el rol.
create or replace function app.after_role_insert_maintenance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.key in ('direccion', 'coordinacion') then
    insert into public.role_permissions (company_id, role_id, permission_key, scope)
    values (new.company_id, new.id, 'maintenance.view', case new.key when 'direccion' then 'company' else 'department' end)
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function app.after_role_insert_maintenance() from public, anon, authenticated;
drop trigger if exists roles_seed_maintenance on public.roles;
create trigger roles_seed_maintenance after insert on public.roles
  for each row execute function app.after_role_insert_maintenance();

-- ---------------------------------------------------------------------
-- 2. Tipo de formulario
-- ---------------------------------------------------------------------
alter table public.forms add column if not exists kind text not null default 'generic';
alter table public.forms drop constraint if exists forms_kind_valid;
alter table public.forms add constraint forms_kind_valid check (kind in ('generic', 'maintenance'));
create index if not exists forms_kind_idx on public.forms (company_id, kind);

-- ---------------------------------------------------------------------
-- 3. Catálogo de sistemas (global, solo lectura)
-- ---------------------------------------------------------------------
create table if not exists public.maintenance_systems (
  id          text primary key check (id ~ '^[a-z][a-z_]{1,39}$'),
  catalog_no  int not null unique check (catalog_no between 1 and 99),
  label       text not null,
  printed_no  int,          -- numeración impresa alternativa (hoja Reporte); null si no aparece
  is_active   boolean not null default true
);
alter table public.maintenance_systems enable row level security;
revoke all on public.maintenance_systems from anon, authenticated;

insert into public.maintenance_systems (id, catalog_no, label, printed_no) values
  ('aire_acondicionado', 1, 'Aire acondicionado', 1),
  ('termoking_preventivo', 2, 'Mant. Termoking preventivo', null),
  ('termoking_correctivo', 3, 'Mant. Termoking correctivo', null),
  ('hojalateria_pintura', 4, 'Hojalatería y pintura', 2),
  ('llantas_nuevas', 5, 'Llantas nuevas', 3),
  ('llantas_renovadas', 6, 'Llantas renovadas', null),
  ('rotulacion', 7, 'Rotulación', 4),
  ('frenos', 8, 'Sistema de frenos', 5),
  ('enfriamiento', 9, 'Sistema de enfriamiento', 8),
  ('inyeccion', 10, 'Sistema de inyección', 9),
  ('lubricacion', 11, 'Sistema de lubricación', 10),
  ('electrico', 12, 'Sistema eléctrico', 11),
  ('hidraulico', 13, 'Sistema hidráulico', 12),
  ('mantenimiento_agencia', 14, 'Mantenimiento agencia', 13),
  ('suspension_muelles', 15, 'Suspensión y muelles', 14),
  ('reparacion_accidente', 16, 'Reparación por accidente', 15),
  ('escape', 17, 'Sistema de escape', 16),
  ('motor', 18, 'Motor', 17),
  ('direccion', 19, 'Dirección', 18),
  ('clutch', 20, 'Clutch', 19),
  ('transmision', 21, 'Transmisión', 20),
  ('traccion', 22, 'Tracción', 21),
  ('ejes', 23, 'Ejes', 22),
  ('tapiceria', 24, 'Tapicería', 23),
  ('mantenimiento_llantas', 25, 'Mantenimiento de llantas', 24),
  ('grua_arrastre', 26, 'Servicio de grúa y arrastres', 25)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 4. Catálogo de unidades por empresa
-- ---------------------------------------------------------------------
create table if not exists public.fleet_units (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete restrict,
  unit_number  text not null check (length(trim(unit_number)) between 1 and 20),
  plates       text check (plates is null or length(plates) <= 20),
  description  text check (description is null or length(description) <= 160),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, unit_number)
);
create trigger fleet_units_updated_at before update on public.fleet_units
  for each row execute function app.set_updated_at();
alter table public.fleet_units enable row level security;
revoke all on public.fleet_units from anon, authenticated;

create or replace function public.list_fleet_units(p_company_id uuid, p_include_inactive boolean default false)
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
    select jsonb_agg(jsonb_build_object('id', u.id, 'unitNumber', u.unit_number, 'plates', u.plates,
             'description', u.description, 'isActive', u.is_active)
           order by length(u.unit_number), u.unit_number)
    from public.fleet_units u
    where u.company_id = p_company_id and (u.is_active or coalesce(p_include_inactive, false))), '[]'::jsonb);
end;
$$;

create or replace function public.admin_save_fleet_unit(
  p_company_id uuid, p_unit_id uuid, p_unit_number text, p_plates text, p_description text, p_is_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_permission(p_company_id, 'fleet.manage');
  if p_unit_id is null then
    insert into public.fleet_units (company_id, unit_number, plates, description, is_active)
    values (p_company_id, trim(p_unit_number), nullif(upper(trim(coalesce(p_plates, ''))), ''), nullif(trim(coalesce(p_description, '')), ''), coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.fleet_units
       set unit_number = trim(p_unit_number), plates = nullif(upper(trim(coalesce(p_plates, ''))), ''),
           description = nullif(trim(coalesce(p_description, '')), ''), is_active = coalesce(p_is_active, true)
     where id = p_unit_id and company_id = p_company_id
    returning id into v_id;
    if v_id is null then
      perform app.raise_error('not_found', 'La unidad no existe en esta empresa');
    end if;
  end if;
  perform app.audit(p_company_id, case when p_unit_id is null then 'fleet_unit.created' else 'fleet_unit.updated' end,
    'fleet_unit', v_id, 'Se guardó la unidad ' || trim(p_unit_number), '{}'::jsonb);
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe una unidad con ese número');
    return null;
  when check_violation then
    perform app.raise_error('invalid', 'Revisa el número, las placas y la descripción');
    return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Relaciones: unidades y reportes anteriores ya enviados
-- ---------------------------------------------------------------------
drop function if exists public.relation_options(uuid, text, uuid, text);
create or replace function public.relation_options(
  p_company_id uuid, p_target text, p_form_id uuid default null, p_search text default null, p_include_submitted boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  if not app.is_member(p_company_id) then
    perform app.raise_error('forbidden', 'No tienes acceso a esta empresa');
  end if;
  if p_target = 'member' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'label', coalesce(nullif(p.full_name, ''), p.email::text)) order by p.full_name)
      from public.company_members m join public.profiles p on p.id = m.user_id
      where m.company_id = p_company_id and m.status = 'active'
        and (v_search is null or p.full_name ilike '%' || v_search || '%' or p.email::text ilike '%' || v_search || '%')), '[]'::jsonb);
  elsif p_target = 'department' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.name) order by d.name)
      from public.departments d where d.company_id = p_company_id and d.is_active
        and (v_search is null or d.name ilike '%' || v_search || '%')), '[]'::jsonb);
  elsif p_target = 'fleet_unit' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', u.id,
               'label', 'Unidad ' || u.unit_number || coalesce(' · ' || u.plates, ''),
               'meta', jsonb_build_object('plates', u.plates, 'description', u.description))
             order by length(u.unit_number), u.unit_number)
      from public.fleet_units u where u.company_id = p_company_id and u.is_active
        and (v_search is null or u.unit_number ilike '%' || v_search || '%' or u.plates ilike '%' || v_search || '%')), '[]'::jsonb);
  elsif p_target = 'record' then
    -- Aprobados del formulario relacionado; con p_include_submitted también los enviados.
    return coalesce((select jsonb_agg(x.j) from (
      select jsonb_build_object('id', r.id, 'label', r.folio || coalesce(' · ' || (
          select r.data ->> (f ->> 'key') from public.form_versions v,
                 jsonb_array_elements(v.schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
          where v.id = r.form_version_id and f ->> 'type' in ('text') and not coalesce((f ->> 'sensitive')::boolean, false)
          limit 1), '')) as j
      from public.records r
      where r.company_id = p_company_id and r.form_id = p_form_id and r.deleted_at is null
        and (r.status = 'approved' or (coalesce(p_include_submitted, false) and r.status <> 'draft'))
        and (v_search is null or r.folio ilike '%' || v_search || '%' or r.data::text ilike '%' || v_search || '%')
        and app.can_view_record(r.id)
      order by r.created_at desc limit 50) x), '[]'::jsonb);
  end if;
  perform app.raise_error('invalid', 'Tipo de relación no válido');
  return null;
end;
$$;

create or replace function public.svc_check_relations(p_company_id uuid, p_refs jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  return coalesce((
    select jsonb_agg(x ->> 'key')
    from jsonb_array_elements(p_refs) x
    where not case x ->> 'target'
      when 'member' then exists (select 1 from public.company_members m where m.company_id = p_company_id and m.id::text = x ->> 'id')
      when 'department' then exists (select 1 from public.departments d where d.company_id = p_company_id and d.id::text = x ->> 'id')
      when 'fleet_unit' then exists (select 1 from public.fleet_units u where u.company_id = p_company_id and u.id::text = x ->> 'id')
      when 'record' then exists (select 1 from public.records r where r.company_id = p_company_id and r.id::text = x ->> 'id'
                                 and r.form_id::text = x ->> 'formId' and r.deleted_at is null)
      else false end), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Intervenciones
-- ---------------------------------------------------------------------
create table if not exists public.record_interventions (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null,
  record_id             uuid not null,
  seq                   int not null check (seq > 0),
  system_id             text not null references public.maintenance_systems (id),
  failure_description   text check (failure_description is null or length(failure_description) <= 3000),
  diagnosis             text check (diagnosis is null or length(diagnosis) <= 3000),
  solution              text check (solution is null or length(solution) <= 3000),
  labor_description     text check (labor_description is null or length(labor_description) <= 5000),
  responsible_member_id uuid,
  responsible_name      text check (responsible_name is null or length(responsible_name) <= 120),
  workshop_type         text not null default 'internal' check (workshop_type in ('internal', 'external')),
  workshop_name         text check (workshop_name is null or length(workshop_name) <= 160),
  started_on            date,
  finished_on           date,
  cost_amount           numeric(14,2) check (cost_amount is null or cost_amount >= 0),
  parts_amount          numeric(14,2) check (parts_amount is null or parts_amount >= 0),
  labor_amount          numeric(14,2) check (labor_amount is null or labor_amount >= 0),
  source_code           text check (source_code is null or length(source_code) <= 40),
  source_text           text check (source_text is null or length(source_text) <= 500),
  version               int not null default 1,
  created_by            uuid not null references public.profiles (id),
  updated_by            uuid references public.profiles (id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz,
  deleted_by            uuid references public.profiles (id),
  delete_reason         text,
  unique (company_id, id),
  unique (record_id, seq),
  foreign key (company_id, record_id) references public.records (company_id, id) on delete cascade,
  foreign key (company_id, responsible_member_id) references public.company_members (company_id, id),
  constraint interventions_dates check (finished_on is null or started_on is null or finished_on >= started_on),
  -- Con desglose, el costo es exactamente refacciones + mano de obra (nunca se suma dos veces).
  constraint interventions_cost_split check (
    (parts_amount is null and labor_amount is null)
    or (parts_amount is not null and labor_amount is not null and cost_amount = parts_amount + labor_amount)),
  constraint interventions_has_content check (coalesce(failure_description, diagnosis, solution, labor_description) is not null),
  constraint interventions_external_name check (workshop_type = 'internal' or workshop_name is not null)
);
create index if not exists record_interventions_record_idx on public.record_interventions (record_id) where deleted_at is null;
create index if not exists record_interventions_system_idx on public.record_interventions (company_id, system_id) where deleted_at is null;
create trigger record_interventions_updated_at before update on public.record_interventions
  for each row execute function app.set_updated_at();
alter table public.record_interventions enable row level security;
revoke all on public.record_interventions from anon, authenticated;

alter table public.record_files add column if not exists intervention_id uuid;
alter table public.record_files drop constraint if exists record_files_intervention_fk;
alter table public.record_files add constraint record_files_intervention_fk
  foreign key (company_id, intervention_id) references public.record_interventions (company_id, id);
create index if not exists record_files_intervention_idx on public.record_files (intervention_id) where intervention_id is not null and deleted_at is null;

-- ¿Puede el usuario actual registrar trabajos en este reporte?
-- Sí, si puede ver el reporte y además tiene el derecho de editarlo, o el
-- permiso maintenance.work con alcance suficiente (empresa, su departamento
-- o sus propios reportes). Nunca en reportes cancelados, rechazados o eliminados.
create or replace function app.can_work_record(p_record_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_scope text;
  v_dept uuid;
begin
  select rec.*, f.kind into r
  from public.records rec join public.forms f on f.id = rec.form_id
  where rec.id = p_record_id;
  if r.id is null or r.kind <> 'maintenance' or r.deleted_at is not null or r.status in ('cancelled', 'rejected') then
    return false;
  end if;
  if not app.can_view_record(p_record_id) then
    return false;
  end if;
  if 'edit' = any (app.record_actions(p_record_id)) then
    return true;
  end if;
  v_scope := app.permission_scope(r.company_id, 'maintenance.work');
  if v_scope = 'company' then return true; end if;
  if v_scope = 'department' then
    select department_id into v_dept from public.company_members where id = app.current_member_id(r.company_id);
    if v_dept is not null and v_dept = r.department_id then return true; end if;
  end if;
  return v_scope is not null and r.owner_user_id = auth.uid();
end;
$$;

create or replace function app.can_edit_intervention(p_intervention_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  i record;
begin
  select * into i from public.record_interventions where id = p_intervention_id and deleted_at is null;
  if i.id is null or not app.can_work_record(i.record_id) then
    return false;
  end if;
  return i.created_by = auth.uid()
      or 'edit' = any (app.record_actions(i.record_id))
      or app.has_permission(i.company_id, 'maintenance.work', 'company');
end;
$$;

create or replace function app.intervention_json(p_intervention_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id, 'seq', i.seq, 'systemId', i.system_id,
    'failureDescription', i.failure_description, 'diagnosis', i.diagnosis, 'solution', i.solution,
    'laborDescription', i.labor_description,
    'responsibleMemberId', i.responsible_member_id,
    'responsibleName', coalesce(i.responsible_name, (select coalesce(nullif(p.full_name, ''), p.email::text)
        from public.company_members m join public.profiles p on p.id = m.user_id where m.id = i.responsible_member_id)),
    'workshopType', i.workshop_type, 'workshopName', i.workshop_name,
    'startedOn', i.started_on, 'finishedOn', i.finished_on,
    'costAmount', i.cost_amount, 'partsAmount', i.parts_amount, 'laborAmount', i.labor_amount,
    'sourceCode', i.source_code, 'sourceText', i.source_text, 'version', i.version,
    'createdBy', i.created_by,
    'createdByName', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = i.created_by),
    'createdAt', i.created_at,
    'updatedByName', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = i.updated_by),
    'updatedAt', i.updated_at,
    'canEdit', app.can_edit_intervention(i.id),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'fileName', f.file_name, 'mimeType', f.mime_type,
                 'sizeBytes', f.size_bytes, 'createdAt', f.created_at) order by f.created_at)
               from public.record_files f where f.intervention_id = i.id and f.deleted_at is null), '[]'::jsonb))
  from public.record_interventions i where i.id = p_intervention_id;
$$;

create or replace function public.list_record_interventions(p_company_id uuid, p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.records r where r.id = p_record_id and r.company_id = p_company_id)
     or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  return jsonb_build_object(
    'canAdd', app.can_work_record(p_record_id),
    'items', coalesce((select jsonb_agg(app.intervention_json(i.id) order by i.seq)
                       from public.record_interventions i where i.record_id = p_record_id and i.deleted_at is null), '[]'::jsonb));
end;
$$;

create or replace function public.svc_save_intervention(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_intervention_id uuid, p_payload jsonb, p_expected_version int default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  old record;
  v_id uuid;
  v_seq int;
  v_parts numeric;
  v_labor numeric;
  v_cost numeric;
  v_new jsonb;
  v_old jsonb;
  v_changes jsonb;
  v_label text;
begin
  perform app.act_as(p_actor);
  if jsonb_typeof(p_payload) <> 'object' then
    perform app.raise_error('invalid', 'Datos no válidos');
  end if;
  -- Bloquea el reporte: numeración de partidas sin huecos ni duplicados.
  select * into r from public.records where id = p_record_id and company_id = p_company_id for update;
  if r.id is null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  if not exists (select 1 from public.maintenance_systems s where s.id = p_payload ->> 'systemId' and s.is_active) then
    perform app.raise_error('invalid', 'Selecciona un sistema válido');
  end if;
  v_parts := nullif(p_payload ->> 'partsAmount', '')::numeric;
  v_labor := nullif(p_payload ->> 'laborAmount', '')::numeric;
  v_cost := case when v_parts is not null and v_labor is not null then v_parts + v_labor
                 else nullif(p_payload ->> 'costAmount', '')::numeric end;
  if coalesce(v_parts, 0) < 0 or coalesce(v_labor, 0) < 0 or coalesce(v_cost, 0) < 0 then
    perform app.raise_error('invalid', 'Los importes no pueden ser negativos');
  end if;
  if (v_parts is null) <> (v_labor is null) then
    perform app.raise_error('invalid', 'Si desglosas el costo, captura refacciones y mano de obra');
  end if;

  if p_intervention_id is null then
    if not app.can_work_record(p_record_id) then
      perform app.raise_error('forbidden', 'No puedes registrar trabajos en este reporte');
    end if;
    select coalesce(max(seq), 0) + 1 into v_seq from public.record_interventions where record_id = p_record_id;
    insert into public.record_interventions (
      company_id, record_id, seq, system_id, failure_description, diagnosis, solution, labor_description,
      responsible_member_id, responsible_name, workshop_type, workshop_name, started_on, finished_on,
      cost_amount, parts_amount, labor_amount, source_code, source_text, created_by, updated_by)
    values (
      p_company_id, p_record_id, v_seq, p_payload ->> 'systemId',
      nullif(trim(p_payload ->> 'failureDescription'), ''), nullif(trim(p_payload ->> 'diagnosis'), ''),
      nullif(trim(p_payload ->> 'solution'), ''), nullif(trim(p_payload ->> 'laborDescription'), ''),
      nullif(p_payload ->> 'responsibleMemberId', '')::uuid, nullif(trim(p_payload ->> 'responsibleName'), ''),
      coalesce(nullif(p_payload ->> 'workshopType', ''), 'internal'), nullif(trim(p_payload ->> 'workshopName'), ''),
      nullif(p_payload ->> 'startedOn', '')::date, nullif(p_payload ->> 'finishedOn', '')::date,
      v_cost, v_parts, v_labor,
      nullif(trim(p_payload ->> 'sourceCode'), ''), nullif(trim(p_payload ->> 'sourceText'), ''), p_actor, p_actor)
    returning id into v_id;
    select label into v_label from public.maintenance_systems where id = p_payload ->> 'systemId';
    perform app.record_event(p_company_id, p_record_id, 'intervention_added',
      'Registró el trabajo #' || v_seq || ' · ' || v_label || case when r.status = 'approved' then ' (posterior a la aprobación)' else '' end,
      null, jsonb_build_object('intervencion', v_id));
    if r.owner_user_id <> p_actor then
      perform app.notify(p_company_id, array[r.owner_user_id], 'intervention_added', 'Nuevo trabajo en ' || r.folio,
        null, p_record_id, 'intervention:' || v_id);
    end if;
  else
    select * into old from public.record_interventions
    where id = p_intervention_id and record_id = p_record_id and company_id = p_company_id and deleted_at is null for update;
    if old.id is null then
      perform app.raise_error('not_found', 'El trabajo no existe');
    end if;
    if not app.can_edit_intervention(p_intervention_id) then
      perform app.raise_error('forbidden', 'No puedes modificar este trabajo');
    end if;
    if p_expected_version is not null and old.version <> p_expected_version then
      perform app.raise_error('conflict', 'Otra persona actualizó este trabajo. Recarga para ver los cambios');
    end if;
    v_old := app.intervention_json(p_intervention_id);
    update public.record_interventions set
      system_id = p_payload ->> 'systemId',
      failure_description = nullif(trim(p_payload ->> 'failureDescription'), ''),
      diagnosis = nullif(trim(p_payload ->> 'diagnosis'), ''),
      solution = nullif(trim(p_payload ->> 'solution'), ''),
      labor_description = nullif(trim(p_payload ->> 'laborDescription'), ''),
      responsible_member_id = nullif(p_payload ->> 'responsibleMemberId', '')::uuid,
      responsible_name = nullif(trim(p_payload ->> 'responsibleName'), ''),
      workshop_type = coalesce(nullif(p_payload ->> 'workshopType', ''), 'internal'),
      workshop_name = nullif(trim(p_payload ->> 'workshopName'), ''),
      started_on = nullif(p_payload ->> 'startedOn', '')::date,
      finished_on = nullif(p_payload ->> 'finishedOn', '')::date,
      cost_amount = v_cost, parts_amount = v_parts, labor_amount = v_labor,
      updated_by = p_actor, version = version + 1
    where id = p_intervention_id;
    v_id := p_intervention_id;
    v_new := app.intervention_json(v_id);
    select coalesce(jsonb_object_agg(k, jsonb_build_object('antes', v_old -> k, 'despues', v_new -> k)), '{}'::jsonb) into v_changes
    from unnest(array['systemId','failureDescription','diagnosis','solution','laborDescription','responsibleName','workshopType',
                      'workshopName','startedOn','finishedOn','costAmount','partsAmount','laborAmount']) k
    where v_old -> k is distinct from v_new -> k;
    if v_changes <> '{}'::jsonb then
      perform app.record_event(p_company_id, p_record_id, 'intervention_updated', 'Modificó el trabajo #' || old.seq, null,
        jsonb_build_object('intervencion', v_id, 'campos', (select jsonb_agg(k) from jsonb_object_keys(v_changes) k), 'valores', v_changes));
    end if;
  end if;
  return app.intervention_json(v_id);
exception
  when check_violation then
    perform app.raise_error('invalid', 'Revisa los datos del trabajo: fechas, importes y descripción');
    return null;
  when foreign_key_violation then
    perform app.raise_error('invalid', 'El responsable no pertenece a esta empresa');
    return null;
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    perform app.raise_error('invalid', 'Hay fechas o importes con formato no válido');
    return null;
end;
$$;

create or replace function public.svc_delete_intervention(
  p_actor uuid, p_company_id uuid, p_intervention_id uuid, p_expected_version int, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  i record;
begin
  perform app.act_as(p_actor);
  select * into i from public.record_interventions where id = p_intervention_id and company_id = p_company_id and deleted_at is null for update;
  if i.id is null or not app.can_edit_intervention(p_intervention_id) then
    perform app.raise_error('forbidden', 'No puedes quitar este trabajo');
  end if;
  if i.version <> p_expected_version then
    perform app.raise_error('conflict', 'Otra persona actualizó este trabajo. Recarga para ver los cambios');
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    perform app.raise_error('invalid', 'Escribe el motivo');
  end if;
  update public.record_interventions set deleted_at = now(), deleted_by = p_actor, delete_reason = trim(p_reason), version = version + 1
  where id = p_intervention_id;
  perform app.record_event(p_company_id, i.record_id, 'intervention_removed', 'Quitó el trabajo #' || i.seq, trim(p_reason),
    jsonb_build_object('intervencion', i.id));
end;
$$;

create or replace function public.svc_register_intervention_file(
  p_actor uuid, p_company_id uuid, p_intervention_id uuid, p_storage_path text, p_file_name text, p_mime_type text, p_size bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  i record;
  v_id uuid;
begin
  perform app.act_as(p_actor);
  select * into i from public.record_interventions where id = p_intervention_id and company_id = p_company_id and deleted_at is null;
  if i.id is null or not app.can_edit_intervention(p_intervention_id) then
    perform app.raise_error('forbidden', 'No puedes adjuntar archivos a este trabajo');
  end if;
  if p_storage_path not like p_company_id::text || '/' || i.record_id::text || '/%' then
    perform app.raise_error('invalid', 'Ruta de archivo no válida');
  end if;
  insert into public.record_files (company_id, record_id, field_key, storage_path, file_name, mime_type, size_bytes, uploaded_by, intervention_id)
  values (p_company_id, i.record_id, '__intervention', p_storage_path, p_file_name, p_mime_type, p_size, p_actor, i.id)
  returning id into v_id;
  perform app.record_event(p_company_id, i.record_id, 'file_added', 'Adjuntó ' || p_file_name || ' al trabajo #' || i.seq);
  return v_id;
end;
$$;

-- Quitar archivo: los de un trabajo siguen la regla del trabajo; el resto, la anterior.
create or replace function public.svc_remove_file(p_actor uuid, p_company_id uuid, p_file_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  perform app.act_as(p_actor);
  select * into f from public.record_files where id = p_file_id and company_id = p_company_id and deleted_at is null;
  if f.id is null
     or (f.intervention_id is null and not ('edit' = any (app.record_actions(f.record_id))))
     or (f.intervention_id is not null and not app.can_edit_intervention(f.intervention_id)) then
    perform app.raise_error('forbidden', 'No puedes quitar este archivo');
  end if;
  update public.record_files set deleted_at = now() where id = p_file_id;
  perform app.record_event(p_company_id, f.record_id, 'file_removed', 'Quitó ' || f.file_name);
end;
$$;

-- Marca de importación (vista previa confirmada por quien importa).
create or replace function public.svc_mark_imported(p_actor uuid, p_company_id uuid, p_record_id uuid, p_file_name text, p_notes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.act_as(p_actor);
  select * into r from public.records where id = p_record_id and company_id = p_company_id;
  if r.id is null or r.owner_user_id <> p_actor or r.status <> 'draft' then
    perform app.raise_error('forbidden', 'Solo quien importa puede marcar su borrador');
  end if;
  perform app.record_event(p_company_id, p_record_id, 'imported',
    'Se importó desde ' || left(coalesce(p_file_name, 'Excel'), 120) || ' (revisar antes de enviar)', null,
    jsonb_build_object('decisiones', coalesce(p_notes, '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Formularios: tipo en listados y creación desde plantilla
-- ---------------------------------------------------------------------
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
        'kind', f.kind,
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
    'kind', f.kind,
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

-- Duplicar conserva el tipo (un duplicado del reporte de taller sigue siéndolo).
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
  insert into public.forms (company_id, code, name, description, category, department_id, kind, draft_schema, draft_workflow, created_by, updated_by)
  values (p_company_id, upper(trim(p_code)), trim(p_name), f.description, f.category, f.department_id, f.kind, f.draft_schema, f.draft_workflow, p_actor, p_actor)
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

-- Crea el formulario de taller (borrador) desde la plantilla validada por la API.
create or replace function public.svc_create_maintenance_form(
  p_actor uuid, p_company_id uuid, p_code text, p_name text, p_description text, p_department_id uuid, p_schema jsonb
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
  perform app.require_permission(p_company_id, 'forms.create');
  if p_department_id is null or not exists (
    select 1 from public.departments d where d.id = p_department_id and d.company_id = p_company_id and d.is_active) then
    perform app.raise_error('invalid', 'Selecciona el departamento de Taller o Mantenimiento');
  end if;
  insert into public.forms (company_id, code, name, description, category, department_id, kind, draft_schema, draft_workflow, created_by, updated_by)
  values (p_company_id, upper(trim(p_code)), trim(p_name), nullif(trim(p_description), ''), 'Taller', p_department_id, 'maintenance',
          '{"sections":[]}'::jsonb, '{"steps":[]}'::jsonb, p_actor, p_actor)
  returning id into v_id;
  -- El reporte anterior se relaciona con el mismo formulario.
  update public.forms set draft_schema = replace(p_schema::text, '00000000-0000-4000-8000-000000000000', v_id::text)::jsonb
  where id = v_id;
  perform app.seed_form_access(p_company_id, v_id);
  perform app.audit(p_company_id, 'form.created', 'form', v_id, 'Se creó el formulario de taller ' || trim(p_name), '{}'::jsonb);
  return v_id;
exception
  when unique_violation then
    perform app.raise_error('conflict', 'Ya existe un formulario con esa clave');
    return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Consulta e indicadores (Operaciones y Dirección)
-- ---------------------------------------------------------------------

-- Reportes de taller visibles para el usuario actual, con filtros comunes.
-- Los campos sensibles que el usuario no puede ver se quitan de data.
create or replace function app.maintenance_base(p_company_id uuid, p_params jsonb)
returns table (
  id uuid, form_id uuid, form_name text, folio text, status text, data jsonb, owner_user_id uuid,
  version int, updated_at timestamptz, report_date date, repair_date date, unit_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from date := nullif(p_params ->> 'from', '')::date;
  v_to date := nullif(p_params ->> 'to', '')::date;
  v_search text := nullif(trim(coalesce(p_params ->> 'search', '')), '');
  v_resp text := nullif(trim(coalesce(p_params ->> 'responsible', '')), '');
  v_shop text := nullif(trim(coalesce(p_params ->> 'workshop', '')), '');
  v_open text[] := array['reportada', 'en_diagnostico', 'en_reparacion', 'esperando_refacciones'];
begin
  return query
  with visible as (
    select r.id, r.form_id, f.name as form_name, r.folio, r.status,
           r.data - app.hidden_keys(p_company_id, r.form_id, v.schema) as data,
           r.owner_user_id, r.version, r.updated_at
    from public.records r
    join public.forms f on f.id = r.form_id and f.company_id = r.company_id and f.kind = 'maintenance'
    join public.form_versions v on v.id = r.form_version_id
    where r.company_id = p_company_id and r.deleted_at is null
      and (nullif(p_params ->> 'formId', '') is null or r.form_id = (p_params ->> 'formId')::uuid)
      and app.can_view_record(r.id)
  )
  select x.id, x.form_id, x.form_name, x.folio, x.status, x.data, x.owner_user_id, x.version, x.updated_at,
         case when x.data ->> 'fecha_reporte' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'fecha_reporte')::date end,
         case when x.data ->> 'fecha_reparacion' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'fecha_reparacion')::date end,
         u.id
  from visible x
  left join public.fleet_units u on u.company_id = p_company_id and u.id::text = x.data ->> 'unidad'
  where (v_from is null or (x.data ->> 'fecha_reporte') >= v_from::text)
    and (v_to is null or (x.data ->> 'fecha_reporte') <= v_to::text)
    and (nullif(p_params ->> 'unitId', '') is null or x.data ->> 'unidad' = p_params ->> 'unitId')
    and (nullif(p_params ->> 'reportType', '') is null or coalesce(x.data -> 'tipo_reporte', '[]'::jsonb) ? (p_params ->> 'reportType'))
    and (nullif(p_params ->> 'status', '') is null or x.status = p_params ->> 'status')
    and (nullif(p_params ->> 'operationalStatus', '') is null
         or (p_params ->> 'operationalStatus' = 'abiertos' and coalesce(x.data ->> 'estado_operativo', 'reportada') = any (v_open) and x.status not in ('cancelled', 'rejected'))
         or x.data ->> 'estado_operativo' = p_params ->> 'operationalStatus')
    and (nullif(p_params ->> 'systemId', '') is null or exists (
          select 1 from public.record_interventions i where i.record_id = x.id and i.deleted_at is null and i.system_id = p_params ->> 'systemId'))
    and (v_resp is null or exists (
          select 1 from public.record_interventions i
          left join public.company_members m on m.id = i.responsible_member_id
          left join public.profiles p on p.id = m.user_id
          where i.record_id = x.id and i.deleted_at is null
            and (i.responsible_member_id::text = v_resp or i.responsible_name ilike '%' || v_resp || '%' or p.full_name ilike '%' || v_resp || '%')))
    and (v_shop is null or exists (
          select 1 from public.record_interventions i where i.record_id = x.id and i.deleted_at is null
            and (coalesce(i.workshop_name, 'Taller interno') ilike '%' || v_shop || '%'
                 or (v_shop in ('internal', 'external') and i.workshop_type = v_shop))))
    and (v_search is null or x.folio ilike '%' || v_search || '%' or u.unit_number ilike '%' || v_search || '%'
         or coalesce(x.data ->> 'placas', u.plates, '') ilike '%' || v_search || '%');
end;
$$;
revoke execute on function app.maintenance_base(uuid, jsonb) from public, anon;

create or replace function public.list_maintenance_reports(p_company_id uuid, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_export boolean := coalesce((p_params ->> 'export')::boolean, false);
  v_size int := least(greatest(coalesce((p_params ->> 'pageSize')::int, 25), 1), case when v_export then 5000 else 100 end);
  v_page int := greatest(coalesce((p_params ->> 'page')::int, 1), 1);
  v_sort text := coalesce(p_params ->> 'sort', 'fecha_reporte');
  v_desc boolean := coalesce(p_params ->> 'dir', 'desc') = 'desc';
  v_today date := (now() at time zone 'America/Mexico_City')::date;
  v_total int;
  v_items jsonb;
begin
  if not app.has_permission(p_company_id, 'maintenance.view') then
    perform app.raise_error('forbidden', 'No tienes permiso para consultar los reportes de taller');
  end if;
  if v_export and not app.has_permission(p_company_id, 'responses.export') then
    perform app.raise_error('forbidden', 'No tienes permiso para exportar');
  end if;

  with base as materialized (
    select b.* from app.maintenance_base(p_company_id, p_params) b
    -- En exportación solo cuentan los formularios con derecho a exportar (o los propios).
    where not v_export or b.owner_user_id = auth.uid()
       or coalesce((app.form_rights(p_company_id, b.form_id) ->> 'export')::boolean, false)
  ),
  ranked as (
    select b.*, t.repair_total,
           row_number() over (order by
             case when v_sort = 'fecha_reporte' and v_desc then b.report_date end desc nulls last,
             case when v_sort = 'fecha_reporte' and not v_desc then b.report_date end asc nulls last,
             case when v_sort = 'updated_at' and v_desc then b.updated_at end desc,
             case when v_sort = 'updated_at' and not v_desc then b.updated_at end asc,
             case when v_sort = 'folio' and v_desc then b.folio end desc,
             case when v_sort = 'folio' and not v_desc then b.folio end asc,
             case when v_sort = 'total' and v_desc then t.repair_total end desc nulls last,
             case when v_sort = 'total' and not v_desc then t.repair_total end asc nulls last,
             b.updated_at desc) as rn,
           count(*) over () as total_rows
    from base b
    left join lateral (select sum(i.cost_amount) as repair_total from public.record_interventions i
                       where i.record_id = b.id and i.deleted_at is null) t on true
  ),
  page as (
    select * from ranked where rn > (v_page - 1) * v_size and rn <= v_page * v_size
  )
  select coalesce((select max(total_rows) from ranked), 0)::int,
         coalesce(jsonb_agg(
           jsonb_build_object(
             'id', b.id, 'folio', b.folio, 'formId', b.form_id, 'formName', b.form_name, 'status', b.status,
             'operationalStatus', b.data ->> 'estado_operativo',
             'unitId', b.unit_id, 'unitNumber', u.unit_number,
             'plates', coalesce(nullif(b.data ->> 'placas', ''), u.plates),
             'reportDate', b.report_date, 'repairDate', b.repair_date,
             'reportTypes', coalesce(b.data -> 'tipo_reporte', '[]'::jsonb),
             'systems', coalesce(agg.systems, '[]'::jsonb),
             'responsibles', coalesce(agg.responsibles, '[]'::jsonb),
             'workshops', coalesce(agg.workshops, '[]'::jsonb),
             'interventions', coalesce(agg.n, 0),
             'repairTotal', coalesce(agg.repair_total, 0),
             'repairPending', coalesce(agg.pending, 0),
             'expensesTotal', exp.total,
             'expensesMissing', exp.missing,
             'daysInRepair', b.repair_date - b.report_date,
             'daysOpen', case when b.repair_date is null and b.status not in ('cancelled', 'rejected')
                              and coalesce(b.data ->> 'estado_operativo', '') not in ('terminada', 'cancelada')
                         then v_today - b.report_date end,
             'ownerName', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = b.owner_user_id),
             'updatedAt', greatest(b.updated_at, agg.last_change),
             'version', b.version)
           || case when v_export then jsonb_build_object(
                'data', b.data,
                'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', i.id, 'seq', i.seq, 'systemId', i.system_id, 'failureDescription', i.failure_description,
                    'diagnosis', i.diagnosis, 'solution', i.solution, 'laborDescription', i.labor_description,
                    'responsibleLabel', coalesce(i.responsible_name, (select coalesce(nullif(p.full_name, ''), p.email::text)
                       from public.company_members m join public.profiles p on p.id = m.user_id where m.id = i.responsible_member_id)),
                    'responsibleName', i.responsible_name,
                    'workshopType', i.workshop_type, 'workshopName', i.workshop_name,
                    'startedOn', i.started_on, 'finishedOn', i.finished_on, 'costAmount', i.cost_amount,
                    'partsAmount', i.parts_amount, 'laborAmount', i.labor_amount,
                    'sourceCode', i.source_code, 'sourceText', i.source_text,
                    'createdByName', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = i.created_by),
                    'createdAt', i.created_at) order by i.seq)
                  from public.record_interventions i where i.record_id = b.id and i.deleted_at is null), '[]'::jsonb))
              else '{}'::jsonb end
           order by b.rn), '[]'::jsonb)
  into v_total, v_items
  from page b
  left join public.fleet_units u on u.id = b.unit_id
  left join lateral (
    select count(*)::int as n,
           sum(i.cost_amount) as repair_total,
           count(*) filter (where i.cost_amount is null)::int as pending,
           jsonb_agg(distinct i.system_id) as systems,
           jsonb_agg(distinct coalesce(i.responsible_name, (select coalesce(nullif(p.full_name, ''), p.email::text)
               from public.company_members m join public.profiles p on p.id = m.user_id where m.id = i.responsible_member_id)))
             filter (where i.responsible_name is not null or i.responsible_member_id is not null) as responsibles,
           jsonb_agg(distinct case when i.workshop_type = 'external' then i.workshop_name else coalesce(i.workshop_name, 'Taller interno') end) as workshops,
           max(i.updated_at) as last_change
    from public.record_interventions i where i.record_id = b.id and i.deleted_at is null
  ) agg on true
  left join lateral (
    select sum(v)::numeric(14,2) as total, (4 - count(v))::int as missing
    from (select case when jsonb_typeof(b.data -> k) = 'number' then (b.data ->> k)::numeric end as v
          from unnest(array['gasto_vf', 'gasto_vc', 'gasto_vt', 'gasto_gen']) k) e
  ) exp on true;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end;
$$;

-- Indicadores. Definiciones (también en la pantalla):
--  openReports   : reportes visibles con estado operativo abierto, sin importar el periodo.
--  unitsInShop   : unidades DISTINTAS con un reporte abierto en diagnóstico, reparación o esperando refacciones.
--  repairCost    : suma de costos capturados de trabajos de reportes del periodo (cada trabajo una vez).
--  repairPending : trabajos de reportes del periodo sin costo capturado.
--  expensesTotal : suma de V-F, V-C, V-T y GEN. de reportes del periodo (una vez por reporte).
--  avgRepairDays : promedio de (fecha de reparación − fecha de reporte) de reportes del periodo con ambas fechas.
--  recurring     : unidad + sistema con 2 o más reportes distintos en el periodo.
create or replace function public.maintenance_kpis(p_company_id uuid, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now_params jsonb := coalesce(p_params, '{}'::jsonb) - 'from' - 'to' - 'operationalStatus' - 'status';
  v_open text[] := array['reportada', 'en_diagnostico', 'en_reparacion', 'esperando_refacciones'];
  v_shop text[] := array['en_diagnostico', 'en_reparacion', 'esperando_refacciones'];
  v_result jsonb;
begin
  if not app.has_permission(p_company_id, 'maintenance.view') then
    perform app.raise_error('forbidden', 'No tienes permiso para consultar los reportes de taller');
  end if;

  with now_rows as (
    select * from app.maintenance_base(p_company_id, v_now_params) b
    where b.status not in ('cancelled', 'rejected', 'draft')
      and coalesce(b.data ->> 'estado_operativo', 'reportada') = any (v_open)
  ),
  period as (
    select * from app.maintenance_base(p_company_id, coalesce(p_params, '{}'::jsonb)) b
    where b.status not in ('cancelled', 'rejected', 'draft')
  ),
  items as (
    select i.record_id, i.system_id, i.cost_amount, p.unit_id
    from public.record_interventions i join period p on p.id = i.record_id
    where i.deleted_at is null
  )
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_params ->> 'from', 'to', p_params ->> 'to'),
    'openReports', (select count(*) from now_rows),
    'unitsInShop', (select count(distinct unit_id) from now_rows where data ->> 'estado_operativo' = any (v_shop) and unit_id is not null),
    'repairCost', (select coalesce(sum(cost_amount), 0) from items),
    'repairPending', (select count(*) from items where cost_amount is null),
    'expensesTotal', (select coalesce(sum(case when jsonb_typeof(p.data -> k) = 'number' then (p.data ->> k)::numeric end), 0)
                      from period p, unnest(array['gasto_vf', 'gasto_vc', 'gasto_vt', 'gasto_gen']) k),
    'avgRepairDays', (select round(avg(repair_date - report_date)::numeric, 1) from period where repair_date is not null and report_date is not null),
    'avgRepairSample', (select count(*) from period where repair_date is not null and report_date is not null),
    'recurring', coalesce((select jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'unitNumber', u.unit_number, 'systemId', x.system_id, 'reports', x.n) order by x.n desc, u.unit_number)
                  from (select unit_id, system_id, count(distinct record_id)::int as n from items where unit_id is not null
                        group by unit_id, system_id having count(distinct record_id) >= 2 order by 3 desc limit 10) x
                  join public.fleet_units u on u.id = x.unit_id), '[]'::jsonb),
    'reincidenceFlagged', (select count(*) from period where data ->> 'reincidencia' = 'si')
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Permisos de ejecución
-- ---------------------------------------------------------------------
revoke all on function
  public.list_fleet_units(uuid, boolean), public.admin_save_fleet_unit(uuid, uuid, text, text, text, boolean),
  public.relation_options(uuid, text, uuid, text, boolean), public.list_record_interventions(uuid, uuid),
  public.list_maintenance_reports(uuid, jsonb), public.maintenance_kpis(uuid, jsonb)
from public, anon;
grant execute on function
  public.list_fleet_units(uuid, boolean), public.admin_save_fleet_unit(uuid, uuid, text, text, text, boolean),
  public.relation_options(uuid, text, uuid, text, boolean), public.list_record_interventions(uuid, uuid),
  public.list_maintenance_reports(uuid, jsonb), public.maintenance_kpis(uuid, jsonb)
to authenticated, service_role;

revoke all on function
  public.svc_save_intervention(uuid, uuid, uuid, uuid, jsonb, int), public.svc_delete_intervention(uuid, uuid, uuid, int, text),
  public.svc_register_intervention_file(uuid, uuid, uuid, text, text, text, bigint), public.svc_remove_file(uuid, uuid, uuid),
  public.svc_mark_imported(uuid, uuid, uuid, text, jsonb), public.svc_create_maintenance_form(uuid, uuid, text, text, text, uuid, jsonb),
  public.svc_duplicate_form(uuid, uuid, uuid, text, text), public.svc_check_relations(uuid, jsonb)
from public, anon, authenticated;
grant execute on function
  public.svc_save_intervention(uuid, uuid, uuid, uuid, jsonb, int), public.svc_delete_intervention(uuid, uuid, uuid, int, text),
  public.svc_register_intervention_file(uuid, uuid, uuid, text, text, text, bigint), public.svc_remove_file(uuid, uuid, uuid),
  public.svc_mark_imported(uuid, uuid, uuid, text, jsonb), public.svc_create_maintenance_form(uuid, uuid, text, text, text, uuid, jsonb),
  public.svc_duplicate_form(uuid, uuid, uuid, text, text), public.svc_check_relations(uuid, jsonb)
to service_role;

grant execute on function app.can_work_record(uuid), app.can_edit_intervention(uuid), app.intervention_json(uuid),
  app.maintenance_base(uuid, jsonb) to authenticated, service_role;


-- ---------------------------------------------------------------------
-- 10. Campos de seguimiento (tracking): se actualizan después del envío sin
-- reiniciar la aprobación, igual que los campos "Estado personalizado".
-- svc_save_record se reproduce de la migración 001800 con un único cambio:
-- también excluye los campos de seguimiento y calculados al decidir si se
-- reinicia la revisión.
-- ---------------------------------------------------------------------
create or replace function public.svc_save_record(
  p_actor uuid, p_company_id uuid, p_form_id uuid, p_record_id uuid, p_data jsonb,
  p_expected_version int, p_submit boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  r record;
  v_rights jsonb;
  v_id uuid;
  v_member uuid;
  v_changed text[];
  v_hidden text[];
  v_schema jsonb;
  v_owner boolean;
  v_reset boolean := false;
  v_status_keys text[];
begin
  perform app.act_as(p_actor);
  if jsonb_typeof(p_data) <> 'object' then
    perform app.raise_error('invalid', 'Datos no válidos');
  end if;
  v_rights := app.form_rights(p_company_id, p_form_id);

  if p_record_id is null then
    select * into f from public.forms where id = p_form_id and company_id = p_company_id;
    if f.id is null or f.status <> 'published' or f.current_version_id is null then
      perform app.raise_error('invalid', 'El formulario no está publicado');
    end if;
    if not (v_rights ->> 'respond')::boolean then
      perform app.raise_error('forbidden', 'No tienes permiso para responder este formulario');
    end if;
    v_member := app.current_member_id(p_company_id);
    insert into public.records (company_id, form_id, form_version_id, folio, data, owner_user_id, department_id, created_by, updated_by)
    values (p_company_id, p_form_id, f.current_version_id, app.next_folio(p_company_id), p_data, p_actor,
            (select department_id from public.company_members where id = v_member), p_actor, p_actor)
    returning id into v_id;
    perform app.record_event(p_company_id, v_id, 'created', 'Se creó el registro');
  else
    select * into r from public.records where id = p_record_id and company_id = p_company_id and form_id = p_form_id for update;
    if r.id is null or r.deleted_at is not null then
      perform app.raise_error('not_found', 'El registro no existe');
    end if;
    if r.version <> p_expected_version then
      perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
    end if;
    v_owner := r.owner_user_id = p_actor;
    if not ((v_owner and r.status in ('draft', 'returned')) or ((v_rights ->> 'edit')::boolean and r.status <> 'cancelled')) then
      perform app.raise_error('forbidden', 'No puedes editar este registro en su estado actual');
    end if;
    select schema into v_schema from public.form_versions where id = r.form_version_id;
    v_hidden := app.hidden_keys(p_company_id, p_form_id, v_schema);
    select coalesce(array_agg(k), '{}') into v_changed
    from (select jsonb_object_keys(r.data) k union select jsonb_object_keys(p_data)) keys
    where r.data -> k is distinct from p_data -> k;

    update public.records set data = p_data, updated_by = p_actor, version = version + 1 where id = p_record_id;
    v_id := p_record_id;
    if array_length(v_changed, 1) > 0 then
      perform app.record_event(p_company_id, v_id, 'updated', 'Se modificó el registro', null,
        jsonb_build_object('campos', to_jsonb(v_changed),
          'valores', coalesce((select jsonb_object_agg(k, jsonb_build_object('antes', r.data -> k, 'despues', p_data -> k))
                               from unnest(v_changed) k where not (k = any (v_hidden))), '{}'::jsonb)));
      -- Editar una solicitud en revisión o aprobada invalida la aprobación y reinicia la revisión.
      -- Los campos "Estado personalizado" y los marcados como "de seguimiento" (002500) no invalidan
      -- la aprobación; los calculados tampoco cuentan por sí mismos (dependen de los demás campos).
      select coalesce(array_agg(fld ->> 'key'), '{}') into v_status_keys
      from jsonb_array_elements(v_schema -> 'sections') sec, jsonb_array_elements(sec -> 'fields') fld
      where fld ->> 'type' in ('status_select', 'calculated') or coalesce((fld ->> 'tracking')::boolean, false);
      if r.status in ('in_review', 'approved') and exists (select 1 from unnest(v_changed) k where not (k = any (v_status_keys))) then
        v_reset := true;
        update public.records set revision = revision + 1 where id = v_id;
        perform app.record_event(p_company_id, v_id, 'approval_reset',
          case when r.status = 'approved' then 'La aprobación anterior quedó sin efecto por la modificación; se inicia una nueva revisión'
               else 'La revisión se reinició por la modificación' end);
        perform app.start_review(v_id);
        perform app.notify(p_company_id, array[r.owner_user_id], 'record_modified', 'Modificaron tu solicitud ' || r.folio,
          'Se reinició la revisión', v_id, 'modified:' || v_id || ':' || (r.version + 1));
      elsif not v_owner then
        perform app.notify(p_company_id, array[r.owner_user_id], 'record_modified', 'Modificaron tu solicitud ' || r.folio,
          null, v_id, 'modified:' || v_id || ':' || (r.version + 1));
      end if;
    end if;
  end if;

  if p_submit and not v_reset then
    select * into r from public.records where id = v_id;
    if r.owner_user_id <> p_actor or r.status not in ('draft', 'returned') then
      perform app.raise_error('forbidden', 'Solo quien creó el registro puede enviarlo');
    end if;
    if r.status = 'returned' then
      update public.records set revision = revision + 1 where id = v_id;
      perform app.record_event(p_company_id, v_id, 'resubmitted', 'Se reenvió después de correcciones');
    else
      perform app.record_event(p_company_id, v_id, 'submitted', 'Se envió a revisión');
    end if;
    perform app.start_review(v_id);
  end if;

  return (select jsonb_build_object('id', id, 'folio', folio, 'status', status, 'version', version) from public.records where id = v_id);
end;
$$;

create or replace function public.svc_set_tracking_fields(
  p_actor uuid, p_company_id uuid, p_record_id uuid, p_values jsonb, p_expected_version int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_schema jsonb;
  v_hidden text[];
  v_allowed text[];
  v_key text;
  v_changes jsonb := '{}'::jsonb;
  v_data jsonb;
  v_field jsonb;
begin
  perform app.act_as(p_actor);
  if jsonb_typeof(p_values) <> 'object' then
    perform app.raise_error('invalid', 'Datos no válidos');
  end if;
  select * into r from public.records where id = p_record_id and company_id = p_company_id for update;
  if r.id is null or r.deleted_at is not null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  if r.version <> p_expected_version then
    perform app.raise_error('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
  end if;
  if not ('edit' = any (app.record_actions(p_record_id)) or app.can_work_record(p_record_id)) then
    perform app.raise_error('forbidden', 'No puedes actualizar el seguimiento de este registro');
  end if;
  select schema into v_schema from public.form_versions where id = r.form_version_id;
  v_hidden := app.hidden_keys(p_company_id, r.form_id, v_schema);
  select coalesce(array_agg(fld ->> 'key'), '{}') into v_allowed
  from jsonb_array_elements(v_schema -> 'sections') sec, jsonb_array_elements(sec -> 'fields') fld
  where (fld ->> 'type' in ('status_select', 'calculated') or coalesce((fld ->> 'tracking')::boolean, false))
    and not ((fld ->> 'key') = any (v_hidden));
  v_data := r.data;
  for v_key in select jsonb_object_keys(p_values) loop
    if not (v_key = any (v_allowed)) then
      perform app.raise_error('forbidden', 'El campo «' || v_key || '» no es de seguimiento');
    end if;
    select fld into v_field from jsonb_array_elements(v_schema -> 'sections') sec, jsonb_array_elements(sec -> 'fields') fld
    where fld ->> 'key' = v_key limit 1;
    if v_field ->> 'type' = 'status_select' and jsonb_typeof(p_values -> v_key) <> 'null'
       and not exists (select 1 from jsonb_array_elements(v_field -> 'options') o where o ->> 'value' = p_values ->> v_key) then
      perform app.raise_error('invalid', 'Selecciona una opción válida');
    end if;
    if v_data -> v_key is distinct from p_values -> v_key and not (v_data -> v_key is null and jsonb_typeof(p_values -> v_key) = 'null') then
      v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('antes', v_data -> v_key, 'despues', p_values -> v_key));
      v_data := case when jsonb_typeof(p_values -> v_key) = 'null' then v_data - v_key else jsonb_set(v_data, array[v_key], p_values -> v_key) end;
    end if;
  end loop;
  if v_changes = '{}'::jsonb then
    return jsonb_build_object('id', r.id, 'folio', r.folio, 'status', r.status, 'version', r.version);
  end if;
  update public.records set data = v_data, updated_by = p_actor, version = version + 1 where id = p_record_id;
  perform app.record_event(p_company_id, p_record_id, 'field_updated', 'Actualizó el seguimiento', null,
    jsonb_build_object('campos', (select jsonb_agg(k) from jsonb_object_keys(v_changes) k), 'valores', v_changes));
  if r.owner_user_id <> p_actor then
    perform app.notify(p_company_id, array[r.owner_user_id], 'record_modified', 'Actualizaron el seguimiento de ' || r.folio,
      null, p_record_id, 'tracking:' || p_record_id || ':' || (r.version + 1));
  end if;
  return (select jsonb_build_object('id', id, 'folio', folio, 'status', status, 'version', version) from public.records where id = p_record_id);
end;
$$;
revoke all on function public.svc_set_tracking_fields(uuid, uuid, uuid, jsonb, int), public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean) from public, anon, authenticated;
grant execute on function public.svc_set_tracking_fields(uuid, uuid, uuid, jsonb, int), public.svc_save_record(uuid, uuid, uuid, uuid, jsonb, int, boolean) to service_role;

-- =====================================================================
-- 11. get_record: misma función de 20261209001100 (copiada sin cambios de
--     lógica) + form.kind, para que la interfaz sepa si es reporte de taller.
-- =====================================================================
create or replace function public.get_record(p_company_id uuid, p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_version record;
  v_hidden text[];
  v_form record;
begin
  select * into r from public.records where id = p_record_id and company_id = p_company_id;
  if r.id is null or not app.can_view_record(p_record_id) then
    perform app.raise_error('not_found', 'El registro no existe o no tienes acceso');
  end if;
  select * into v_version from public.form_versions where id = r.form_version_id;
  select id, name, code, kind into v_form from public.forms where id = r.form_id;
  v_hidden := app.hidden_keys(p_company_id, r.form_id, v_version.schema);

  return jsonb_build_object(
    'id', r.id, 'folio', r.folio, 'status', r.status, 'revision', r.revision, 'version', r.version,
    'form', jsonb_build_object('id', v_form.id, 'name', v_form.name, 'code', v_form.code, 'kind', v_form.kind),
    'formVersion', jsonb_build_object('id', v_version.id, 'version', v_version.version,
                                      'schema', app.visible_schema(v_version.schema, v_hidden)),
    'data', r.data - v_hidden,
    'hiddenKeys', to_jsonb(v_hidden),
    'owner', (select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email::text), 'email', p.email) from public.profiles p where p.id = r.owner_user_id),
    'department', (select jsonb_build_object('id', d.id, 'name', d.name) from public.departments d where d.id = r.department_id),
    'createdBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = r.created_by),
    'updatedBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = r.updated_by),
    'createdAt', r.created_at, 'updatedAt', r.updated_at, 'submittedAt', r.submitted_at, 'decidedAt', r.decided_at,
    'deletedAt', r.deleted_at, 'deleteReason', r.delete_reason,
    'currentStep', r.current_step,
    'steps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s ->> 'id', 'name', s ->> 'name', 'approverLabel', app.step_approver_label(p_company_id, s),
        'dueHours', s -> 'dueHours',
        'state', case
           when a.decision is not null then a.decision
           when r.status = 'in_review' and r.current_step = (o - 1) then 'current'
           else 'pending' end,
        'decidedBy', (select coalesce(nullif(p.full_name, ''), p.email::text) from public.profiles p where p.id = a.actor_id),
        'decidedAt', a.created_at, 'comment', a.comment,
        'assignees', case when r.status = 'in_review' and r.current_step = (o - 1) then (
            select coalesce(jsonb_agg(coalesce(nullif(p.full_name, ''), p.email::text)), '[]'::jsonb)
            from public.profiles p where p.id in (select app.step_approver_user_ids(p_company_id, s, r.department_id))) end,
        'dueAt', case when r.status = 'in_review' and r.current_step = (o - 1) and (s ->> 'dueHours') is not null
                      then r.step_started_at + make_interval(hours => (s ->> 'dueHours')::int) end
      ) order by o)
      from jsonb_array_elements(r.steps) with ordinality as t(s, o)
      left join public.record_approvals a on a.record_id = r.id and a.revision = r.revision and a.step_id = s ->> 'id'), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'type', e.type, 'summary', e.summary, 'comment', e.comment,
               'changes', e.changes, 'actorName', coalesce(nullif(p.full_name, ''), p.email::text, 'Sistema'), 'createdAt', e.created_at) order by e.created_at, e.id)
      from public.record_events e left join public.profiles p on p.id = e.actor_id where e.record_id = r.id), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'authorName', coalesce(nullif(p.full_name, ''), p.email::text),
               'authorId', c.author_id, 'createdAt', c.created_at) order by c.created_at)
      from public.record_comments c left join public.profiles p on p.id = c.author_id where c.record_id = r.id), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'fieldKey', f.field_key, 'fileName', f.file_name, 'mimeType', f.mime_type,
               'sizeBytes', f.size_bytes, 'createdAt', f.created_at) order by f.created_at)
      from public.record_files f where f.record_id = r.id and f.deleted_at is null and not (f.field_key = any (v_hidden))), '[]'::jsonb),
    'actions', to_jsonb(app.record_actions(p_record_id)),
    'rights', app.form_rights(p_company_id, r.form_id)
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
