-- =====================================================================
-- Pruebas: reporte de fallas, mantenimiento y reparaciones (migración 002500).
-- Formulario de taller, unidades, varias intervenciones, totales sin
-- duplicar, permisos por capacidad (no por nombre de puesto), aislamiento
-- entre empresas, indicadores y exportación.
-- Se ejecuta después de 40_contrasenas_visibles.sql (reutiliza datos).
-- =====================================================================
\set ON_ERROR_STOP 1
\set plantilla `cat supabase/tests/fixtures/plantilla_taller.json`

select id as a from public.companies where slug = 'empresa-a' \gset
select id as b from public.companies where slug = 'empresa-b' \gset

-- Mecánico de A: rol configurable "Taller" con la capacidad maintenance.work (sin tablero ni aprobar).
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000071', 'mecanico.a@ikaris.test', '{"full_name":"Mecánico A"}'),
  ('00000000-0000-0000-0000-000000000072', 'gerente.ops.a@ikaris.test', '{"full_name":"Gerente Operaciones A"}');
insert into public.roles (company_id, key, name, description, is_system) values
  (:'a', 'taller', 'Taller', 'Mecánicos', false),
  (:'a', 'gerencia_ops', 'Gerencia de Operaciones', 'Consulta de taller', false);
insert into public.role_permissions (company_id, role_id, permission_key, scope)
select :'a', r.id, p.k, p.s from public.roles r,
  (values ('taller', 'forms.view', 'company'), ('taller', 'maintenance.work', 'company'), ('taller', 'responses.create', 'own'),
          ('gerencia_ops', 'forms.view', 'company'), ('gerencia_ops', 'maintenance.view', 'company'), ('gerencia_ops', 'responses.export', 'company')) p(rk, k, s)
where r.company_id = :'a' and r.key = p.rk;
begin;
select tests.as_service();
select public.admin_add_member(:'a', '00000000-0000-0000-0000-000000000071', array['taller']) as m_mec \gset
select tests.as_service();
select public.admin_add_member(:'a', '00000000-0000-0000-0000-000000000072', array['gerencia_ops']) as m_ger \gset
commit;

begin;
select tests.eq((select count(*) from public.maintenance_systems)::int, 26, 'El catálogo tiene los 26 sistemas');
select tests.eq((select catalog_no from public.maintenance_systems where id = 'enfriamiento'), 9, 'Enfriamiento es el 9 del catálogo');
select tests.eq((select printed_no from public.maintenance_systems where id = 'enfriamiento'), 8, 'Se conserva la numeración impresa alternativa (8)');
select tests.eq((select id from public.maintenance_systems where printed_no = 9), 'inyeccion', 'En la numeración impresa, 9 = Inyección');
select tests.eq((select id from public.maintenance_systems where printed_no = 11), 'electrico', 'En la numeración impresa, 11 = Eléctrico');
select tests.eq((select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.key = 'direccion' and rp.permission_key = 'maintenance.view')::int, 2, 'Dirección de ambas empresas consulta reportes de taller');
select tests.eq(has_table_privilege('authenticated', 'public.record_interventions', 'select'), false, 'El navegador no lee la tabla de intervenciones directamente');
select tests.eq(has_function_privilege('authenticated', 'public.svc_save_intervention(uuid,uuid,uuid,uuid,jsonb,int)', 'execute'), false, 'Solo la API registra intervenciones');
rollback;

-- Departamento de Taller con su identidad y formulario desde la plantilla
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select public.admin_save_department(:'a', null, 'Taller', 'TALLER', null, true, 'wrench', '#D97706') as dep_taller \gset
reset role;
select tests.as_service();
select public.svc_create_maintenance_form('00000000-0000-0000-0000-0000000000a1', :'a', 'TALLER', 'Reporte de fallas, mantenimiento y reparaciones', null, :'dep_taller', :'plantilla'::jsonb) as form_id \gset
select tests.as_service();
select public.svc_publish_form('00000000-0000-0000-0000-0000000000a1', :'a', :'form_id');
-- El rol Taller responde y ve todo el formulario; Gerencia consulta y exporta.
insert into public.form_access (company_id, form_id, principal_type, principal_id, can_respond, view_scope, can_edit, can_export)
select :'a', :'form_id', 'role', r.id, r.key = 'taller', 'company', false, r.key = 'gerencia_ops'
from public.roles r where r.company_id = :'a' and r.key in ('taller', 'gerencia_ops')
on conflict (form_id, principal_type, principal_id) do update
  set can_respond = excluded.can_respond, view_scope = excluded.view_scope, can_edit = excluded.can_edit, can_export = excluded.can_export;
