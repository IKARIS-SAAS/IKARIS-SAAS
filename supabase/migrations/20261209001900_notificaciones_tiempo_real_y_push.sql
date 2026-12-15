-- =====================================================================
-- 0019 · Bloque 3: notificaciones en tiempo real, push, preferencias y
-- recordatorios de plazos vencidos.
--  - Tiempo real: cada usuario puede LEER solo sus notificaciones (RLS) y
--    la tabla se publica en supabase_realtime. Nadie escribe directo.
--  - Push: suscripciones por dispositivo; la API envía (web-push) un texto
--    sin datos sensibles (solo el título; nunca el cuerpo ni motivos).
--  - Recordatorios: función idempotente (uno por paso y por día) que la API
--    ejecuta cada 15 min y que también puede programarse con pg_cron.
-- =====================================================================
begin;

alter table public.notifications add column if not exists pushed_at timestamptz;
create index if not exists notifications_push_queue_idx on public.notifications (created_at) where pushed_at is null;
-- Las notificaciones anteriores a esta migración no se envían por push.
update public.notifications set pushed_at = coalesce(pushed_at, now());

-- Lectura propia (para Supabase Realtime). Escritura: solo funciones.
grant select on public.notifications to authenticated;
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()) and company_id in (select app.my_company_ids()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end;
$$;

-- Suscripciones push por dispositivo
create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  endpoint     text not null unique check (endpoint like 'https://%' and length(endpoint) <= 1000),
  p256dh       text not null check (length(p256dh) between 20 and 200),
  auth         text not null check (length(auth) between 8 and 100),
  user_agent   text check (length(user_agent) <= 300),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

-- Preferencias por usuario
create table public.notification_preferences (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  push_enabled boolean not null default true,
  muted_types  text[] not null default '{}',
  updated_at   timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;

create or replace function public.get_my_notification_preferences()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'pushEnabled', coalesce((select push_enabled from public.notification_preferences where user_id = auth.uid()), true),
    'mutedTypes', coalesce((select to_jsonb(muted_types) from public.notification_preferences where user_id = auth.uid()), '[]'::jsonb),
    'devices', (select count(*) from public.push_subscriptions where user_id = auth.uid()));
$$;

create or replace function public.save_my_notification_preferences(p_push_enabled boolean, p_muted_types text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform app.raise_error('unauthorized', 'Inicia sesión para continuar');
  end if;
  if exists (select 1 from unnest(coalesce(p_muted_types, '{}')) t where t !~ '^[a-z_]{3,40}$') or cardinality(coalesce(p_muted_types, '{}')) > 30 then
    perform app.raise_error('invalid', 'Tipos de notificación no válidos');
  end if;
  insert into public.notification_preferences (user_id, push_enabled, muted_types, updated_at)
  values (auth.uid(), coalesce(p_push_enabled, true), coalesce(p_muted_types, '{}'), now())
  on conflict (user_id) do update set push_enabled = excluded.push_enabled, muted_types = excluded.muted_types, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones del servidor (solo service_role)
-- ---------------------------------------------------------------------
create or replace function public.svc_save_push_subscription(p_actor uuid, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  -- Un mismo navegador que cambia de usuario: la suscripción pasa al nuevo usuario.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (p_actor, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
                                       user_agent = excluded.user_agent, created_at = now();
end;
$$;

create or replace function public.svc_delete_push_subscription(p_actor uuid, p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and (p_actor is null or user_id = p_actor);
end;
$$;

-- Cola de envío: toma y marca en una sola operación (sin envíos dobles entre
-- instancias). Devuelve solo lo que debe enviarse según preferencias; el
-- texto es el título (sin cuerpo, sin motivos ni datos sensibles).
create or replace function public.svc_claim_push_batch(p_limit int default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not app.is_service_role() then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  with picked as (
    select n.id from public.notifications n
    where n.pushed_at is null
    order by n.created_at
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
    for update skip locked
  ), marked as (
    update public.notifications n set pushed_at = now()
    from picked where n.id = picked.id
    returning n.id, n.user_id, n.company_id, n.type, n.title, n.record_id, n.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'userId', m.user_id, 'companyId', m.company_id, 'type', m.type, 'title', m.title, 'recordId', m.record_id,
      'subscriptions', (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                        from public.push_subscriptions s where s.user_id = m.user_id))), '[]'::jsonb)
  into v_result
  from marked m
  left join public.notification_preferences np on np.user_id = m.user_id
  where m.created_at > now() - interval '1 day'
    and coalesce(np.push_enabled, true)
    and not (m.type = any (coalesce(np.muted_types, '{}')))
    and exists (select 1 from public.push_subscriptions s where s.user_id = m.user_id);
  return v_result;
end;
$$;

-- Recordatorios de pasos vencidos (idempotente: uno por paso y por día).
create or replace function public.svc_send_due_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_form text;
  v_count int := 0;
begin
  if not (app.is_service_role() or current_user in ('postgres', 'supabase_admin')) then
    perform app.raise_error('forbidden', 'Operación reservada al servidor');
  end if;
  for r in
    select rec.* from public.records rec
    where rec.status = 'in_review' and rec.deleted_at is null and rec.current_step is not null
      and (rec.steps -> rec.current_step ->> 'dueHours') is not null
      and rec.step_started_at + make_interval(hours => (rec.steps -> rec.current_step ->> 'dueHours')::int) < now()
  loop
    select name into v_form from public.forms where id = r.form_id;
    perform app.notify(r.company_id,
      array(select app.step_approver_user_ids(r.company_id, r.steps -> r.current_step, r.department_id)),
      'approval_overdue', 'Aprobación vencida: ' || r.folio,
      v_form || ' · paso «' || (r.steps -> r.current_step ->> 'name') || '»', r.id,
      'overdue:' || r.id || ':' || r.revision || ':' || r.current_step || ':' || to_char(now() at time zone 'America/Mexico_City', 'YYYY-MM-DD'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.svc_save_push_subscription(uuid, text, text, text, text),
  public.svc_delete_push_subscription(uuid, text),
  public.svc_claim_push_batch(int),
  public.svc_send_due_reminders() from public, anon, authenticated;
grant execute on function public.svc_save_push_subscription(uuid, text, text, text, text),
  public.svc_delete_push_subscription(uuid, text),
  public.svc_claim_push_batch(int),
  public.svc_send_due_reminders() to service_role;
revoke all on function public.get_my_notification_preferences(), public.save_my_notification_preferences(boolean, text[]) from public, anon;
grant execute on function public.get_my_notification_preferences(), public.save_my_notification_preferences(boolean, text[]) to authenticated;

commit;
