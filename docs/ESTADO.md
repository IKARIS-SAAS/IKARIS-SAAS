# Estado de implementación

Leyenda: ✅ implementado y probado automáticamente · 🟡 implementado, verificación manual (requiere Supabase real) · 🧪 simulado · ⏳ pendiente

Pruebas automáticas actuales: **168 SQL** (`npm run test:db`), **55 API** (`npm test`), `npm run typecheck` y `npm run build:web` sin errores. Las capturas `capturas/b2-*.png` y `capturas/b3-*.png` se tomaron con una API simulada **solo para revisar el diseño**; el producto no contiene datos de demostración.

## Bloque 1 · Base

| Funcionalidad | Estado | Notas |
|---|---|---|
| Esquema multiempresa con llaves compuestas | ✅ | Pruebas SQL |
| RLS en todas las tablas, escritura directa revocada | ✅ | Pruebas SQL |
| Roles, permisos con alcance, anti-escalamiento, último administrador | ✅ | Pruebas SQL |
| Auditoría inmutable | ✅ | Pruebas SQL |
| API: verificación de JWT, empresa activa verificada, validación, errores | ✅ | Pruebas con Supabase simulado (`vitest`) |
| Superadministradores: acceso a ambas empresas sin asignación | ✅ | Pruebas SQL |
| Invitar usuario, inicio de sesión, recuperación de contraseña | 🟡 | |
| Usuarios, roles, departamentos, auditoría, plataforma | 🟡 | Departamento y puesto de un usuario existente: botón «Puesto» en Usuarios |
| Estados de carga, vacío, error, sin permiso, sin conexión; versión móvil | 🟡 | |
| Despertar la API al abrir el programa | 🟡 | Ping a `/health` al cargar la página |

## Bloque 2 · Formularios, respuestas y aprobaciones

| Funcionalidad | Estado | Notas |
|---|---|---|
| Formularios: crear, editar borrador, publicar versión inmutable, archivar, reactivar, duplicar | ✅ BD · 🟡 pantalla | |
| Constructor: secciones, 16 tipos de campo, orden, propiedades, opciones, validaciones | 🟡 | Orden con botones subir/bajar (accesible con teclado); arrastrar y soltar: ⏳ |
| Campos condicionales, calculados, grupos repetibles, relaciones | ✅ motor · 🟡 pantalla | Mismo motor en navegador y API |
| Campos sensibles (ocultos en tabla, detalle, búsqueda, filtros, orden y exportación) | ✅ | Pruebas SQL + API |
| Accesos por formulario (rol, departamento, persona) | ✅ BD · 🟡 pantalla | |
| Flujo de aprobación configurable (pasos, condición, plazo) | ✅ | Pruebas SQL |
| Captura con borrador, envío, reenvío tras devolución | ✅ BD/API · 🟡 pantalla | Aviso al salir con cambios sin guardar |
| Archivos adjuntos (bucket privado, URL firmada) | 🟡 | Requiere Supabase Storage real |
| Tabla de respuestas: pestañas con conteo, búsqueda, rango de fechas, filtros por campo, orden, columnas, vistas guardadas, paginación en servidor, selección | ✅ BD · 🟡 pantalla | Tarjetas en celular |
| Acciones masivas: aprobar, eliminar, exportar selección | ✅ API · 🟡 pantalla | Cada registro se valida por separado |
| Detalle: datos, pasos, historial con cambios, comentarios, archivos | 🟡 | |
| Aprobar / rechazar / devolver / cancelar / eliminar / restaurar | ✅ | Doble aprobación imposible (llave única + versión) |
| Edición de solicitud aprobada → nueva revisión | ✅ | Pruebas SQL |
| Exportar Excel y PDF | ✅ Excel (prueba API) · 🟡 PDF | Excel al momento hasta 5 000 filas; de 5 001 a 50 000 en segundo plano. PDF hasta 2 000 |
| Bandeja «Pendientes» | 🟡 | Pestañas «Por aprobar» y «Mis solicitudes» |
| Notificaciones internas (campana) | ✅ BD · 🟡 pantalla | Tiempo real (Bloque 3) y consulta cada 60 s como respaldo |
| Tablero con indicadores reales y gráfica | 🟡 | Solo con el permiso «Ver tablero»; sin él, inicio de dos tarjetas |

## Correcciones a la versión de Saúl

