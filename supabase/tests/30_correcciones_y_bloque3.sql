-- =====================================================================
-- Pruebas de las correcciones (estado administrativo, estado personalizado,
-- revisión administrativa, motivos), rol Operativo y Bloque 3
-- (notificaciones, push, recordatorios, exportaciones, puestos y equipos).
-- Se ejecuta después de 20_formularios.sql (reutiliza datos).
-- =====================================================================
\set ON_ERROR_STOP 1

select id as a from public.companies where slug = 'empresa-a' \gset
select id as b from public.companies where slug = 'empresa-b' \gset
select id as rol_coord_a from public.roles where company_id = :'a' and key = 'coordinacion' \gset
select id as rol_fin_a from public.roles where company_id = :'a' and key = 'finanzas' \gset

-- ------------------------- Rol Operativo -------------------------
begin;
select tests.eq((select count(*) from public.roles where key = 'operativo')::int, (select count(*) from public.companies)::int, 'Cada empresa tiene el rol Operativo');
select tests.eq((select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.company_id = :'a' and r.key = 'operativo' and rp.permission_key = 'dashboard.view')::int, 0, 'Operativo no tiene «Ver tablero»');
select tests.eq((select rp.scope from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.company_id = :'a' and r.key = 'operativo' and rp.permission_key = 'responses.view'), 'own', 'Operativo solo ve lo propio');
select tests.eq((select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.company_id = :'a' and r.key = 'operativo' and rp.permission_key in ('responses.approve', 'responses.export', 'users.view', 'forms.edit'))::int, 0,
                'Operativo no aprueba, no exporta, no ve usuarios ni diseña formularios');
select tests.eq((select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.key = 'company_admin' and rp.permission_key = 'responses.change_status')::int, (select count(*) from public.companies)::int,
                'Los administradores de empresa tienen «Cambiar estado de respuestas»');
rollback;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a9', 'operativo.a@ikaris.test', '{"full_name":"Operativo A"}');
begin;
select tests.as_service();
select public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000a9', array['operativo']);
commit;

-- Formulario con «Estado personalizado» y un paso (Coordinación)
begin;
select tests.as_service();
select public.svc_save_form('00000000-0000-0000-0000-0000000000a1', :'a', null, 'GASTOS3', 'Gastos', null, null,
  '{"sections":[{"id":"s1","title":"Datos","fields":[
     {"key":"concepto","type":"text","label":"Concepto","required":true},
     {"key":"seguimiento","type":"status_select","label":"Seguimiento","options":[{"value":"pendiente","label":"Pendiente"},{"value":"pagado","label":"Pagado"}]}]}]}'::jsonb,
  jsonb_build_object('steps', jsonb_build_array(jsonb_build_object('id','p1','name','Coordinación','approver', jsonb_build_object('type','role','id', :'rol_coord_a'))))
) as gastos \gset
select tests.as_service();
select public.svc_publish_form('00000000-0000-0000-0000-0000000000a1', :'a', :'gastos');
-- Formulario SIN pasos (revisión administrativa)
select tests.as_service();
select public.svc_save_form('00000000-0000-0000-0000-0000000000a1', :'a', null, 'AVISO3', 'Aviso', null, null,
  '{"sections":[{"id":"s1","title":"Datos","fields":[{"key":"texto","type":"text","label":"Texto"}]}]}'::jsonb, '{"steps":[]}'::jsonb) as aviso \gset
select tests.as_service();
select public.svc_publish_form('00000000-0000-0000-0000-0000000000a1', :'a', :'aviso');
commit;

-- Operativo responde y solo ve lo propio
begin;
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000a9', :'a', :'gastos', null, '{"concepto":"Taxi"}'::jsonb, 1, true)) ->> 'id' as rec_op \gset
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'gastos', null, '{"concepto":"Hotel","seguimiento":"pendiente"}'::jsonb, 1, true)) ->> 'id' as rec_c \gset
commit;
begin;
select tests.login('00000000-0000-0000-0000-0000000000a9');
select tests.eq((select count(*) from jsonb_array_elements(public.list_forms(:'a')) f where f ->> 'id' = :'gastos')::int, 1, 'El formulario nuevo aparece al Operativo (accesos iniciales)');
select tests.eq((public.list_records(:'a', :'gastos') ->> 'total')::int, 1, 'Operativo solo lista su propia respuesta');
select tests.throws(format('select public.get_record(%L, %L)', :'a', :'rec_c'), 'not_found', 'Operativo no abre la respuesta de otra persona');
select tests.eq((public.list_my_records(:'a') -> 'counts' ->> 'in_review')::int, 1, '«Mis solicitudes» cuenta la suya en revisión');
select tests.eq((public.get_record(:'a', :'rec_op') -> 'actions') ? 'change_status', false, 'Operativo no puede cambiar estados');
rollback;

