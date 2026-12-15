-- =====================================================================
-- IKARIS-SAAS · Migración 0003 · Roles, permisos y alcances
-- Modelo: catálogo global de permisos (modulo.accion) + roles por
-- empresa + permisos por rol con ALCANCE (own < team < department <
-- company). Un miembro puede tener varios roles; se toma el mayor alcance.
-- =====================================================================

create table public.permissions (
  key         text primary key check (key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  module      text not null,
  action      text not null,
  label       text not null,
  is_sensitive boolean not null default false,
  sort_order  int not null default 0
);

create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  key         text not null check (key ~ '^[a-z_]{2,40}$'),
  name        text not null check (length(trim(name)) between 2 and 80),
  description text,
  is_system   boolean not null default false,  -- plantilla inicial; editable salvo company_admin
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, key),
  unique (company_id, id)
);
create trigger roles_updated_at before update on public.roles
  for each row execute function app.set_updated_at();

create table public.role_permissions (
  company_id     uuid not null,
  role_id        uuid not null,
  permission_key text not null references public.permissions (key) on delete cascade,
  scope          text not null default 'company' check (scope in ('own', 'team', 'department', 'company')),
  primary key (role_id, permission_key),
  foreign key (company_id, role_id) references public.roles (company_id, id) on delete cascade
);
create index role_permissions_company_idx on public.role_permissions (company_id, permission_key);

create table public.member_roles (
  company_id uuid not null,
  member_id  uuid not null,
  role_id    uuid not null,
  granted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  primary key (member_id, role_id),
  foreign key (company_id, member_id) references public.company_members (company_id, id) on delete cascade,
  foreign key (company_id, role_id) references public.roles (company_id, id) on delete cascade
);
create index member_roles_company_idx on public.member_roles (company_id, role_id);

-- ---------------------------------------------------------------------
-- Catálogo inicial de permisos
-- ---------------------------------------------------------------------
insert into public.permissions (key, module, action, label, is_sensitive, sort_order) values
  ('dashboard.view',       'dashboard', 'view',    'Ver tablero',                       false, 10),
  ('forms.view',           'forms',     'view',    'Ver formularios',                   false, 20),
  ('forms.create',         'forms',     'create',  'Crear formularios',                 false, 21),
  ('forms.edit',           'forms',     'edit',    'Editar formularios',                false, 22),
  ('forms.delete',         'forms',     'delete',  'Desactivar formularios',            false, 23),
  ('responses.view',       'responses', 'view',    'Ver respuestas',                    false, 30),
  ('responses.create',     'responses', 'create',  'Capturar respuestas',               false, 31),
  ('responses.edit',       'responses', 'edit',    'Editar respuestas',                 false, 32),
  ('responses.submit',     'responses', 'submit',  'Enviar respuestas',                 false, 33),
  ('responses.approve',    'responses', 'approve', 'Aprobar respuestas',                false, 34),
  ('responses.reject',     'responses', 'reject',  'Rechazar o devolver respuestas',    false, 35),
  ('responses.delete',     'responses', 'delete',  'Eliminar respuestas',               false, 36),
  ('responses.restore',    'responses', 'restore', 'Restaurar respuestas',              false, 37),
  ('responses.export',     'responses', 'export',  'Exportar respuestas',               false, 38),
  ('org.view',             'org',       'view',    'Ver organización',                  false, 40),
  ('org.manage',           'org',       'manage',  'Administrar departamentos y equipos', false, 41),
  ('users.view',           'users',     'view',    'Ver usuarios',                      false, 50),
  ('users.manage',         'users',     'manage',  'Administrar usuarios',              false, 51),
  ('roles.manage',         'roles',     'manage',  'Administrar roles y permisos',      false, 52),
  ('audit.view',           'audit',     'view',    'Consultar auditoría',               false, 60),
  ('settings.manage',      'settings',  'manage',  'Administrar configuración',         false, 61),
  ('hr.view',              'hr',        'view',    'Ver expedientes (operativo)',       false, 70),
  ('hr.manage',            'hr',        'manage',  'Administrar expedientes',           false, 71),
  ('hr.sensitive.view',    'hr',        'view',    'Ver datos personales y salariales', true,  72),
  ('payroll.view',         'payroll',   'view',    'Ver nómina',                        true,  80),
  ('payroll.manage',       'payroll',   'manage',  'Preparar nómina',                   true,  81),
  ('payroll.approve',      'payroll',   'approve', 'Aprobar nómina',                    true,  82),
  ('budgets.view',         'budgets',   'view',    'Ver presupuestos',                  false, 90),
  ('budgets.manage',       'budgets',   'manage',  'Administrar presupuestos',          false, 91),
  ('budgets.approve',      'budgets',   'approve', 'Autorizar presupuestos y pagos',    false, 92);

