-- =====================================================================
-- IKARIS-SAAS · Migración 0001 · Fundamentos
-- Extensiones, esquema privado "app", postura de privilegios segura y
-- utilidades comunes.
-- =====================================================================

create extension if not exists citext with schema extensions;

-- Esquema privado: funciones auxiliares que NO se exponen por la API REST.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Postura de privilegios: por defecto Supabase concede todo en "public"
-- a anon y authenticated. Lo revocamos: cada tabla nueva deberá conceder
-- explícitamente lo que necesite (normalmente solo SELECT con RLS).
-- Las escrituras se hacen mediante funciones RPC que validan permisos.
-- ---------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;
alter default privileges in schema app revoke execute on functions from public;

-- Trigger genérico para updated_at
create or replace function app.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Error de negocio con código estable (lo traduce el backend a HTTP).
-- Códigos: forbidden, not_found, conflict, invalid, last_admin
create or replace function app.raise_error(p_code text, p_message text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'P0001',
    message = p_message,
    hint = p_code;
end;
$$;
