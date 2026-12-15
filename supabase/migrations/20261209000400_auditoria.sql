-- =====================================================================
-- IKARIS-SAAS · Migración 0004 · Auditoría inmutable
-- Registra actor, empresa, acción, entidad y cambios relevantes.
-- Regla: no guardar datos sensibles completos (salarios, CURP, etc.);
-- solo los nombres de campo modificados o valores no sensibles.
-- =====================================================================

create table public.audit_log (
  id           bigint generated always as identity primary key,
  company_id   uuid references public.companies (id) on delete restrict,  -- null = acción de plataforma
  actor_id     uuid references public.profiles (id) on delete set null,
  action       text not null,            -- ej. member.invited, member.status_changed, role.permissions_updated
  entity_type  text not null,
  entity_id    uuid,
  summary      text not null,
  changes      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index audit_log_company_created_idx on public.audit_log (company_id, created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);

-- La auditoría no se modifica ni se elimina (ni siquiera con service_role).
create or replace function app.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'La auditoría es inmutable';
end;
$$;
create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function app.audit_log_immutable();

create or replace function app.audit(
  p_company_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text,
  p_changes jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (company_id, actor_id, action, entity_type, entity_id, summary, changes)
  values (p_company_id, auth.uid(), p_action, p_entity_type, p_entity_id, p_summary, coalesce(p_changes, '{}'::jsonb));
$$;
