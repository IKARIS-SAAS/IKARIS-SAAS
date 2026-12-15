-- =====================================================================
-- Pruebas del Bloque 2: formularios, permisos por formulario, registros,
-- aprobaciones, concurrencia, campos sensibles y notificaciones.
-- Se ejecuta después de 10_aislamiento_multiempresa.sql (reutiliza datos).
-- Nota: cada función svc_* adopta la identidad del usuario dentro de la
-- transacción; por eso se vuelve a llamar tests.as_service() antes de cada una
-- (en producción cada llamada de la API es una transacción independiente).
-- =====================================================================
\set ON_ERROR_STOP 1

select id as a from public.companies where slug = 'empresa-a' \gset
select id as b from public.companies where slug = 'empresa-b' \gset
select id as rol_finanzas_a from public.roles where company_id = :'a' and key = 'finanzas' \gset
select id as rol_coord_a from public.roles where company_id = :'a' and key = 'coordinacion' \gset

-- Usuarios adicionales en A: finanzas y coordinación
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000f1', 'fin.a@ikaris.test', '{"full_name":"Finanzas A"}'),
  ('00000000-0000-0000-0000-0000000000f2', 'coord.a@ikaris.test', '{"full_name":"Coordinador A"}');
begin;
select tests.as_service();
select public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000f1', array['finanzas']);
select public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000f2', array['coordinacion']);
commit;

-- Formulario: solicitud de compra con monto, campo sensible y 2 pasos (el 2º solo si monto > 10000)
begin;
select tests.as_service();
select tests.as_service();
select public.svc_save_form('00000000-0000-0000-0000-0000000000a1', :'a', null, 'COMPRA', 'Solicitud de compra', 'Compras', 'Compras',
  '{"sections":[{"id":"s1","title":"Datos","fields":[
     {"key":"concepto","type":"text","label":"Concepto","required":true},
     {"key":"monto","type":"currency","label":"Monto","required":true},
     {"key":"cuenta_bancaria","type":"text","label":"Cuenta bancaria","sensitive":true}]}]}'::jsonb,
  jsonb_build_object('steps', jsonb_build_array(
     jsonb_build_object('id','p1','name','Coordinación','approver', jsonb_build_object('type','role','id', :'rol_coord_a')),
     jsonb_build_object('id','p2','name','Finanzas','approver', jsonb_build_object('type','role','id', :'rol_finanzas_a'),
                        'condition', jsonb_build_object('field','monto','op','gt','value',10000))))
) as form_id \gset
commit;

begin;
select tests.as_service();
select tests.as_service();
select tests.throws(format('select public.svc_save_record(%L, %L, %L, null, ''{}''::jsonb, 1, false)', '00000000-0000-0000-0000-0000000000c1', :'a', :'form_id'),
  'invalid', 'No se puede responder un formulario no publicado');
select tests.as_service();
select tests.eq(public.svc_publish_form('00000000-0000-0000-0000-0000000000a1', :'a', :'form_id'), 1, 'Se publica la versión 1');
commit;

-- Seguridad de escritura
begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.throws(format('select public.svc_save_record(%L, %L, %L, null, ''{}''::jsonb, 1, false)', '00000000-0000-0000-0000-0000000000c1', :'a', :'form_id'),
  '42501', 'Un usuario no puede llamar las funciones de escritura directamente');
select tests.throws('select count(*) from public.records', '42501', 'Un usuario no puede leer la tabla de registros directamente');
select tests.throws(format('select public.svc_record_raw(%L, %L)', :'a', :'form_id'), '42501', 'Un usuario no puede leer datos crudos');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-0000000000b1');
select tests.throws(format('select public.get_form(%L, %L)', :'b', :'form_id'), 'not_found', 'Admin B no ve el formulario de A (aunque cambie la empresa)');
select tests.throws(format('select public.list_records(%L, %L)', :'a', :'form_id'), 'forbidden', 'Admin B no lista registros de A');
rollback;