commit;

begin;
select tests.eq((select kind from public.forms where id = :'form_id'), 'maintenance', 'El formulario es de tipo taller');
select tests.eq((select department_id from public.forms where id = :'form_id'), :'dep_taller'::uuid, 'Hereda el departamento elegido explícitamente');
select tests.eq((select position(:'form_id' in draft_schema::text) > 0 from public.forms where id = :'form_id'), true, 'El reporte anterior apunta al mismo formulario');
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq((select x ->> 'kind' from jsonb_array_elements(public.list_forms(:'a')) x where x ->> 'id' = :'form_id'), 'maintenance', 'list_forms expone el tipo');
select tests.eq((select x -> 'department' ->> 'icon' from jsonb_array_elements(public.list_forms(:'a')) x where x ->> 'id' = :'form_id'), 'wrench', 'La tarjeta recibe el icono del departamento');
rollback;

-- Cambiar el color del departamento se refleja en el formulario (sin copiar el color)
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select public.admin_save_department(:'a', :'dep_taller', 'Taller', 'TALLER', null, true, 'truck', '#0891B2');
select tests.eq((select x -> 'department' ->> 'color' from jsonb_array_elements(public.list_forms(:'a')) x where x ->> 'id' = :'form_id'), '#0891B2', 'El nuevo color del departamento llega a sus tarjetas');
rollback;

-- Unidades
begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.throws(format('select public.admin_save_fleet_unit(%L, null, %L, null, null, true)', :'a', '39'), 'forbidden', 'Un colaborador no administra unidades');
select tests.login('00000000-0000-0000-0000-0000000000a1');
select public.admin_save_fleet_unit(:'a', null, '39', 'abc-123', 'Tractocamión', true) as unit39 \gset
select public.admin_save_fleet_unit(:'a', null, '71', 'VAB-123-A', null, true) as unit71 \gset
select tests.throws(format('select public.admin_save_fleet_unit(%L, null, %L, null, null, true)', :'a', '39'), 'conflict', 'No se repite el número de unidad');
select tests.login('00000000-0000-0000-0000-0000000000b1');
select public.admin_save_fleet_unit(:'b', null, '39', 'ZZZ-999', null, true) as unit_b \gset
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.eq((select x -> 'meta' ->> 'plates' from jsonb_array_elements(public.relation_options(:'a', 'fleet_unit', null, '39')) x), 'ABC-123', 'Al elegir la unidad se obtienen sus placas (en mayúsculas)');
select tests.eq(jsonb_array_length(public.relation_options(:'a', 'fleet_unit', null, 'ZZZ')), 0, 'No aparecen unidades de otra empresa');
reset role;
select tests.as_service();
select tests.eq(public.svc_check_relations(:'a', jsonb_build_array(jsonb_build_object('key', 'unidad', 'target', 'fleet_unit', 'id', :'unit_b'))), '["unidad"]'::jsonb, 'La API rechaza una unidad de otra empresa');
rollback;

-- Reporte del mecánico: borrador, dos intervenciones y envío
begin;
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-000000000071', :'a', :'form_id', null,
  jsonb_build_object('unidad', :'unit39', 'placas', 'ABC-123', 'km_actual', 213455, 'fecha_reporte', '2026-12-10',
    'tipo_reporte', jsonb_build_array('fallo'), 'estado_operativo', 'reportada', 'gasto_vf', 450, 'gasto_vc', 120), 1, false)) ->> 'id' as rep1 \gset
select tests.as_service();
select (public.svc_save_intervention('00000000-0000-0000-0000-000000000071', :'a', :'rep1', null,
  '{"systemId":"enfriamiento","failureDescription":"Sobrecalentamiento de la unidad","laborDescription":"SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR","solution":"Se corrigió la obstrucción y se verificó el funcionamiento","workshopType":"internal","partsAmount":1000,"laborAmount":850,"costAmount":99999}'::jsonb)) ->> 'id' as int1 \gset
