-- =====================================================================
-- Pruebas de aislamiento multiempresa y anti-escalamiento.
-- Se ejecutan contra Postgres local (ver scripts/test-db.sh).
-- Cada aserción fallida aborta el script con un mensaje claro.
-- =====================================================================
\set ON_ERROR_STOP 1

create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end; $$;

create function tests.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  execute 'set local role service_role';
end; $$;

-- Ejecuta SQL y exige que falle con el "hint" (código de negocio) o SQLSTATE esperado.
create function tests.throws(p_sql text, p_expected text, p_label text) returns void language plpgsql as $$
declare v_hint text; v_state text; v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint, v_state = returned_sqlstate, v_msg = message_text;
    if v_hint = p_expected or v_state = p_expected then
      raise notice 'OK  · %', p_label;
      return;
    end if;
    raise exception 'FALLÓ · % · se esperaba %, se obtuvo % / % (%)', p_label, p_expected, v_hint, v_state, v_msg;
  end;
  raise exception 'FALLÓ · % · se esperaba error %, pero la operación se ejecutó', p_label, p_expected;
end; $$;

create function tests.eq(p_actual anyelement, p_expected anyelement, p_label text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FALLÓ · % · esperado %, obtenido %', p_label, p_expected, p_actual;
  end if;
  raise notice 'OK  · %', p_label;
end; $$;

grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------
-- Datos: usuarios y empresas
-- ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'super@ikaris.test',  '{"full_name":"Super Admin"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'admin.a@ikaris.test', '{"full_name":"Admin A"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin2.a@ikaris.test','{"full_name":"Admin A Dos"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin.b@ikaris.test', '{"full_name":"Admin B"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'colab.a@ikaris.test', '{"full_name":"Colaborador A"}'),
  ('00000000-0000-0000-0000-0000000000d1', 'ambas@ikaris.test',   '{"full_name":"Usuario Ambas"}'),
  ('00000000-0000-0000-0000-0000000000e1', 'nuevo@ikaris.test',   '{"full_name":"Nuevo"}');

update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000000a';

begin;
select tests.as_service();
select public.platform_create_company('Empresa A', 'empresa-a', 'EMA') as a \gset
select public.platform_create_company('Empresa B', 'empresa-b', 'EMB') as b \gset
select public.platform_add_company_admin(:'a', '00000000-0000-0000-0000-0000000000a1');
select public.platform_add_company_admin(:'b', '00000000-0000-0000-0000-0000000000b1');
select public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000c1', array['colaborador']) as colab_a_member \gset
select public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000d1', array['colaborador']);
select public.admin_add_member(:'b', '00000000-0000-0000-0000-0000000000d1', array['finanzas']);
commit;

-- ---------------------------------------------------------------------
-- 1. Lectura aislada
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((select count(*) from public.companies)::int, 1, 'Admin A solo ve 1 empresa');
select tests.eq((select slug::text from public.companies), 'empresa-a', 'Admin A ve Empresa A');
select tests.eq((select count(*) from public.company_members where company_id = :'b')::int, 0, 'Admin A no ve miembros de B');
select tests.eq((select count(*) from public.roles where company_id = :'b')::int, 0, 'Admin A no ve roles de B');
select tests.throws(format('select public.get_my_context(%L)', :'b'), 'forbidden', 'Admin A no obtiene contexto de B aunque envíe su company_id');
select tests.throws(format('select public.admin_add_member(%L, %L, array[''colaborador''])', :'b', '00000000-0000-0000-0000-0000000000e1'),
  'forbidden', 'Admin A no puede agregar miembros a B');
select tests.eq((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000000b1')::int, 0, 'Admin A no ve el perfil de Admin B');
rollback;

-- ---------------------------------------------------------------------
-- 2. Escritura directa bloqueada (aunque se use la API de Supabase con el JWT)
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.throws(format('insert into public.member_roles (company_id, member_id, role_id) select %L, %L, id from public.roles where key = ''company_admin'' and company_id = %L', :'a', :'colab_a_member', :'a'),
  '42501', 'Colaborador no puede insertarse roles directamente');
select tests.throws('update public.profiles set is_platform_admin = true where id = auth.uid()', '42501', 'Colaborador no puede volverse superadministrador');
select tests.throws(format('select public.admin_set_member_roles(%L, %L, array[''company_admin''])', :'a', :'colab_a_member'),
  'forbidden', 'Colaborador no puede cambiar sus roles por RPC');
select tests.throws(format('select public.admin_add_member(%L, %L, array[''colaborador''])', :'a', '00000000-0000-0000-0000-0000000000e1'),
  'forbidden', 'Colaborador no puede agregar usuarios');
select tests.eq((select count(*) from public.audit_log)::int, 0, 'Colaborador no ve la auditoría');
rollback;

begin;
set local role anon;
select tests.throws('select count(*) from public.companies', '42501', 'Anónimo no puede leer empresas');
rollback;

-- ---------------------------------------------------------------------
-- 3. Usuario con dos empresas: permisos según la empresa activa
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000d1');
select tests.eq((select count(*) from public.companies)::int, 2, 'Usuario con dos asignaciones ve 2 empresas');
select tests.eq(public.get_my_context(:'a') -> 'permissions' ->> 'responses.view', 'own', 'En A es colaborador (alcance propio)');
select tests.eq(public.get_my_context(:'b') -> 'permissions' ->> 'responses.view', 'company', 'En B es finanzas (alcance empresa)');
select tests.eq(public.get_my_context(:'a') -> 'permissions' ->> 'budgets.approve', null, 'En A no puede autorizar presupuestos');
rollback;

-- ---------------------------------------------------------------------
-- 4. Integridad entre empresas con llaves foráneas compuestas
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000b1');
select public.admin_save_department(:'b', null, 'Compras B', 'COMB', null) as dept_b \gset
commit;
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.throws(format('select public.admin_update_member_org(%L, %L, %L, null)', :'a', :'colab_a_member', :'dept_b'),
  '23503', 'No se puede asignar un departamento de B a un miembro de A');
rollback;

-- ---------------------------------------------------------------------
-- 5. Anti-escalamiento y último administrador
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select (select id from public.company_members where user_id = auth.uid() and company_id = :'a') as admin_a_member \gset
select tests.throws(format('select public.admin_set_member_roles(%L, %L, array[''colaborador''])', :'a', :'admin_a_member'),
  'forbidden', 'Admin no puede modificar sus propios roles');
select tests.throws(format('select public.admin_set_member_status(%L, %L, ''inactive'')', :'a', :'admin_a_member'),
  'forbidden', 'Admin no puede desactivarse a sí mismo');
-- Rol personalizado con solo administración de usuarios
select public.admin_save_role(:'a', null, 'gestor_usuarios', 'Gestor de usuarios', null,
  '[{"key":"users.view","scope":"company"},{"key":"users.manage","scope":"company"}]'::jsonb) as gestor_role \gset
select public.admin_save_role(:'a', null, 'visor', 'Visor de usuarios', null,
  '[{"key":"users.view","scope":"company"}]'::jsonb);
select public.admin_set_member_roles(:'a', :'colab_a_member', array['gestor_usuarios']);
select tests.throws(format('select public.admin_save_role(%L, null, ''x'', ''X'', null, ''[{"key":"nope.view","scope":"company"}]''::jsonb)', :'a'),
  'invalid', 'Permiso inexistente rechazado');
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000c1');
select tests.throws(format('select public.admin_add_member(%L, %L, array[''company_admin''])', :'a', '00000000-0000-0000-0000-0000000000e1'),
  'forbidden', 'Gestor de usuarios no puede otorgar Administrador de empresa');
select tests.eq(public.admin_add_member(:'a', '00000000-0000-0000-0000-0000000000e1', array['visor']) is not null, true,
  'Gestor de usuarios sí puede otorgar un rol con permisos que él tiene');
select tests.throws(format('select public.admin_save_role(%L, %L, ''gestor_usuarios'', ''Gestor'', null, ''[{"key":"roles.manage","scope":"company"}]''::jsonb)', :'a', :'gestor_role'),
  'forbidden', 'Gestor no puede ampliar su propio rol');
select tests.throws(format('select public.admin_set_member_status(%L, %L, ''inactive'')', :'a', :'admin_a_member'),
  'forbidden', 'Gestor no puede desactivar a alguien con más privilegios');
rollback;

begin;
select tests.as_service();
select tests.throws(format('select public.admin_set_member_status(%L, %L, ''inactive'')', :'a', :'admin_a_member'),
  'last_admin', 'No se puede desactivar al último administrador');
rollback;

-- ---------------------------------------------------------------------
-- 6. Auditoría
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((select count(*) > 0 from public.audit_log where company_id = :'a'), true, 'Admin A ve la auditoría de A');
select tests.eq((select count(*) from public.audit_log where company_id = :'b')::int, 0, 'Admin A no ve la auditoría de B');
rollback;

begin;
select tests.throws('update public.audit_log set summary = ''x''', 'P0001', 'La auditoría es inmutable incluso para el propietario');
rollback;


-- ---------------------------------------------------------------------
-- 7. Consultas administrativas
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((public.admin_list_members(:'a') ->> 'total')::int >= 3, true, 'Admin A lista miembros de A');
select tests.eq((select bool_and(x ->> 'email' not like 'admin.b%') from jsonb_array_elements(public.admin_list_members(:'a') -> 'items') x), true, 'El listado de A no incluye usuarios exclusivos de B');
select tests.eq((public.admin_list_members(:'a', 'colab') ->> 'total')::int, 1, 'Búsqueda por nombre funciona');
select tests.throws(format('select public.admin_list_members(%L)', :'b'), 'forbidden', 'Admin A no lista miembros de B');
select tests.throws(format('select public.list_departments(%L)', :'b'), 'forbidden', 'Admin A no lista departamentos de B');
select tests.eq(jsonb_array_length(public.admin_list_roles(:'a')) >= 6, true, 'Admin A lista los roles de A');
select tests.eq((public.admin_list_audit(:'a') ->> 'total')::int > 0, true, 'Admin A consulta auditoría paginada');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-0000000000d1');
select tests.throws(format('select public.admin_list_members(%L)', :'a'), 'forbidden', 'Colaborador no lista usuarios');
select tests.throws('select public.platform_list_companies()', 'forbidden', 'Solo el superadministrador lista todas las empresas');
rollback;


-- ---------------------------------------------------------------------
-- 8. Superadministradores (decisión del propietario)
-- ---------------------------------------------------------------------
begin;
select tests.login('00000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.companies)::int, 2, 'Superadmin ve ambas empresas sin membresía');
select tests.eq(public.get_my_context(:'b') -> 'permissions' ->> 'payroll.approve', 'company', 'Superadmin tiene todos los permisos en B');
select tests.eq((public.admin_list_members(:'b') ->> 'total')::int >= 2, true, 'Superadmin lista miembros de B');
select tests.eq(jsonb_array_length(public.get_my_companies()), 2, 'get_my_companies devuelve ambas para superadmin');
select tests.throws('select public.platform_set_platform_admin(auth.uid(), false)', 'forbidden', 'Superadmin no puede retirarse a sí mismo');
select public.platform_set_platform_admin('00000000-0000-0000-0000-0000000000a2', true);
select tests.eq(jsonb_array_length(public.platform_list_admins()), 2, 'Superadmin crea un segundo superadmin');
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((select count(*) from public.companies)::int, 1, 'Admin de empresa sigue viendo solo su empresa');
select tests.throws('select public.platform_set_platform_admin(''00000000-0000-0000-0000-0000000000c1'', true)', 'forbidden', 'Admin de empresa no puede crear superadmins');
rollback;

begin;
select tests.as_service();
select public.platform_add_company_admin(:'a', '00000000-0000-0000-0000-0000000000a2') as super2_member \gset
commit;

begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.throws(format('select public.admin_set_member_status(%L, %L, ''inactive'')', :'a', :'super2_member'),
  'forbidden', 'Admin de empresa no puede desactivar a un superadmin');
select tests.throws(format('select public.admin_set_member_roles(%L, %L, array[''colaborador''])', :'a', :'super2_member'),
  'forbidden', 'Admin de empresa no puede cambiar roles de un superadmin');
rollback;

begin;
select tests.login('00000000-0000-0000-0000-00000000000a');
select public.platform_set_platform_admin('00000000-0000-0000-0000-0000000000a2', false);
select tests.eq((public.platform_list_audit() ->> 'total')::int >= 2, true, 'Auditoría de plataforma registra cambios de superadmin');
rollback;

\echo '======================================'
\echo 'Todas las pruebas de aislamiento pasaron'
\echo '======================================'