-- Captura y envío por el colaborador (monto bajo: un solo paso)
begin;
select tests.as_service();
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'form_id', null,
  '{"concepto":"Papelería","monto":500,"cuenta_bancaria":"0123"}'::jsonb, 1, true)) ->> 'id' as rec1 \gset
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq(public.get_record(:'a', :'rec1') ->> 'status', 'in_review', 'Registro enviado queda en revisión');
select tests.eq(jsonb_array_length(public.get_record(:'a', :'rec1') -> 'steps'), 1, 'Monto bajo: solo aplica el paso de Coordinación');
select tests.eq(public.get_record(:'a', :'rec1') -> 'data' ? 'cuenta_bancaria', false, 'El colaborador no ve el campo sensible ni siquiera en su propio registro');
select tests.eq((public.get_record(:'a', :'rec1') -> 'actions') ? 'approve', false, 'El dueño no puede aprobar su propia solicitud');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-0000000000f2');
select tests.eq((public.list_my_notifications(:'a') ->> 'unread')::int, 1, 'Coordinación recibe notificación de aprobación pendiente');
select tests.eq(jsonb_array_length(public.list_my_pending(:'a')), 1, 'Coordinación ve el registro en sus pendientes');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-0000000000f1');
select tests.eq(jsonb_array_length(public.list_my_pending(:'a')), 0, 'Finanzas no tiene pendientes (el paso no aplica)');
rollback;

-- Concurrencia: versión desactualizada y doble aprobación
begin;
select tests.as_service();
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''approve'', 99, null)', '00000000-0000-0000-0000-0000000000f2', :'a', :'rec1'),
  'conflict', 'Aprobar con versión desactualizada es rechazado');
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''approve'', 1, null)', '00000000-0000-0000-0000-0000000000f1', :'a', :'rec1'),
  'forbidden', 'Quien puede ver pero no es aprobador del paso no puede aprobar');
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''reject'', 1, null)', '00000000-0000-0000-0000-0000000000f2', :'a', :'rec1'),
  'invalid', 'Rechazar exige motivo');
select tests.as_service();
select tests.eq(public.svc_transition('00000000-0000-0000-0000-0000000000f2', :'a', :'rec1', 'approve', 1, 'OK') ->> 'status', 'approved', 'Coordinación aprueba y queda aprobada');
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''approve'', 2, null)', '00000000-0000-0000-0000-0000000000f2', :'a', :'rec1'),
  'forbidden', 'No se puede aprobar dos veces');
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq((public.list_my_notifications(:'a') ->> 'unread')::int, 1, 'El dueño recibe la notificación de aprobación');
select public.mark_notifications_read(:'a', null);
select tests.eq((public.list_my_notifications(:'a') ->> 'unread')::int, 0, 'Marcar todas como leídas');
commit;

-- Monto alto: dos pasos; devolución y reenvío
begin;
select tests.as_service();
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'form_id', null,
  '{"concepto":"Laptop","monto":25000}'::jsonb, 1, true)) ->> 'id' as rec2 \gset
select tests.as_service();
select tests.eq(jsonb_array_length(public.svc_record_raw(:'a', :'rec2') -> 'schema' -> 'sections'), 1, 'Datos crudos disponibles para la API');
select tests.as_service();
select public.svc_transition('00000000-0000-0000-0000-0000000000f2', :'a', :'rec2', 'approve', 1, null);
select tests.as_service();
select public.svc_transition('00000000-0000-0000-0000-0000000000f1', :'a', :'rec2', 'return', 2, 'Falta cotización');
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''approve'', 3, null)', '00000000-0000-0000-0000-0000000000f1', :'a', :'rec2'),
  'forbidden', 'Una solicitud devuelta no se puede aprobar');
select tests.as_service();
select tests.eq(public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'form_id', :'rec2',
  '{"concepto":"Laptop","monto":24000}'::jsonb, 3, true) ->> 'status', 'in_review', 'El dueño corrige y reenvía');
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq((public.get_record(:'a', :'rec2') ->> 'revision')::int, 2, 'El reenvío crea una nueva revisión');
select tests.eq(public.get_record(:'a', :'rec2') -> 'steps' -> 0 ->> 'state', 'current', 'La nueva revisión empieza en el primer paso');
select tests.eq((select count(*) from jsonb_array_elements(public.get_record(:'a', :'rec2') -> 'events') e where e ->> 'type' = 'returned')::int, 1, 'El historial conserva la devolución');
rollback;

-- Visibilidad por formulario
begin;
select tests.login('00000000-0000-0000-0000-0000000000f1');
select tests.eq((public.list_records(:'a', :'form_id') ->> 'total')::int, 2, 'Finanzas (alcance empresa) ve todas las respuestas enviadas');
select tests.eq((public.list_records(:'a', :'form_id', '{"filters":[{"field":"monto","op":"gte","value":"1000"}]}') ->> 'total')::int, 1, 'Filtro numérico por campo');
select tests.eq((public.list_records(:'a', :'form_id', '{"search":"papel"}') ->> 'total')::int, 1, 'Búsqueda de texto');
select tests.eq((public.list_records(:'a', :'form_id', '{"status":"approved"}') ->> 'total')::int, 1, 'Filtro por estado');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-0000000000d1');
select tests.eq((public.list_records(:'a', :'form_id') ->> 'total')::int, 0, 'Otro colaborador no ve respuestas ajenas (alcance propio)');
select tests.throws(format('select public.get_record(%L, %L)', :'a', :'rec1'), 'not_found', 'Otro colaborador no abre el detalle ajeno');
rollback;

