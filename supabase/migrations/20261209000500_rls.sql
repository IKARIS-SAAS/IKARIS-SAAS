-- =====================================================================
-- IKARIS-SAAS · Migración 0005 · Row Level Security
-- Lectura: solo filas de empresas donde el usuario tiene membresía activa.
-- Escritura directa: NO se concede a anon/authenticated. Todas las
-- escrituras pasan por funciones RPC que validan permisos (migración 0006).
-- Así, aunque alguien use la clave publicable y su JWT directamente
-- contra la API de Supabase, no puede hacer nada que el backend no permita.
-- =====================================================================

alter table public.companies        enable row level security;
alter table public.profiles         enable row level security;
alter table public.departments      enable row level security;
alter table public.positions        enable row level security;
alter table public.company_members  enable row level security;
alter table public.teams            enable row level security;
alter table public.team_members     enable row level security;
alter table public.permissions      enable row level security;
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.member_roles     enable row level security;
alter table public.audit_log        enable row level security;

-- Revocamos explícitamente (por si las tablas se crearon antes del cambio de defaults).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on
  public.companies, public.profiles, public.departments, public.positions,
  public.company_members, public.teams, public.team_members, public.permissions,
  public.roles, public.role_permissions, public.member_roles, public.audit_log
to authenticated;

-- Nota de rendimiento: "(select app.fn())" se evalúa una vez por consulta
-- (initPlan) en lugar de una vez por fila.

create policy companies_select on public.companies for select to authenticated
  using (id in (select app.my_company_ids()) or (select app.is_platform_admin()));

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid())
         or id in (select app.visible_user_ids())
         or (select app.is_platform_admin()));

create policy departments_select on public.departments for select to authenticated
  using (company_id in (select app.my_company_ids()));

create policy positions_select on public.positions for select to authenticated
  using (company_id in (select app.my_company_ids()));

create policy company_members_select on public.company_members for select to authenticated
  using (company_id in (select app.my_company_ids())
         or user_id = (select auth.uid())
         or (select app.is_platform_admin()));

create policy teams_select on public.teams for select to authenticated
  using (company_id in (select app.my_company_ids()));

create policy team_members_select on public.team_members for select to authenticated
  using (company_id in (select app.my_company_ids()));

create policy permissions_select on public.permissions for select to authenticated
  using (true);

create policy roles_select on public.roles for select to authenticated
  using (company_id in (select app.my_company_ids()) or (select app.is_platform_admin()));

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (company_id in (select app.my_company_ids()) or (select app.is_platform_admin()));

create policy member_roles_select on public.member_roles for select to authenticated
  using (company_id in (select app.my_company_ids()) or (select app.is_platform_admin()));

create policy audit_log_select on public.audit_log for select to authenticated
  using (
    (company_id is not null and app.has_permission(company_id, 'audit.view', 'company'))
    or (company_id is null and (select app.is_platform_admin()))
  );

-- Funciones auxiliares: ejecutables por usuarios autenticados (las usa RLS).
grant execute on all functions in schema app to authenticated, service_role;
revoke execute on function app.seed_company_roles(uuid) from authenticated;
revoke execute on function app.audit(uuid, text, text, uuid, text, jsonb) from authenticated;
revoke execute on function app.handle_new_auth_user() from authenticated;
