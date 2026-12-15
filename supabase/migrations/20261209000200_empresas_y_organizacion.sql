-- =====================================================================
-- IKARIS-SAAS · Migración 0002 · Empresas, perfiles y organización
-- Patrón de aislamiento: cada tabla de empresa tiene company_id y una
-- llave única (company_id, id). Las relaciones entre tablas de empresa
-- usan llaves foráneas COMPUESTAS (company_id, x_id), de modo que la
-- base de datos impide vincular un registro con otro de otra empresa.
-- =====================================================================

create table public.companies (
  id            uuid primary key default gen_random_uuid(),
  slug          extensions.citext not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name          text not null check (length(trim(name)) between 2 and 120),
  legal_name    text,
  tax_id        text,
  folio_prefix  text not null unique check (folio_prefix ~ '^[A-Z]{2,6}$'),
  status        text not null default 'active' check (status in ('active', 'suspended')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger companies_updated_at before update on public.companies
  for each row execute function app.set_updated_at();

-- Perfil de usuario del sistema (1:1 con auth.users).
-- Un TRABAJADOR (RH) es otra entidad: puede existir sin usuario.
create table public.profiles (
  id                 uuid primary key references auth.users (id) on delete cascade,
  email              extensions.citext not null,
  full_name          text not null default '' check (length(full_name) <= 160),
  is_platform_admin  boolean not null default false,
  status             text not null default 'active' check (status in ('active', 'disabled')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index profiles_email_idx on public.profiles (email);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();

-- Crea el perfil automáticamente al registrarse/invitar un usuario en Auth.
create or replace function app.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_auth_user();

-- Departamentos
create table public.departments (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete restrict,
  name        text not null check (length(trim(name)) between 2 and 120),
  code        text check (code is null or code ~ '^[A-Z0-9_-]{1,16}$'),
  parent_id   uuid,
  manager_member_id uuid,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, name),
  foreign key (company_id, parent_id) references public.departments (company_id, id)
);
create trigger departments_updated_at before update on public.departments
  for each row execute function app.set_updated_at();

-- Puestos
create table public.positions (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete restrict,
  department_id uuid,
  name          text not null check (length(trim(name)) between 2 and 120),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, name),
  foreign key (company_id, department_id) references public.departments (company_id, id)
);
create trigger positions_updated_at before update on public.positions
  for each row execute function app.set_updated_at();

-- Membresía: asignación EXPLÍCITA de un usuario a una empresa.
create table public.company_members (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete restrict,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  status         text not null default 'active' check (status in ('invited', 'active', 'inactive')),
  department_id  uuid,
  position_id    uuid,
  invited_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deactivated_at timestamptz,
  unique (company_id, user_id),
  unique (company_id, id),
  foreign key (company_id, department_id) references public.departments (company_id, id),
  foreign key (company_id, position_id) references public.positions (company_id, id)
);
create index company_members_user_idx on public.company_members (user_id) where status = 'active';
create index company_members_department_idx on public.company_members (company_id, department_id);
create trigger company_members_updated_at before update on public.company_members
  for each row execute function app.set_updated_at();

alter table public.departments
  add foreign key (company_id, manager_member_id) references public.company_members (company_id, id);

-- Equipos
create table public.teams (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete restrict,
  department_id  uuid,
  name           text not null check (length(trim(name)) between 2 and 120),
  lead_member_id uuid,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, name),
  foreign key (company_id, department_id) references public.departments (company_id, id),
  foreign key (company_id, lead_member_id) references public.company_members (company_id, id)
);
create trigger teams_updated_at before update on public.teams
  for each row execute function app.set_updated_at();

create table public.team_members (
  company_id uuid not null,
  team_id    uuid not null,
  member_id  uuid not null,
  created_at timestamptz not null default now(),
  primary key (team_id, member_id),
  foreign key (company_id, team_id) references public.teams (company_id, id) on delete cascade,
  foreign key (company_id, member_id) references public.company_members (company_id, id) on delete cascade
);
create index team_members_member_idx on public.team_members (company_id, member_id);
