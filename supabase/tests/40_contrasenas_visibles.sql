-- =====================================================================
-- Pruebas: contraseñas visibles para Dirección (copia cifrada), usuario
-- sugerido nombre.apellido y permisos efectivos en la lista de usuarios.
-- Se ejecuta después de 30_correcciones_y_bloque3.sql (reutiliza datos).
-- =====================================================================
\set ON_ERROR_STOP 1

select id as a from public.companies where slug = 'empresa-a' \gset
select id as b from public.companies where slug = 'empresa-b' \gset
select id as m_colab from public.company_members where company_id = :'a' and user_id = '00000000-0000-0000-0000-0000000000c1' \gset
select id as m_ambas from public.company_members where company_id = :'a' and user_id = '00000000-0000-0000-0000-0000000000d1' \gset
select id as m_admin from public.company_members where company_id = :'a' and user_id = '00000000-0000-0000-0000-0000000000a1' \gset

begin;
select tests.eq((select count(*) from app.login_accounts where must_change_password)::int, 0, 'Ninguna cuenta queda obligada a cambiar contraseña');
select tests.eq(has_function_privilege('authenticated', 'public.svc_finish_login_reset(uuid,uuid,text)', 'execute'), false, 'El navegador no puede guardar copias cifradas directamente');
select tests.eq(has_function_privilege('authenticated', 'public.svc_create_login_member(uuid,uuid,uuid,text,text[],uuid,uuid,uuid,text)', 'execute'), false, 'El alta con copia cifrada es solo del servidor');
select tests.eq(has_function_privilege('anon', 'public.admin_member_password_ciphers(uuid)', 'execute'), false, 'Sin sesión no se consultan contraseñas');

-- Dirección de la empresa A
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq(public.admin_member_password_ciphers(:'a') ? :'m_colab', true, 'Dirección ve la cuenta de su colaborador');
select tests.eq(public.admin_member_password_ciphers(:'a') ? :'m_ambas', false, 'No ve cuentas compartidas con otra empresa');
select tests.eq(public.admin_member_password_ciphers(:'a') ? :'m_admin', false, 'Su propia cuenta no aparece en la tabla de contraseñas');
select tests.eq(public.admin_member_password_ciphers(:'a') ->> :'m_colab', null, 'Cuenta anterior: contraseña no registrada');

-- Editar contraseña: ya no es temporal y se guarda la copia cifrada
select tests.login('00000000-0000-0000-0000-0000000000a1');
select public.admin_begin_login_reset(:'a', :'m_colab', 'colab.alfa', '11111111-2222-4333-8444-555555555555');
reset role;
select tests.eq((select must_change_password from app.login_accounts where user_id = '00000000-0000-0000-0000-0000000000c1'), false, 'La contraseña que asigna Dirección no es temporal');
select tests.as_service();
select public.svc_finish_login_reset('00000000-0000-0000-0000-0000000000c1', '11111111-2222-4333-8444-555555555555', 'v1:prueba');
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq(public.admin_member_password_ciphers(:'a') ->> :'m_colab', 'v1:prueba', 'Se guarda la copia cifrada de la nueva contraseña');
reset role;
select tests.eq((select pending from app.login_accounts where user_id = '00000000-0000-0000-0000-0000000000c1'), false, 'El acceso queda habilitado');

-- Usuario sugerido
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq(public.admin_suggest_username(:'a', 'colab.alfa'), 'colab.alfa2', 'Si el usuario existe se agrega un número');
select tests.eq(public.admin_suggest_username(:'a', 'libre.nuevo'), 'libre.nuevo', 'Un usuario libre se conserva');
select tests.throws(format('select public.admin_suggest_username(%L, %L)', :'a', '¿?'), 'invalid', 'Rechaza una base inválida');

-- Permisos efectivos en la lista
select tests.eq((select jsonb_array_length(i -> 'permissions') > 0 from jsonb_array_elements(public.admin_list_members(:'a') -> 'items') i where i ->> 'id' = :'m_colab'), true, 'La lista trae los permisos del colaborador');
select tests.eq((select count(*) - count(distinct p ->> 'key') from jsonb_array_elements(public.admin_list_members(:'a') -> 'items') i, jsonb_array_elements(i -> 'permissions') p where i ->> 'id' = :'m_admin')::int, 0, 'Cada permiso aparece una vez con su mayor alcance');

rollback;

-- Sin permiso o de otra empresa
begin;
select tests.login('00000000-0000-0000-0000-0000000000a9');
select tests.throws(format('select public.admin_member_password_ciphers(%L)', :'a'), 'forbidden', 'Un colaborador no ve contraseñas');
select tests.throws(format('select public.admin_suggest_username(%L, %L)', :'a', 'ana.lopez'), 'forbidden', 'Un colaborador no consulta usuarios');
select tests.login('00000000-0000-0000-0000-0000000000b1');
select tests.throws(format('select public.admin_member_password_ciphers(%L)', :'a'), 'forbidden', 'Dirección de otra empresa no ve estas contraseñas');
rollback;

-- Superadministradores en la lista (sin ser miembros)
begin;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.eq((select (i ->> 'isPlatformAdmin')::boolean from jsonb_array_elements(public.admin_list_members(:'a') -> 'items') i where i ->> 'userId' = '00000000-0000-0000-0000-00000000000a'), true, 'El superadministrador aparece en Usuarios de cada empresa');
select tests.eq((select (i ->> 'canManageCredentials')::boolean from jsonb_array_elements(public.admin_list_members(:'a') -> 'items') i where i ->> 'userId' = '00000000-0000-0000-0000-00000000000a'), false, 'Dirección no edita al superadministrador');
select tests.eq((public.admin_list_members(:'a') -> 'items' -> 0 ->> 'isPlatformAdmin')::boolean, true, 'Los superadministradores van primero');
select tests.eq((select count(*) from jsonb_array_elements(public.admin_list_members(:'a', null, 'inactive') -> 'items') i where (i ->> 'isPlatformAdmin')::boolean)::int, 0, 'No aparecen en el filtro de inactivos');
select tests.eq(public.admin_member_password_ciphers(:'a') ? '00000000-0000-0000-0000-00000000000a', false, 'Su contraseña no se expone a Dirección');
rollback;

\echo 'Todas las pruebas de contraseñas visibles pasaron'