select tests.as_service();
select (public.svc_save_intervention('00000000-0000-0000-0000-000000000071', :'a', :'rep1', null,
  '{"systemId":"electrico","failureDescription":"Batería sin carga","diagnosis":"Alternador dañado","workshopType":"external","workshopName":"Taller eléctrico Yamamoto"}'::jsonb)) ->> 'id' as int2 \gset
commit;

begin;
select tests.eq((select cost_amount from public.record_interventions where id = :'int1'), 1850.00, 'Con desglose, el costo es refacciones + mano de obra (se ignora el total enviado)');
select tests.eq((select labor_description from public.record_interventions where id = :'int1'), 'SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR', 'La mano de obra se guarda como descripción del trabajo');
select tests.eq((select cost_amount from public.record_interventions where id = :'int2'), null::numeric, 'Un costo no capturado queda pendiente (no cero)');
select tests.eq((select array_agg(seq order by seq) from public.record_interventions where record_id = :'rep1'), array[1, 2], 'Las partidas se numeran 1 y 2');
select tests.login('00000000-0000-0000-0000-000000000072');
select tests.throws(format('select public.list_record_interventions(%L, %L)', :'a', :'rep1'), 'not_found', 'El borrador del mecánico es privado');
rollback;

-- Validaciones del servidor
begin;
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"systemId":"motor","solution":"x","startedOn":"2026-12-12","finishedOn":"2026-12-11"}'), 'invalid', 'La fecha de término no puede ser anterior al inicio');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"systemId":"motor","solution":"x","costAmount":-5}'), 'invalid', 'No se aceptan importes negativos');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"systemId":"motor","solution":"x","partsAmount":100}'), 'invalid', 'El desglose exige refacciones y mano de obra');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"systemId":"no_existe","solution":"x"}'), 'invalid', 'El sistema debe existir en el catálogo');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"systemId":"motor","workshopType":"external","solution":"x"}'), 'invalid', 'Un proveedor externo necesita nombre');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  format('{"systemId":"motor","solution":"x","responsibleMemberId":"%s"}', (select id from public.company_members where company_id = :'b' limit 1))), 'invalid', 'El responsable debe ser de la misma empresa');
rollback;

-- Envío (sin pasos: revisión administrativa) y trabajo posterior de otra persona
begin;
select tests.as_service();
select public.svc_save_record('00000000-0000-0000-0000-000000000071', :'a', :'form_id', :'rep1',
  (select data from public.records where id = :'rep1'), (select version from public.records where id = :'rep1'), true);
commit;

-- Un segundo mecánico (misma capacidad) agrega un trabajo al MISMO expediente
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000073', 'mecanico2.a@ikaris.test', '{"full_name":"Mecánico Dos"}');
begin;
select tests.as_service();
select public.admin_add_member(:'a', '00000000-0000-0000-0000-000000000073', array['taller']);
commit;
begin;
select tests.as_service();
select (public.svc_save_intervention('00000000-0000-0000-0000-000000000073', :'a', :'rep1', null,
  '{"systemId":"enfriamiento","laborDescription":"Cambio de termostato","solution":"Temperatura estable","costAmount":"650.50"}'::jsonb)) ->> 'id' as int3 \gset
commit;

begin;
select tests.eq((select count(*) from public.records where form_id = :'form_id')::int, 1, 'Varias personas, un solo expediente');
select tests.eq((select created_by from public.record_interventions where id = :'int3'), '00000000-0000-0000-0000-000000000073'::uuid, 'Cada trabajo conserva su autor');
select tests.eq((select count(*) from public.record_events where record_id = :'rep1' and type = 'intervention_added')::int, 3, 'Cada trabajo queda en el historial');
select tests.eq((select count(*) from public.notifications where record_id = :'rep1' and type = 'intervention_added' and user_id = '00000000-0000-0000-0000-000000000071')::int, 1, 'Se avisa al creador del reporte');
select tests.eq((select status from public.records where id = :'rep1'), 'in_review', 'Agregar trabajos no cambia el estado administrativo');
-- El segundo mecánico no edita el trabajo de otro sin capacidad de empresa... aquí sí la tiene (empresa)
select tests.as_service();
select tests.eq((public.svc_save_intervention('00000000-0000-0000-0000-000000000073', :'a', :'rep1', :'int2',
  '{"systemId":"electrico","failureDescription":"Batería sin carga","diagnosis":"Alternador dañado","workshopType":"external","workshopName":"Taller eléctrico Yamamoto","costAmount":2600}'::jsonb, 1)) ->> 'costAmount', '2600.00', 'Con capacidad de empresa puede completar el costo de otro trabajo');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, %L, %L::jsonb, 1)', '00000000-0000-0000-0000-000000000073', :'a', :'rep1', :'int2',
  '{"systemId":"electrico","solution":"x"}'), 'conflict', 'Bloqueo optimista entre dos personas');