| Corrección | Estado | Notas |
|---|---|---|
| Cambiar un campo de estado (status_select) ya no anula la aprobación ni reinicia la revisión | ✅ | Función dedicada `svc_set_record_field`; editar otros campos sí reinicia, como antes |
| Cambio administrativo de estado por **permiso** (`responses.change_status`) en vez del rol fijo company_admin | ✅ | Asignable desde Roles y permisos; la revisión administrativa avisa a quien tenga el permiso |
| Pruebas de los cambios de Saúl (revisión sin pasos, motivo obligatorio al cancelar, estado administrativo) | ✅ | `supabase/tests/30_correcciones_y_bloque3.sql` |
| Limpieza: carpetas `respaldo-*` fuera del proyecto, documentación al día | ✅ | |

## Rol Operativo e inicio simple

| Funcionalidad | Estado | Notas |
|---|---|---|
| Rol «Operativo» en cada empresa (existentes y nuevas) | ✅ | Ver formularios; crear, editar, enviar y ver **solo lo propio**. Sin tablero, exportar, aprobar ni administrar |
| Accesos de formularios: el rol Operativo responde donde responde Colaborador, viendo solo lo suyo | ✅ | Pruebas SQL |
| Inicio de dos tarjetas (Pendientes y Formularios) sin permiso «Ver tablero» | 🟡 | `/my-records` probado en API |
| «Inicio» siempre visible en el menú | 🟡 | |

## Bloque 3 · Tiempo real, push, recordatorios, exportaciones y organización

| Funcionalidad | Estado | Notas |
|---|---|---|
| Campana en tiempo real (Supabase Realtime) | ✅ RLS · 🟡 pantalla | Requiere `notifications` en la publicación supabase_realtime |
| Notificaciones push (Web Push, VAPID) | ✅ cola y contenido · 🟡 entrega | Solo título con folio + «Abre IKARIS para ver el detalle». Requiere claves VAPID |
| Preferencias: activar por dispositivo, pausar push, silenciar tipos | ✅ BD · 🟡 pantalla | |
| Recordatorios de pasos vencidos | ✅ | Uno por paso y por día. Cada 15 min con la API despierta; pg_cron opcional (README) |
| Exportaciones grandes en segundo plano | ✅ BD/API · 🟡 Storage | Bucket privado `exports`, enlace de 60 s, caducan a los 7 días, máx. 3 en proceso por persona |
| Puestos y equipos (pantallas) | ✅ BD/API · 🟡 pantalla | Llaves compuestas: sin integrantes de otra empresa |

## Acceso con usuario y contraseñas visibles para Dirección

| Funcionalidad | Estado | Notas |
|---|---|---|
| Inicio de sesión con usuario y contraseña (sin correo) | ✅ API · 🟡 pantalla | El correo interno `usuario@users.ikaris.invalid` nunca se muestra |
| Usuario = primer nombre + primer apellido (`saul.calderon`), con número si ya existe | ✅ | Sin acentos ni ñ; se puede corregir antes de guardar |
| Contraseña = 2 letras del nombre + 2 del apellido + símbolo `* + - _ @` + 4 dígitos (`SaCa@4821`) | ✅ | Generador criptográfico, mismo código en navegador y API |
| Tabla de Usuarios con departamento, puesto, roles, permisos efectivos y contraseña visible | ✅ BD/API · 🟡 pantalla | Mostrar/ocultar todas o una, copiar y editar |
| Editar contraseña (y usuario) desde la tabla | ✅ | Cierra las sesiones anteriores; ya no obliga a cambiarla |
| Copia cifrada AES-256-GCM, llave solo en la API (`CREDENTIALS_KEY`) | ✅ | Cuentas anteriores muestran «No registrada» hasta que Dirección asigne una |
| Superadministradores en la lista de cada empresa (solo lectura, primero) | ✅ | No son miembros de las empresas; se administran en «Empresas y superadmins» |
| Quién ve contraseñas | ✅ | Solo con «Administrar usuarios» (empresa). Superadministradores y cuentas compartidas entre empresas: solo el superadministrador |

## Pendiente

| Funcionalidad | Bloque |
|---|---|
| Arrastrar y soltar en el constructor (hoy: botones subir/bajar, accesibles con teclado) | 3b |
| Pruebas E2E de interfaz (Playwright) contra un Supabase de pruebas | 3b |
| RH, presupuestos, nómina, tableros por rol | 4–7 |