-- Borradores privados
begin;
select tests.as_service();
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-0000000000c1', :'a', :'form_id', null, '{"concepto":"Borrador"}'::jsonb, 1, false)) ->> 'id' as draft1 \gset
commit;
begin;
select tests.login('00000000-0000-0000-0000-0000000000f1');
select tests.throws(format('select public.get_record(%L, %L)', :'a', :'draft1'), 'not_found', 'Los borradores ajenos son privados');
rollback;

-- Edición de aprobada por editor: pierde la aprobación
begin;
select tests.as_service();
select tests.as_service();
select tests.eq(public.svc_save_record('00000000-0000-0000-0000-0000000000a1', :'a', :'form_id', :'rec1',
  '{"concepto":"Papelería y tóner","monto":700,"cuenta_bancaria":"0123"}'::jsonb, 2, false) ->> 'status', 'in_review',
  'Editar una solicitud aprobada la regresa a revisión');
commit;

-- Campos sensibles: Dirección (puede verlos) vs Coordinación (no)
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq(public.get_record(:'a', :'rec1') -> 'data' ->> 'cuenta_bancaria', '0123', 'El administrador ve el campo sensible');
rollback;
begin;
select tests.login('00000000-0000-0000-0000-0000000000f2');
select tests.eq((public.list_records(:'a', :'form_id') -> 'items' -> 0 -> 'data') ? 'cuenta_bancaria', false, 'Coordinación no recibe el campo sensible en la tabla');
rollback;

-- Eliminación lógica y restauración
begin;
select tests.as_service();
select tests.as_service();
select tests.throws(format('select public.svc_transition(%L, %L, %L, ''delete'', 1, ''x'')', '00000000-0000-0000-0000-0000000000c1', :'a', :'draft1'),
  'forbidden', 'El colaborador no puede eliminar');
select tests.as_service();
select public.svc_transition('00000000-0000-0000-0000-0000000000a1', :'a', :'rec2', 'delete', (public.svc_record_raw(:'a', :'rec2') ->> 'version')::int, 'Duplicada');
commit;
begin;
select tests.login('00000000-0000-0000-0000-0000000000f1');
select tests.eq((public.list_records(:'a', :'form_id') ->> 'total')::int, 1, 'Un registro eliminado desaparece de la tabla');
rollback;
begin;
select tests.as_service();
select tests.as_service();
select tests.eq(public.svc_transition('00000000-0000-0000-0000-0000000000a1', :'a', :'rec2', 'restore', (public.svc_record_raw(:'a', :'rec2') ->> 'version')::int, null) ->> 'status',
  'in_review', 'El administrador restaura el registro');
commit;

-- Permisos por formulario: quitar a Finanzas el acceso de consulta
begin;
select tests.as_service();
select tests.as_service();
select public.svc_set_form_access('00000000-0000-0000-0000-0000000000a1', :'a', :'form_id',
  jsonb_build_array(jsonb_build_object('principalType','role','principalId', (select id from public.roles where company_id = :'a' and key = 'colaborador'),
                                       'canRespond', true, 'viewScope', 'own')));
select tests.as_service();
select tests.throws(format('select public.svc_set_form_access(%L, %L, %L, %L::jsonb)', '00000000-0000-0000-0000-0000000000a1', :'a', :'form_id',
  jsonb_build_array(jsonb_build_object('principalType','role','principalId', (select id from public.roles where company_id = :'b' and key = 'finanzas'), 'canRespond', true))),
  'invalid', 'No se puede dar acceso a un rol de otra empresa');
commit;
begin;
select tests.login('00000000-0000-0000-0000-0000000000f2');
select tests.eq(jsonb_array_length(public.list_forms(:'a')), 0, 'Sin regla para Coordinación, el formulario deja de aparecerle');
rollback;

-- Tablero
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((public.dashboard_stats(:'a', current_date - 30, current_date) ->> 'received')::int, 2, 'El tablero cuenta solo registros enviados visibles');
rollback;

-- Versiones inmutables
begin;
select tests.throws(format('update public.form_versions set schema = ''{}'' where form_id = %L', :'form_id'), 'P0001', 'Una versión publicada no se modifica');
rollback;

\echo '======================================'
\echo 'Todas las pruebas de formularios pasaron'
\echo '======================================'