rollback;

-- Quién NO puede registrar trabajos
begin;
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-0000000000d1', :'a', :'rep1',
  '{"systemId":"motor","solution":"x"}'), 'not_found', 'Un colaborador que solo ve lo suyo no ve el reporte');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000072', :'a', :'rep1',
  '{"systemId":"motor","solution":"x"}'), 'forbidden', 'Gerencia consulta pero no registra trabajos sin la capacidad');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-0000000000b1', :'b', :'rep1',
  '{"systemId":"motor","solution":"x"}'), 'not_found', 'Otra empresa no puede registrar trabajos (aunque cambie la empresa)');
select tests.login('00000000-0000-0000-0000-0000000000b1');
select tests.throws(format('select public.list_record_interventions(%L, %L)', :'b', :'rep1'), 'not_found', 'Otra empresa no lee las intervenciones');
select tests.throws(format('select public.list_maintenance_reports(%L)', :'a'), 'forbidden', 'Otra empresa no consulta los reportes de A');
select tests.eq((public.list_maintenance_reports(:'b') ->> 'total')::int, 0, 'Dirección de B no ve reportes de A en su empresa');
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.throws(format('select public.list_maintenance_reports(%L)', :'a'), 'forbidden', 'Sin la capacidad de consulta no hay tabla de seguimiento');
rollback;

-- Consulta de Gerencia de Operaciones: totales sin duplicar
begin;
select tests.login('00000000-0000-0000-0000-000000000072');
select public.list_maintenance_reports(:'a') -> 'items' -> 0 as fila \gset
select tests.eq((:'fila'::jsonb ->> 'interventions')::int, 3, 'Tres trabajos en el reporte');
select tests.eq((:'fila'::jsonb ->> 'repairTotal')::numeric, 2500.50, 'Total de reparación = 1850 + 650.50 (el pendiente no suma)');
select tests.eq((:'fila'::jsonb ->> 'repairPending')::int, 1, 'Se informa un costo pendiente');
select tests.eq((:'fila'::jsonb ->> 'expensesTotal')::numeric, 570.00, 'Gastos = V-F + V-C capturados');
select tests.eq((:'fila'::jsonb ->> 'expensesMissing')::int, 2, 'Faltan V-T y GEN. (vacío no es cero)');
select tests.eq(:'fila'::jsonb -> 'systems', '["electrico", "enfriamiento"]'::jsonb, 'Sistemas involucrados sin repetir');
select tests.eq(:'fila'::jsonb ->> 'unitNumber', '39', 'Unidad del catálogo');
select tests.eq((public.list_maintenance_reports(:'a', '{"systemId":"enfriamiento"}') ->> 'total')::int, 1, 'Filtro por sistema: el reporte cuenta una vez aunque tenga dos trabajos de enfriamiento');
select tests.eq((public.list_maintenance_reports(:'a', '{"systemId":"motor"}') ->> 'total')::int, 0, 'Filtro por sistema sin coincidencias');
select tests.eq((public.list_maintenance_reports(:'a', '{"workshop":"Yamamoto"}') ->> 'total')::int, 1, 'Filtro por taller');
select tests.eq((public.list_maintenance_reports(:'a', '{"responsible":"Mecánico"}') ->> 'total')::int, 0, 'Filtro por responsable (nadie asignado aún)');
select tests.eq((public.list_maintenance_reports(:'a', '{"from":"2026-12-11"}') ->> 'total')::int, 0, 'Filtro por periodo');
select tests.eq((public.list_maintenance_reports(:'a', '{"export":true}') -> 'items' -> 0 -> 'items' -> 0 ->> 'laborDescription'), 'SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR', 'La exportación de detalle incluye la mano de obra');
select tests.eq((public.maintenance_kpis(:'a', '{}') ->> 'repairCost')::numeric, 2500.50, 'Indicador de costo sin duplicar');
select tests.eq((public.maintenance_kpis(:'a', '{}') ->> 'openReports')::int, 1, 'Un reporte abierto');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-000000000071');
select tests.throws(format('select public.list_maintenance_reports(%L)', :'a'), 'forbidden', 'El rol Taller registra trabajos pero no tiene la tabla de seguimiento si no se le asigna');
rollback;

