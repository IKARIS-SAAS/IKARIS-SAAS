-- =====================================================================
-- IKARIS-SAAS · Migración 0010 · Registros (respuestas) y aprobaciones
-- Cada registro guarda la versión del formulario con la que se capturó.
-- Concurrencia: columna "version" (bloqueo optimista) + FOR UPDATE +
-- unique en aprobaciones por (registro, revisión, paso).
-- =====================================================================

create table public.folio_counters (
  company_id uuid primary key references public.companies (id) on delete cascade,
  last_value int not null default 0
);

create table public.records (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete restrict,
  form_id          uuid not null,
  form_version_id  uuid not null,
  folio            text not null,
  status           text not null default 'draft'
                   check (status in ('draft', 'in_review', 'returned', 'approved', 'rejected', 'cancelled')),
  data             jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  owner_user_id    uuid not null references public.profiles (id),
  department_id    uuid,
  steps            jsonb not null default '[]'::jsonb,   -- pasos aplicables (copia al enviar)
  current_step     int,                                  -- índice en steps; null si no está en revisión
  step_started_at  timestamptz,
  revision         int not null default 1,
  version          int not null default 1,               -- bloqueo optimista
  submitted_at     timestamptz,
  decided_at       timestamptz,
  created_by       uuid references public.profiles (id),
  updated_by       uuid references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  deleted_by       uuid references public.profiles (id),
  delete_reason    text,
  unique (company_id, id),
  unique (company_id, folio),
  foreign key (company_id, form_id) references public.forms (company_id, id),
  foreign key (company_id, form_version_id) references public.form_versions (company_id, id),
  foreign key (company_id, department_id) references public.departments (company_id, id)
);
create index records_form_status_idx on public.records (company_id, form_id, status) where deleted_at is null;
create index records_owner_idx on public.records (company_id, owner_user_id);
create index records_submitted_idx on public.records (company_id, submitted_at desc);
create index records_data_gin on public.records using gin (data jsonb_path_ops);
create trigger records_updated_at before update on public.records
  for each row execute function app.set_updated_at();

create table public.record_approvals (
  id          bigint generated always as identity primary key,
  company_id  uuid not null,
  record_id   uuid not null,
  revision    int not null,
  step_id     text not null,
  step_index  int not null,
  step_name   text not null,
  decision    text not null check (decision in ('approved', 'rejected', 'returned')),
  actor_id    uuid references public.profiles (id),
  comment     text,
  created_at  timestamptz not null default now(),
  unique (record_id, revision, step_id),   -- impide aprobaciones duplicadas
  foreign key (company_id, record_id) references public.records (company_id, id) on delete cascade
);

create table public.record_events (
  id          bigint generated always as identity primary key,
  company_id  uuid not null,
  record_id   uuid not null,
  actor_id    uuid references public.profiles (id),
  type        text not null,
  summary     text not null,
  comment     text,
  changes     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  foreign key (company_id, record_id) references public.records (company_id, id) on delete cascade
);
create index record_events_record_idx on public.record_events (record_id, created_at);

create table public.record_comments (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null,
  record_id   uuid not null,
  author_id   uuid references public.profiles (id),
  body        text not null check (length(trim(body)) between 1 and 2000),
  created_at  timestamptz not null default now(),
  foreign key (company_id, record_id) references public.records (company_id, id) on delete cascade
);
create index record_comments_record_idx on public.record_comments (record_id, created_at);

create table public.record_files (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null,
  record_id     uuid not null,
  field_key     text not null,
  storage_path  text not null unique,
  file_name     text not null check (length(file_name) between 1 and 200),
  mime_type     text not null,
  size_bytes    bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  uploaded_by   uuid references public.profiles (id),
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  unique (company_id, id),
  foreign key (company_id, record_id) references public.records (company_id, id) on delete cascade,
  check (storage_path like company_id::text || '/%')
);
create index record_files_record_idx on public.record_files (record_id) where deleted_at is null;

create table public.saved_views (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null,
  form_id     uuid not null,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),
  config      jsonb not null,
  created_at  timestamptz not null default now(),
  unique (user_id, form_id, name),
  foreign key (company_id, form_id) references public.forms (company_id, id) on delete cascade
);

create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  type        text not null,
  title       text not null,
  body        text,
  record_id   uuid,
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on public.notifications (user_id, company_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

alter table public.folio_counters   enable row level security;
alter table public.records          enable row level security;
alter table public.record_approvals enable row level security;
alter table public.record_events    enable row level security;
alter table public.record_comments  enable row level security;
alter table public.record_files     enable row level security;
alter table public.saved_views      enable row level security;
alter table public.notifications    enable row level security;
-- Sin acceso directo: los datos de registros pueden contener campos sensibles
-- que se filtran por usuario dentro de las funciones de lectura.
revoke all on public.folio_counters, public.records, public.record_approvals, public.record_events,
  public.record_comments, public.record_files, public.saved_views, public.notifications from anon, authenticated;

-- Bucket privado para archivos de registros (si existe Storage).
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('record-files', 'record-files', false, 26214400)
    on conflict (id) do nothing;
  end if;
end $$;