-- Aprobación y estado personalizado: cambiarlo NO anula la aprobación
begin;
select tests.as_service();
select public.svc_transition('00000000-0000-0000-0000-0000000000f2', :'a', :'rec_c', 'approve', (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, null);
select tests.as_service();
select tests.eq(public.svc_record_raw(:'a', :'rec_c') ->> 'status', 'approved', 'La respuesta queda aprobada');
select (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int as v1 \gset
select tests.as_service();
select tests.eq(public.svc_set_record_field('00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'seguimiento', 'pagado', :v1) ->> 'status', 'approved',
  'Cambiar el estado personalizado conserva la aprobación');
select tests.as_service();
select tests.eq(public.svc_record_raw(:'a', :'rec_c') -> 'data' ->> 'seguimiento', 'pagado', 'Se guarda el nuevo estado personalizado');
select tests.eq((select revision from public.records where id = :'rec_c'), 1, 'No se crea una revisión nueva');
select tests.eq((select count(*) from public.record_events where record_id = :'rec_c' and type = 'field_updated')::int, 1, 'El cambio queda en el historial');
select tests.as_service();
select tests.throws(format('select public.svc_set_record_field(%L, %L, %L, %L, %L, %s)', '00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'seguimiento', 'inventado',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int), 'invalid', 'Solo acepta opciones definidas');
select tests.as_service();
select tests.throws(format('select public.svc_set_record_field(%L, %L, %L, %L, %L, %s)', '00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'concepto', 'x',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int), 'invalid', 'La edición rápida solo aplica a «Estado personalizado»');
select tests.as_service();
select tests.throws(format('select public.svc_set_record_field(%L, %L, %L, %L, %L, %s)', '00000000-0000-0000-0000-0000000000c1', :'a', :'rec_c', 'seguimiento', 'pendiente',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int), 'forbidden', 'El solicitante no edita una respuesta aprobada');
select tests.as_service();
select tests.throws(format('select public.svc_set_record_field(%L, %L, %L, %L, %L, %s)', '00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'seguimiento', 'pendiente', 1),
  'conflict', 'Versión vieja: conflicto');
-- Edición completa que solo toca el estado personalizado: tampoco reinicia
select tests.as_service();
select public.svc_save_record('00000000-0000-0000-0000-0000000000a1', :'a', :'gastos', :'rec_c', '{"concepto":"Hotel","seguimiento":"pendiente"}'::jsonb,
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, false);
select tests.as_service();
select tests.eq(public.svc_record_raw(:'a', :'rec_c') ->> 'status', 'approved', 'Editar solo el estado personalizado no reinicia la revisión');
-- Edición de un campo normal: sí reinicia
select tests.as_service();
select public.svc_save_record('00000000-0000-0000-0000-0000000000a1', :'a', :'gastos', :'rec_c', '{"concepto":"Hotel y comidas","seguimiento":"pendiente"}'::jsonb,
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, false);
select tests.as_service();
select tests.eq(public.svc_record_raw(:'a', :'rec_c') ->> 'status', 'in_review', 'Editar un dato normal sí reinicia la revisión');
commit;

-- Cambio administrativo de estado por PERMISO (no por rol fijo)
begin;
select tests.as_service();
select tests.throws(format('select public.svc_admin_set_record_status(%L, %L, %L, %L, %s, %L)', '00000000-0000-0000-0000-0000000000f1', :'a', :'rec_c', 'approved',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, null), 'forbidden', 'Finanzas sin el permiso no cambia estados');
select tests.as_service();
select tests.throws(format('select public.svc_admin_set_record_status(%L, %L, %L, %L, %s, %L)', '00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'rejected',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, null), 'invalid', 'Rechazar exige motivo');
select tests.as_service();
select tests.eq(public.svc_admin_set_record_status('00000000-0000-0000-0000-0000000000a1', :'a', :'rec_c', 'approved',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, 'Validado por teléfono') ->> 'status', 'approved', 'El administrador cambia el estado con el permiso');
reset role;
insert into public.role_permissions (company_id, role_id, permission_key, scope) values (:'a', :'rol_fin_a', 'responses.change_status', 'company');
select tests.as_service();
select tests.eq(public.svc_admin_set_record_status('00000000-0000-0000-0000-0000000000f1', :'a', :'rec_c', 'returned',
  (public.svc_record_raw(:'a', :'rec_c') ->> 'version')::int, 'Falta factura') ->> 'status', 'returned', 'Al dar el permiso a Finanzas, ya puede cambiar estados');
select tests.as_service();
select tests.throws(format('select public.svc_admin_set_record_status(%L, %L, %L, %L, %s, %L)', '00000000-0000-0000-0000-0000000000b1', :'b', :'rec_c', 'approved', 1, 'x'),
  'not_found', 'Admin B no cambia estados de registros de A');
rollback;

-- Revisión administrativa (formulario sin pasos) y motivo al cancelar
begin;
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'aviso', null, '{"texto":"Hola"}'::jsonb, 1, true)) ->> 'id' as rec_av \gset
select tests.as_service();
select tests.eq(public.svc_record_raw(:'a', :'rec_av') ->> 'status', 'in_review', 'Sin pasos, el envío queda en revisión administrativa');
select tests.eq((select count(*) from public.notifications where record_id = :'rec_av' and user_id = '00000000-0000-0000-0000-0000000000a1' and type = 'approval_pending')::int, 1,
  'Se avisa a quien tiene «Cambiar estado de respuestas»');
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, %L, %s, null)', '00000000-0000-0000-0000-0000000000c1', :'a', :'rec_av', 'cancel',
  (public.svc_record_raw(:'a', :'rec_av') ->> 'version')::int), 'invalid', 'Cancelar exige motivo');
commit;

-- ------------------------- Notificaciones -------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq((select count(*) from public.notifications where user_id <> '00000000-0000-0000-0000-0000000000c1')::int, 0, 'Cada usuario lee solo sus notificaciones (RLS)');
select tests.throws('update public.notifications set read_at = now()', '42501', 'Nadie modifica notificaciones directamente');
select tests.throws('select count(*) from public.push_subscriptions', '42501', 'Las suscripciones push no se leen directamente');
rollback;

begin;
select tests.as_service();
select public.svc_save_push_subscription('00000000-0000-0000-0000-0000000000c1', 'https://push.example.test/abc', repeat('k', 40), repeat('a', 16), 'Prueba');
select tests.as_service();
select public.svc_claim_push_batch(500);  -- vacía la cola
reset role;
select app.notify(:'a', array['00000000-0000-0000-0000-0000000000c1'::uuid], 'record_approved', 'Aprobaron tu solicitud X', 'cuerpo privado', null, 'prueba-push-1');
select tests.as_service();
select public.svc_claim_push_batch(500) as batch \gset
select tests.eq(jsonb_array_length(:'batch'::jsonb), 1, 'La cola de push entrega la notificación nueva');
select tests.eq((:'batch'::jsonb -> 0) ? 'body', false, 'El push no incluye el cuerpo (sin datos sensibles)');
select tests.as_service();
select tests.eq(jsonb_array_length(public.svc_claim_push_batch(500)), 0, 'Una notificación no se envía dos veces');
select tests.login('00000000-0000-0000-0000-0000000000c1');
select public.save_my_notification_preferences(true, array['record_approved']);
reset role;
select app.notify(:'a', array['00000000-0000-0000-0000-0000000000c1'::uuid], 'record_approved', 'Aprobaron tu solicitud Y', null, null, 'prueba-push-2');
select tests.as_service();
select tests.eq(jsonb_array_length(public.svc_claim_push_batch(500)), 0, 'Los tipos silenciados no se envían por push');
commit;

-- Recordatorios de pasos vencidos (uno por día)
begin;
reset role;
update public.records set steps = jsonb_set(steps, '{0,dueHours}', '1'), step_started_at = now() - interval '3 hours', current_step = 0, status = 'in_review'
 where id = :'rec_op';
select tests.as_service();
select tests.eq(public.svc_send_due_reminders() >= 1, true, 'Detecta pasos vencidos');
select tests.as_service();
select public.svc_send_due_reminders();
reset role;
select tests.eq((select count(*) from public.notifications where record_id = :'rec_op' and type = 'approval_overdue' and user_id = '00000000-0000-0000-0000-0000000000f2')::int, 1,
  'El recordatorio no se duplica el mismo día');
rollback;

-- ------------------------- Exportaciones -------------------------
begin;
select tests.as_service();
select tests.throws(format('select public.svc_create_export_job(%L, %L, %L, %L, %L::jsonb, %L::text[])', '00000000-0000-0000-0000-0000000000a9', :'a', :'gastos', 'xlsx', '{}', '{}'),
  'forbidden', 'Sin derecho de exportar no se crea el trabajo');
select tests.as_service();
select public.svc_create_export_job('00000000-0000-0000-0000-0000000000a1', :'a', :'gastos', 'xlsx', '{}'::jsonb, array['Todo']) as job \gset
select tests.as_service();
select tests.eq(public.svc_claim_export_job() ->> 'id', :'job', 'El proceso toma el trabajo en cola');
select tests.as_service();
select tests.eq(public.svc_claim_export_job() is null, true, 'Un trabajo en proceso no se toma dos veces');
select tests.as_service();
select tests.eq((public.svc_list_records_as('00000000-0000-0000-0000-0000000000a9', :'a', :'gastos', '{}'::jsonb) ->> 'total')::int, 1,
  'La consulta en segundo plano aplica los permisos del usuario');
select tests.as_service();
select public.svc_finish_export_job(:'job', true, :'a' || '/x.xlsx', 'x.xlsx', 2, null);
select tests.as_service();
select tests.throws(format('select public.svc_export_file(%L, %L, %L)', '00000000-0000-0000-0000-0000000000c1', :'a', :'job'), 'not_found', 'Solo quien pidió la exportación la descarga');
select tests.as_service();
select tests.eq(public.svc_export_file('00000000-0000-0000-0000-0000000000a1', :'a', :'job') ->> 'fileName', 'x.xlsx', 'El dueño obtiene su archivo');
select tests.eq((select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a1' and type = 'export_ready')::int, 1, 'Se avisa que la exportación está lista');
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq(jsonb_array_length(public.list_my_export_jobs(:'a')), 0, 'Cada quien ve solo sus exportaciones');
rollback;

-- ------------------------- Puestos y equipos -------------------------
begin;
select id as miembro_b from public.company_members where company_id = :'b' limit 1 \gset
select tests.login('00000000-0000-0000-0000-0000000000a1');
select public.admin_save_position(:'a', null, 'Analista', null, true) as pos \gset
select tests.eq(jsonb_array_length(public.list_positions(:'a')) >= 1, true, 'Se crea un puesto');
select tests.throws(format('select public.admin_save_team(%L, null, %L, null, null, array[%L]::uuid[], true)', :'a', 'Equipo mixto',
  :'miembro_b'), 'invalid', 'Un equipo no admite integrantes de otra empresa');
select public.admin_save_team(:'a', null, 'Equipo compras', null, null,
  array(select id from public.company_members where company_id = :'a' limit 2), true) as team \gset
select tests.eq(jsonb_array_length((select t -> 'members' from jsonb_array_elements(public.list_teams(:'a')) t where t ->> 'id' = :'team')), 2, 'El equipo guarda sus integrantes');
rollback;
begin;
select tests.login('00000000-0000-0000-0000-0000000000a9');
select tests.throws(format('select public.admin_save_position(%L, null, %L, null, true)', :'a', 'Hack'), 'forbidden', 'Operativo no administra puestos');
select tests.throws(format('select public.list_teams(%L)', :'a'), 'forbidden', 'Operativo no consulta la organización');
rollback;

\echo '======================================'
\echo 'Todas las pruebas de correcciones y Bloque 3 pasaron'
\echo '======================================'