-- Estado operativo (campo de estado personalizado): no reinicia la revisión
begin;
select tests.as_service();
select public.svc_set_tracking_fields('00000000-0000-0000-0000-000000000071', :'a', :'rep1', '{"estado_operativo":"en_reparacion","fecha_ingreso_taller":"2026-12-10"}'::jsonb,
  (select version from public.records where id = :'rep1'));
commit;

begin;
select tests.eq((select data ->> 'estado_operativo' from public.records where id = :'rep1'), 'en_reparacion', 'El mecánico actualiza el estado operativo después del envío');
select tests.eq((select status from public.records where id = :'rep1'), 'in_review', 'El seguimiento no reinicia la revisión administrativa');
select tests.as_service();
select tests.throws(format('select public.svc_set_tracking_fields(%L, %L, %L, %L::jsonb, %s)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"km_actual":1}', (select version from public.records where id = :'rep1')), 'forbidden', 'Solo los campos de seguimiento se actualizan así');
select tests.as_service();
select tests.throws(format('select public.svc_set_tracking_fields(%L, %L, %L, %L::jsonb, %s)', '00000000-0000-0000-0000-000000000072', :'a', :'rep1',
  '{"estado_operativo":"terminada"}', (select version from public.records where id = :'rep1')), 'forbidden', 'Quien solo consulta no cambia el estado');
select tests.as_service();
select tests.throws(format('select public.svc_set_tracking_fields(%L, %L, %L, %L::jsonb, %s)', '00000000-0000-0000-0000-000000000071', :'a', :'rep1',
  '{"estado_operativo":"inventado"}', (select version from public.records where id = :'rep1')), 'invalid', 'El estado debe ser una opción válida');
rollback;

-- Segundo reporte, misma unidad y sistema → falla recurrente; la unidad cuenta una vez
begin;
select tests.as_service();
select (public.svc_save_record('00000000-0000-0000-0000-000000000071', :'a', :'form_id', null,
  jsonb_build_object('unidad', :'unit39', 'km_actual', 214000, 'fecha_reporte', '2026-12-14', 'tipo_reporte', jsonb_build_array('fallo', 'relevo'),
    'unidad_relevo', :'unit71', 'motivo_relevo', 'Unidad en taller', 'estado_operativo', 'en_diagnostico', 'reincidencia', 'si', 'reporte_anterior', :'rep1'), 1, true)) ->> 'id' as rep2 \gset
select tests.as_service();
select public.svc_save_intervention('00000000-0000-0000-0000-000000000071', :'a', :'rep2', null, '{"systemId":"enfriamiento","failureDescription":"Vuelve a calentar"}'::jsonb);
commit;

begin;
select tests.login('00000000-0000-0000-0000-000000000072');
select tests.eq((public.maintenance_kpis(:'a', '{}') ->> 'unitsInShop')::int, 1, 'Unidades en reparación: la unidad 39 cuenta una vez con dos reportes');
select tests.eq((public.maintenance_kpis(:'a', '{}') -> 'recurring' -> 0 ->> 'systemId'), 'enfriamiento', 'Falla recurrente detectada por unidad y sistema');
select tests.eq((public.maintenance_kpis(:'a', '{}') -> 'recurring' -> 0 ->> 'reports')::int, 2, 'Cuenta reportes distintos, no trabajos');
select tests.eq((public.maintenance_kpis(:'a', '{}') ->> 'reincidenceFlagged')::int, 1, 'Un reporte marcado como reincidencia');
select tests.eq((public.list_maintenance_reports(:'a', '{"reportType":"relevo"}') ->> 'total')::int, 1, 'Filtro por tipo de reporte (varios tipos a la vez)');
select tests.eq((public.list_maintenance_reports(:'a', '{"operationalStatus":"abiertos"}') ->> 'total')::int, 2, 'Filtro de reportes abiertos');
select tests.eq((public.list_maintenance_reports(:'a', ('{"unitId":"' || :'unit39' || '"}')::jsonb) ->> 'total')::int, 2, 'Filtro por unidad');
rollback;