-- ---------------------------------------------------------------------
-- Funciones auxiliares de autorización (esquema privado "app").
-- SECURITY DEFINER para poder leer membresías sin recursión de RLS.
-- Siempre usan auth.uid(): nunca confían en un usuario enviado por el cliente.
-- ---------------------------------------------------------------------

create or replace function app.scope_rank(p_scope text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_scope when 'own' then 1 when 'team' then 2 when 'department' then 3 when 'company' then 4 else 0 end;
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
      where p.id = auth.uid() and p.status = 'active'),
    false);
$$;

-- Empresas donde el usuario actual tiene membresía ACTIVA y la empresa está activa.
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
  where m.user_id = auth.uid() and m.status = 'active';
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
  where m.company_id = p_company_id and m.user_id = auth.uid() and m.status = 'active';
$$;

create or replace function app.is_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.current_member_id(p_company_id) is not null;
$$;

-- Mayor alcance que el usuario actual tiene para un permiso en una empresa.
create or replace function app.permission_scope(p_company_id uuid, p_permission text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select rp.scope
  from public.member_roles mr
  join public.role_permissions rp on rp.role_id = mr.role_id and rp.company_id = mr.company_id
  where mr.company_id = p_company_id
    and mr.member_id = app.current_member_id(p_company_id)
    and rp.permission_key = p_permission
  order by app.scope_rank(rp.scope) desc
  limit 1;
$$;

create or replace function app.has_permission(p_company_id uuid, p_permission text, p_min_scope text default 'own')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.scope_rank(app.permission_scope(p_company_id, p_permission)) >= app.scope_rank(p_min_scope), false);
$$;

-- Usuarios que comparten al menos una empresa con el usuario actual
-- (directorio visible). El superadministrador ve a todos.
create or replace function app.visible_user_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct m.user_id
  from public.company_members m
  where m.company_id in (select app.my_company_ids());
$$;

-- ¿Puede el usuario actual acceder a un registro según el alcance de su permiso?
--   own        -> el registro es suyo
--   team       -> suyo o de un miembro de alguno de sus equipos
--   department -> registro de su departamento (o suyo)
--   company    -> cualquier registro de la empresa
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
  if v_scope is null or v_me is null then
    return false;
  end if;
  if v_scope = 'company' then
    return true;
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

-- ---------------------------------------------------------------------
-- Plantilla de roles iniciales por empresa (ajustables después).
-- ---------------------------------------------------------------------
create or replace function app.seed_company_roles(p_company_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role uuid;
begin
  -- Administrador de empresa: todo, alcance empresa. No editable.
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'company_admin', 'Administrador de empresa', 'Control total de la empresa', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key, 'company' from public.permissions;

  -- Dirección: ve y aprueba todo lo operativo; sin nómina sensible por defecto.
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'direccion', 'Dirección', 'Supervisión y aprobación de la empresa', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key, 'company' from public.permissions
  where key in ('dashboard.view','forms.view','responses.view','responses.create','responses.submit',
                'responses.approve','responses.reject','responses.export','org.view','users.view',
                'audit.view','hr.view','budgets.view','budgets.approve','payroll.view','payroll.approve');

  -- Coordinación: su departamento.
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'coordinacion', 'Coordinación', 'Revisión y aprobación del departamento', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key,
         case when key in ('dashboard.view','forms.view','org.view') then 'company' else 'department' end
  from public.permissions
  where key in ('dashboard.view','forms.view','responses.view','responses.create','responses.edit',
                'responses.submit','responses.approve','responses.reject','responses.export',
                'org.view','users.view','hr.view','budgets.view');

  -- Recursos Humanos
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'rrhh', 'Recursos Humanos', 'Expedientes, incidencias y nómina (preparación)', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key,
         case when key in ('responses.view','responses.create','responses.edit','responses.submit') then 'own' else 'company' end
  from public.permissions
  where key in ('dashboard.view','forms.view','responses.view','responses.create','responses.edit',
                'responses.submit','org.view','org.manage','users.view','hr.view','hr.manage',
                'hr.sensitive.view','payroll.view','payroll.manage');

  -- Finanzas
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'finanzas', 'Finanzas', 'Presupuestos, gastos, pagos y validación financiera', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key, 'company' from public.permissions
  where key in ('dashboard.view','forms.view','responses.view','responses.create','responses.submit',
                'responses.approve','responses.reject','responses.export','org.view',
                'budgets.view','budgets.manage','budgets.approve','payroll.view');

  -- Colaborador: solo lo propio.
  insert into public.roles (company_id, key, name, description, is_system)
  values (p_company_id, 'colaborador', 'Colaborador', 'Captura y seguimiento de sus propias solicitudes', true)
  returning id into v_role;
  insert into public.role_permissions (company_id, role_id, permission_key, scope)
  select p_company_id, v_role, key, case when key in ('forms.view','org.view') then 'company' else 'own' end
  from public.permissions
  where key in ('dashboard.view','forms.view','responses.view','responses.create','responses.edit',
                'responses.submit','org.view');
end;
$$;
