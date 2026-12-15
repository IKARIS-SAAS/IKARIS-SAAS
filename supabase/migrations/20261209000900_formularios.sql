-- =====================================================================
-- IKARIS-SAAS · Migración 0009 · Formularios dinámicos
--  - forms: definición con borrador editable (draft_schema/draft_workflow)
--  - form_versions: versión publicada INMUTABLE; cada respuesta apunta a una
--  - form_access: quién responde, ve, edita, exporta (por rol, depto o persona)
-- =====================================================================

create table public.forms (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies (id) on delete restrict,
  code               text not null check (code ~ '^[A-Z0-9_]{2,20}$'),
  name               text not null check (length(trim(name)) between 2 and 120),
  description        text check (description is null or length(description) <= 500),
  category           text check (category is null or length(category) <= 60),
  status             text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  draft_schema       jsonb not null default '{"sections":[]}'::jsonb,
  draft_workflow     jsonb not null default '{"steps":[]}'::jsonb,
  current_version_id uuid,
  has_unpublished_changes boolean not null default true,
  created_by         uuid references public.profiles (id),
  updated_by         uuid references public.profiles (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, code)
);
create trigger forms_updated_at before update on public.forms
  for each row execute function app.set_updated_at();

create table public.form_versions (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null,
  form_id      uuid not null,
  version      int not null check (version > 0),
  schema       jsonb not null,
  workflow     jsonb not null,
  published_by uuid references public.profiles (id),
  published_at timestamptz not null default now(),
  unique (form_id, version),
  unique (company_id, id),
  foreign key (company_id, form_id) references public.forms (company_id, id) on delete cascade
);

alter table public.forms
  add foreign key (company_id, current_version_id) references public.form_versions (company_id, id);

-- Las versiones publicadas no se modifican nunca.
create or replace function app.form_versions_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Una versión publicada no se puede modificar';
end;
$$;
create trigger form_versions_no_update before update on public.form_versions
  for each row execute function app.form_versions_immutable();

create table public.form_access (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null,
  form_id            uuid not null,
  principal_type     text not null check (principal_type in ('role', 'department', 'member')),
  principal_id       uuid not null,
  can_respond        boolean not null default false,
  view_scope         text not null default 'none' check (view_scope in ('none', 'own', 'department', 'company')),
  can_edit           boolean not null default false,
  can_export         boolean not null default false,
  can_view_sensitive boolean not null default false,
  unique (form_id, principal_type, principal_id),
  foreign key (company_id, form_id) references public.forms (company_id, id) on delete cascade
);
create index form_access_company_idx on public.form_access (company_id, principal_type, principal_id);

alter table public.forms enable row level security;
alter table public.form_versions enable row level security;
alter table public.form_access enable row level security;
-- Sin GRANT a authenticated: se leen y escriben solo mediante funciones.
revoke all on public.forms, public.form_versions, public.form_access from anon, authenticated;

-- ---------------------------------------------------------------------
-- Derechos efectivos del usuario actual sobre un formulario
-- ---------------------------------------------------------------------
create or replace function app.form_rights(p_company_id uuid, p_form_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.current_member_id(p_company_id);
  v_dept uuid;
  v_result jsonb;
begin
  if not app.is_member(p_company_id) then
    return jsonb_build_object('respond', false, 'view', 'none', 'edit', false, 'export', false, 'sensitive', false, 'manage', false);
  end if;
  -- Administradores de formularios y superadministradores: todo.
  if app.has_permission(p_company_id, 'forms.edit', 'company') then
    return jsonb_build_object('respond', true, 'view', 'company', 'edit', true, 'export', true, 'sensitive', true, 'manage', true);
  end if;
  select department_id into v_dept from public.company_members where id = v_member;

  select jsonb_build_object(
    'respond',   coalesce(bool_or(a.can_respond), false),
    'view',      coalesce((array['none','own','department','company'])[max(case a.view_scope when 'none' then 1 when 'own' then 2 when 'department' then 3 else 4 end)], 'none'),
    'edit',      coalesce(bool_or(a.can_edit), false),
    'export',    coalesce(bool_or(a.can_export), false),
    'sensitive', coalesce(bool_or(a.can_view_sensitive), false),
    'manage',    false)
  into v_result
  from public.form_access a
  where a.company_id = p_company_id and a.form_id = p_form_id
    and (
      (a.principal_type = 'member' and a.principal_id = v_member)
      or (a.principal_type = 'department' and a.principal_id = v_dept)
      or (a.principal_type = 'role' and a.principal_id in (select mr.role_id from public.member_roles mr where mr.member_id = v_member))
    );
  return v_result;
end;
$$;

-- Accesos iniciales al crear un formulario (se ajustan después en la pestaña Permisos).
create or replace function app.seed_form_access(p_company_id uuid, p_form_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export, can_view_sensitive)
  select p_company_id, p_form_id, 'role', r.id,
         true,
         case r.key when 'colaborador' then 'own' when 'rrhh' then 'own' when 'coordinacion' then 'department' else 'company' end,
         r.key = 'company_admin',
         r.key in ('company_admin', 'direccion', 'finanzas', 'coordinacion'),
         r.key in ('company_admin', 'direccion')
  from public.roles r where r.company_id = p_company_id
  on conflict do nothing;
$$;