-- Cancelado: ya no se registran trabajos
begin;
select tests.as_service();
select public.svc_transition('00000000-0000-0000-0000-000000000071', :'a', :'rep2', 'cancel', (select version from public.records where id = :'rep2'), 'Duplicado');
select tests.as_service();
select tests.throws(format('select public.svc_save_intervention(%L, %L, %L, null, %L::jsonb)', '00000000-0000-0000-0000-000000000071', :'a', :'rep2',
  '{"systemId":"motor","solution":"x"}'), 'forbidden', 'Un reporte cancelado no admite trabajos nuevos');
rollback;

-- Quitar un trabajo exige motivo y queda en el historial
begin;
select tests.as_service();
select tests.throws(format('select public.svc_delete_intervention(%L, %L, %L, 1, %L)', '00000000-0000-0000-0000-000000000071', :'a', :'int1', ''), 'invalid', 'Quitar un trabajo exige motivo');
select tests.as_service();
select public.svc_delete_intervention('00000000-0000-0000-0000-000000000071', :'a', :'int1', 1, 'Capturado por error');
select tests.eq((select count(*) from public.record_events where record_id = :'rep1' and type = 'intervention_removed')::int, 1, 'Queda registro de quién lo quitó');
rollback;

-- Archivos de un trabajo: ruta de la misma empresa y del mismo reporte
begin;
select tests.as_service();
select tests.throws(format('select public.svc_register_intervention_file(%L, %L, %L, %L, %L, %L, 100)', '00000000-0000-0000-0000-000000000071', :'a', :'int1',
  :'b' || '/x/y.jpg', 'y.jpg', 'image/jpeg'), 'invalid', 'No se registran archivos con ruta de otra empresa');
select tests.as_service();
select public.svc_register_intervention_file('00000000-0000-0000-0000-000000000071', :'a', :'int1', :'a' || '/' || :'rep1' || '/foto.jpg', 'foto.jpg', 'image/jpeg', 100) as file1 \gset
select tests.login('00000000-0000-0000-0000-000000000072');
select tests.eq(jsonb_array_length(public.list_record_interventions(:'a', :'rep1') -> 'items' -> 0 -> 'files'), 1, 'La miniatura aparece en el trabajo para quien consulta');
reset role;
select tests.as_service();
select tests.throws(format('select public.svc_remove_file(%L, %L, %L)', '00000000-0000-0000-0000-000000000072', :'a', :'file1'), 'forbidden', 'Quien solo consulta no quita evidencias');
rollback;

-- El expediente informa el tipo de formulario (la interfaz muestra paneles de taller)
begin;
select tests.login('00000000-0000-0000-0000-000000000072');
select tests.eq(public.get_record(:'a', :'rep1') -> 'form' ->> 'kind', 'maintenance'::text, 'get_record devuelve form.kind');
reset role;
rollback;

-- Eliminar formulario: solo borradores nunca publicados y sin respuestas
begin;
select tests.as_service();
select public.svc_create_maintenance_form('00000000-0000-0000-0000-0000000000a1', :'a', 'BORRAR', 'Para borrar', null, :'dep_taller', :'plantilla'::jsonb) as borrar_id \gset
select tests.as_service();
select tests.throws(format('select public.svc_delete_form(%L, %L, %L)', '00000000-0000-0000-0000-000000000071', :'a', :'borrar_id'), 'forbidden', 'Sin forms.delete no se elimina');
select tests.as_service();
select tests.throws(format('select public.svc_delete_form(%L, %L, %L)', '00000000-0000-0000-0000-0000000000a1', :'a', :'form_id'), 'invalid', 'Un formulario publicado no se elimina (se archiva)');
select tests.as_service();
select tests.throws(format('select public.svc_delete_form(%L, %L, %L)', '00000000-0000-0000-0000-0000000000a1', :'b', :'borrar_id'), 'forbidden', 'Otra empresa no elimina el formulario');
select tests.as_service();
select public.svc_delete_form('00000000-0000-0000-0000-0000000000a1', :'a', :'borrar_id');
select tests.eq((select count(*) from public.forms where id = :'borrar_id')::int, 0, 'El borrador sin respuestas se elimina');
rollback;

\echo 'Todas las pruebas de taller pasaron'
