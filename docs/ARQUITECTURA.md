# IKARIS-SAAS · Arquitectura y plan

Documento vivo. Versión 0.1 (Bloque 1). Las decisiones marcadas como **Supuesto** se pueden cambiar cuando se resuelvan las preguntas de la sección 2.

---

## 1. Dirección visual

Las tres referencias (tablero, formulario por pasos y tabla de respuestas) comparten un lenguaje que adoptamos como sistema de diseño:

| Elemento de la referencia | Cómo se aplica en IKARIS-SAAS |
|---|---|
| Barra lateral blanca con logo, selector de empresa arriba y usuario abajo | Igual. El selector de empresa es central porque define el contexto de seguridad. Solo aparecen módulos implementados y permitidos para el usuario. |
| Encabezado de página con *eyebrow* en mayúsculas azul, título grande y subtítulo | Componente `PageHeader` (eyebrow, título, descripción, acciones a la derecha). |
| Botón primario azul índigo sólido; secundarios blancos con borde | `Button` con variantes `primary`, `secondary`, `ghost`, `danger`, `link`. |
| Tarjetas blancas, bordes muy suaves, radio ~16 px, sombra discreta | `Card` con `rounded-2xl`, borde `line` y sombra `shadow-card`. Fondo general `#f6f7fb`. |
| Indicadores con icono en cuadro lavanda + cifra grande | `StatCard`. Cada cifra tendrá fórmula y fuente definidas (sección 9). |
| Gráficas de área con degradado azul/violeta translúcido; dona azul→violeta→lavanda | Paleta "tornasol": cian `#22c3ee` → azul `#4f7cff` → índigo `#3a3df0` → violeta `#8b5cf6` → lavanda `#c9b8ff`. Se usará solo en gráficas, logo y el panel de acceso. |
| Estados en píldora (Aprobada verde, En revisión lavanda, Pendiente ámbar) | `StatusBadge` con **icono + texto**, nunca solo color. |
| Formulario por pasos con resumen lateral y "Borrador guardado" | Base del capturador de formularios dinámicos (Bloque 2). |
| Tabla con pestañas con conteo, búsqueda, filtros en chips, columnas configurables, paginación | Base de la tabla de respuestas (Bloque 2). En Bloque 1 ya se usa en Usuarios con paginación del servidor. |

Reglas adicionales:
- Tipografía **Inter Variable** autoalojada (sin depender de Google Fonts).
- Texto secundario `#5f6580` (contraste ≥ 4.5:1 sobre blanco). Foco visible de 2 px en todos los controles.
- En celular: menú lateral deslizable, tablas convertidas en tarjetas con las **mismas acciones**, ventanas como hoja inferior a casi pantalla completa.
- Estados contemplados en cada pantalla: carga (con aviso si el servidor tarda por arranque en frío), vacío, error con reintento, sin permisos, sin conexión (banner) y éxito (aviso breve, máx. 3 a la vez).
- Confirmación solo para acciones destructivas o de acceso (desactivar usuario, rechazar, eliminar). Lo demás se confirma con un aviso discreto.

## 2. Decisiones confirmadas (9 dic 2026)

| Tema | Decisión | Efecto en el diseño |
|---|---|---|
| País y moneda | Ambas empresas en México, MXN | Formatos `es-MX`, zona `America/Mexico_City`, montos en `numeric(14,2)`. |
| Nómina | IKARIS **calcula** a partir de parámetros configurables | Bloque 6: tablas de parámetros versionadas por vigencia (tarifas ISR, UMA, salario mínimo, cuotas IMSS, conceptos propios). Nada se codifica: cada valor tiene fecha de inicio y fin, y cada cálculo guarda la versión de parámetros usada. Antes de construirlo se validarán reglas y casos de prueba contigo o tu contador. |
| Superadministrador | Tú y otro superadmin ven y administran **ambas empresas sin asignación** | Implementado en la migración 0008 y la pantalla **Plataforma**. El resto de usuarios sigue necesitando asignación explícita por empresa. |
| Logione | No se usa código, datos ni procesos | Todo se modela desde cero; no hay migración de datos. |
| Aprobaciones | Las define quien tenga permiso, **por formulario y de forma visual** | Bloque 2: cada formulario tendrá una pestaña "Permisos y aprobaciones" con matriz por rol, departamento o persona (responder, ver, editar, aprobar) y pasos de aprobación arrastrables. |
| Presupuestos | Por departamento, con posibilidad de cambiar según el cliente | Bloque 5: el presupuesto se asigna a una "dimensión" (departamento por defecto) para poder agregar proyecto o partida sin rehacer tablas. Periodo configurable. |
| Infraestructura | Planes gratuitos al inicio; frontend como sitio estático | La API se despierta en cuanto se abre el programa (sección 11). |

## 3. Arquitectura

```
┌──────────────────────┐   HTTPS + JWT + X-Company-Id   ┌──────────────────────┐
│  React (Render       │ ─────────────────────────────▶ │  API Node / Express  │
│  sitio estático)     │                                │  (Render web service)│
│                      │ ◀── Realtime privado (Bloque 3)│                      │
└─────────┬────────────┘                                └─────────┬────────────┘
          │ solo Auth (login, recuperación,                       │ cliente "como el usuario"
          │ renovar token)                                        │ (clave publicable + JWT → RLS)
          ▼                                                       │ cliente secreto (solo Auth admin,
┌──────────────────────────────────────────────────────────┐     │ tareas de sistema)
│ Supabase: Auth · Postgres (RLS + funciones RPC) · Storage│ ◀───┘
│ · Realtime                                               │
└──────────────────────────────────────────────────────────┘
```

### Tecnologías

| Herramienta | Para qué | Por qué |
|---|---|---|
| **TypeScript** (todo el proyecto) | Tipado estático | En un ERP los errores caros son de forma de datos: un campo mal escrito, un permiso con otro nombre, un monto como texto. TypeScript los detecta al escribir. Además compartimos tipos y validaciones entre frontend y backend (`packages/shared`) y los refactors grandes son seguros. |
| **npm workspaces** | Monorepo | Un repositorio, tres paquetes, sin herramientas extra. |
| **Vite** | Servidor de desarrollo y build del frontend | Rápido, estándar actual para React. |
| **React Router** | Rutas | Navegación del SPA. |
| **TanStack Query** | Datos del servidor | Caché por empresa, reintentos, estados de carga/error consistentes. |
| **React Hook Form + Zod** | Formularios y validación | Validación declarativa; el mismo esquema Zod se valida en la API. |
| **Tailwind CSS 4** | Estilos | Tokens del sistema de diseño en un solo archivo (`styles/index.css`). |
| **lucide-react** | Iconos | Conjunto consistente, ligero. |
| **Express 5** | API | Conocido, estable, maneja errores asíncronos sin código extra. |
| **helmet, cors, express-rate-limit, pino** | Seguridad HTTP, orígenes permitidos, límite de solicitudes, logs estructurados sin tokens | Mínimo indispensable para producción. |
| **tsx** | Ejecutar TypeScript en Node | Evita un paso de compilación del backend. El chequeo de tipos se hace con `tsc`. |
| **Vitest + Supertest** | Pruebas de la API | |
| **SQL versionado en `supabase/migrations`** | Esquema reproducible | Se aplica con Supabase CLI (`db push`). |

Más adelante, solo cuando el módulo lo requiera: **ExcelJS** (exportar Excel), un generador de PDF en el servidor, **web-push** (notificaciones push), **Recharts** (gráficas).

### ¿Qué puede hacer React directamente con Supabase?

| Operación | ¿Directo? | Protección |
|---|---|---|
| Iniciar/cerrar sesión, recuperar contraseña, renovar token | Sí | Es la función de Supabase Auth; usa la clave publicable. |
| Suscribirse a notificaciones en tiempo real (Bloque 3) | Sí | Canales **privados** con políticas RLS sobre `realtime.messages`; el tema incluye empresa y usuario. |
| Subir/descargar archivos (Bloque 2) | No. La API emite URLs firmadas de corta duración | Bucket privado + políticas por empresa en la ruta (`{company_id}/…`). |
| Leer o escribir datos de negocio | No. Todo pasa por la API | Aun así, si alguien usa su JWT contra Supabase directamente: lectura limitada por RLS y **escritura revocada** en todas las tablas. Solo puede llamar a las funciones RPC, que validan permisos por sí mismas. |

### Defensa en profundidad (dónde se comprueba cada cosa)

1. **React**: oculta lo que el usuario no puede usar (solo comodidad, no seguridad).
2. **API**: verifica el JWT (`getClaims`), resuelve la empresa activa preguntando a la base de datos (`get_my_context`), valida entradas con Zod, aplica límites de solicitudes y formato único de errores.
3. **Postgres**: RLS en todas las tablas; sin permisos de escritura directa; funciones RPC `SECURITY DEFINER` que usan `auth.uid()` (nunca un usuario enviado por el cliente), comprueban permiso + alcance, aplican reglas anti-escalamiento y auditan en la misma transacción; llaves foráneas compuestas que impiden cruzar empresas.

## 4. Estrategia multiempresa

- Una sola base de datos con **`company_id` en cada tabla de empresa** (aislamiento por fila). Es lo adecuado para 2 empresas y permite usuarios con doble asignación.
- Cada tabla de empresa declara `unique (company_id, id)` y sus relaciones usan **llaves foráneas compuestas** `(company_id, x_id)`. Ejemplo: asignar a un usuario de la Empresa A un departamento de la Empresa B es rechazado por la base de datos (probado en `supabase/tests`).
- El navegador envía `X-Company-Id`; la API **no confía** en él: `get_my_context` comprueba membresía activa, empresa activa y usuario activo, y devuelve los permisos efectivos de esa empresa.
- Un usuario con asignación en ambas empresas ve el selector; sus permisos se evalúan según la empresa activa (probado: colaborador en A, finanzas en B).
- Al cambiar de empresa, el frontend descarta la caché de la empresa anterior.
- Archivos (Bloque 2): rutas `{company_id}/{entidad}/{id}/archivo`, bucket privado, políticas por empresa, descarga solo con URL firmada emitida tras validar permisos.
- Realtime (Bloque 3): temas `empresa:{company_id}:usuario:{user_id}` con política RLS.
- Exportaciones (Bloque 2): se generan en la API con el JWT del usuario, por lo que RLS y permisos por campo se aplican igual que en pantalla.

## 5. Usuarios, roles y permisos

- **Usuario** (`profiles`, 1:1 con Supabase Auth) ≠ **trabajador** (RH, Bloque 4). Puede haber trabajadores sin acceso.
- **Membresía** (`company_members`): asignación explícita usuario↔empresa con estado `active/inactive` y departamento/puesto.
- **Permiso** = `modulo.accion` (catálogo global en `permissions`). **Rol** por empresa con permisos y **alcance**: `own` < `team` < `department` < `company`. Un usuario puede tener varios roles; gana el mayor alcance.
- Resolución por niveles:
  - **Módulo**: permiso `modulo.accion` (implementado).
  - **Registro**: `app.can_access_record(company, permiso, dueño, departamento)` según alcance (implementado como función; se usará en respuestas).
  - **Formulario** (implementado): tabla `form_access` por rol, departamento o persona con *responder*, *ver respuestas* (ninguna/propias/departamento/todas), *editar*, *exportar* y *ver sensibles*. Los derechos se suman. Quien diseña el formulario (`forms.edit`) lo administra. Aprobar no es un derecho de la matriz: lo da el paso del flujo.
  - **Campo** (implementado): campos marcados como sensibles solo los ve quien tiene *ver sensibles*; la base de datos los quita de la respuesta, del detalle, de la tabla, de las búsquedas, del orden, de los filtros y de las exportaciones. Al editar, la API conserva su valor (no se pueden borrar ni sobrescribir sin verlos).
- **Anti-escalamiento** (implementado y probado): nadie modifica sus propios roles ni su acceso; solo puedes otorgar/retirar un rol si tienes todos sus permisos con igual o mayor alcance; no puedes desactivar a alguien con más privilegios; siempre queda al menos un administrador activo; el rol *Administrador de empresa* no se edita.
- **Superadministrador de plataforma**: ve y administra todas las empresas activas sin necesidad de membresía (todos los permisos con alcance empresa). Solo otro superadministrador puede crear o retirar uno; nadie se retira a sí mismo; siempre queda al menos uno. Un administrador de empresa no puede cambiar roles ni desactivar a un superadministrador (lo impide un trigger en la base de datos). Sus acciones quedan en la auditoría.

### Matriz inicial (alcance por rol)

| Permiso | Admin. empresa | Dirección | Coordinación | RH | Finanzas | Colaborador |
|---|---|---|---|---|---|---|
| Tablero | Empresa | Empresa | Empresa | Empresa | Empresa | Propio |
| Ver formularios | Empresa | Empresa | Empresa | Empresa | Empresa | Empresa |
| Crear/editar/desactivar formularios | Empresa | — | — | — | — | — |
| Ver respuestas | Empresa | Empresa | Depto. | Propio | Empresa | Propio |
| Capturar / enviar | Empresa | Empresa | Depto. | Propio | Empresa | Propio |
| Editar respuestas | Empresa | — | Depto. | Propio | — | Propio |
| Aprobar / rechazar | Empresa | Empresa | Depto. | — | Empresa | — |
| Eliminar / restaurar | Empresa | — | — | — | — | — |
| Exportar | Empresa | Empresa | Depto. | — | Empresa | — |
| Ver organización | Empresa | Empresa | Empresa | Empresa | Empresa | Empresa |
| Administrar organización | Empresa | — | — | Empresa | — | — |
| Ver usuarios | Empresa | Empresa | Depto. | Empresa | — | — |
| Administrar usuarios / roles | Empresa | — | — | — | — | — |
| Auditoría | Empresa | Empresa | — | — | — | — |
| RH operativo / administrar | Empresa | Ver | Ver (depto.) | Empresa | — | — |
| RH sensible (salario, datos personales) | Empresa | — | — | Empresa | — | — |
| Nómina ver / preparar / aprobar | Empresa | Ver y aprobar | — | Ver y preparar | Ver | — |
| Presupuestos ver / administrar / autorizar | Empresa | Ver y autorizar | Ver (depto.) | — | Todo | — |

Se ajusta desde **Roles y permisos** sin programar.

## 6. Modelo de datos

Implementado (Bloque 1): `companies`, `profiles`, `company_members`, `departments`, `positions`, `teams`, `team_members`, `permissions`, `roles`, `role_permissions`, `member_roles`, `audit_log`.

Implementado (Bloque 2): `forms` (borrador de esquema y flujo), `form_versions` (inmutables), `form_access`, `folio_counters`, `records` (con `revision`, `version`, pasos congelados al enviar), `record_approvals` (`unique(record_id, revision, step_id)`), `record_events`, `record_comments`, `record_files`, `saved_views`, `notifications` (deduplicadas por `dedupe_key`). Los pasos de aprobación viven en el JSON versionado del formulario en lugar de tablas `workflows`/`workflow_steps`, y las partidas en `data` como arreglo; así cada respuesta conserva exactamente el flujo y la estructura con que se envió.

Planeado (resumen):

| Bloque | Tablas |
|---|---|
| 2 · Formularios | `forms` (proceso, estado), `form_versions` (esquema JSON inmutable al publicar), `form_permissions`, `records` (respuesta: folio, versión, estado, dueño, departamento, `data jsonb`, `version` para concurrencia, `deleted_at`), `record_items` (grupos repetibles), `record_links` (relaciones con trabajadores, proveedores, presupuestos), `record_events` (historial), `record_comments`, `files`, `folio_counters` |
| 2 · Aprobaciones | `workflows`, `workflow_steps` (condición por departamento/monto, aprobador por rol o persona, fecha límite), `record_approvals` (una fila por paso, `unique(record_id, step_id, cycle)` evita aprobaciones duplicadas) |
| 3 · Notificaciones | `notifications`, `notification_preferences`, `push_subscriptions`, `outbox_events` (eventos confirmados → notificaciones sin duplicados) |
| 4 · RH | `employees` (puede tener `user_id` nulo), `employee_sensitive` (tabla aparte con permiso propio), `employment_events`, `leave_types`, `leave_requests`, `leave_balances`, `leave_movements`, `incidents` |
| 5 · Presupuestos | `budgets`, `budget_lines`, `budget_movements` (comprometido/ejercido como movimientos, nunca como campos editables), `expenses`, `payments` |
| 6 · Nómina | `payroll_periods`, `payroll_entries`, `payroll_concepts`, `payroll_payments` (estado registrado, sin transferencia real), `documents` |

Decisiones clave del Bloque 2 (adelantadas):
- **Versionado**: editar un formulario publicado crea una nueva `form_version`; cada respuesta guarda `form_version_id`, por lo que se muestra y exporta con su propio esquema. Las claves de campo son estables (no se reutilizan).
- **Concurrencia**: cada transición (aprobar, rechazar, devolver) es una función SQL que bloquea la fila (`FOR UPDATE`) y exige la `version` que vio el usuario; si cambió, responde "Otra persona actualizó este registro, recarga".
- **Modificar una solicitud aprobada**: crea una nueva revisión que **pierde la aprobación** y regresa al primer paso que se vea afectado; la versión aprobada queda en el historial. (Se puede afinar por proceso.)
- **Eliminación lógica**: `deleted_at` + `deleted_by` + motivo; restaurar requiere `responses.restore`; ambos quedan en auditoría.

## 7. Módulos y dependencias

```
Plataforma (empresas) ─▶ Identidad y permisos ─▶ Organización ─▶ Formularios ─▶ Aprobaciones ─┬─▶ Exportaciones
                                                                                  │            ├─▶ Notificaciones
                                                                                  │            └─▶ Tableros
                                                                                  ├─▶ RH (usa formularios para solicitudes)
                                                                                  └─▶ Presupuestos ─▶ Nómina/Pagos
```

## 8. MVP y fases

| Bloque | Entrega | Criterios de aceptación |
|---|---|---|
| **1 · Base** ✅ | Monorepo, migraciones, RLS, API, acceso, selector de empresa, usuarios, roles, departamentos, auditoría | Ver sección 10 |
| **2 · Flujo completo** ✅ | Creador de formularios con versionado, captura con borrador y archivos, tabla de respuestas (búsqueda, filtros, columnas, paginación servidor), detalle con historial y comentarios, aprobación/rechazo/devolución configurable, exportación Excel/PDF | Crear formulario → capturar → consultar → revisar → aprobar/rechazar → exportar, todo con permisos y aislamiento probados; dos personas aprobando a la vez no generan doble aprobación |
| **3 · Notificaciones** | Campana con contador, tiempo real, preferencias, push (service worker + suscripciones por dispositivo) | Notificación solo al destinatario correcto, sin duplicados, sin datos sensibles en push |
| **4 · RH** | Trabajadores, altas/bajas/cambios, incidencias, permisos, vacaciones con saldos y movimientos | Datos sensibles inaccesibles sin permiso, también en exportaciones |
| **5 · Presupuestos** | Asignado, comprometido, ejercido, disponible; alertas; relación con solicitudes, gastos y pagos | Disponible = asignado − comprometido − ejercido, calculado en la base de datos |
| **6 · Nómina y pagos** | Periodos, percepciones/deducciones (registradas o importadas), revisión y aprobación, estado de pago, recibos | Según reglas que definas (pregunta 2) |
| **7 · Tableros** | Indicadores por rol con fórmula, fuente y periodo | Mismos permisos que los registros de origen |

## 9. Indicadores (regla)

Cada indicador se documentará como: nombre · fórmula · fuente (tablas) · periodo · permiso requerido. Ejemplo: *Tiempo promedio de aprobación* = promedio(`aprobado_en` − `enviado_en`) de `records` con estado aprobado en el periodo, filtrado por los registros que el usuario puede ver. No se mezclan ingresos con ganancias ni pagos con gastos; si no hay fuente, se muestra "Sin datos suficientes". Los datos de demostración, si se usan, llevan la etiqueta "Demostración".

## 10. Pruebas y criterios del Bloque 1

- `npm run test:db`: 49 pruebas SQL de aislamiento y anti-escalamiento (superadministradores, lectura cruzada, escritura directa, doble empresa, llaves compuestas, último administrador, auditoría inmutable, listados).
- `npm test`: pruebas de la API (token ausente/inválido, empresa no válida, membresía negada por la BD, permisos, validación por campo, traducción de errores).
- `npm run typecheck` sin errores.
- Manual: ver el README, sección 6.

## 11. Infraestructura: limitaciones reales

- **Render (plan gratuito)**: la API se duerme tras ~15 min sin tráfico y despertar puede tardar cerca de un minuto. El frontend estático no se duerme.
  - **Implementado**: al abrir el programa (incluso en la pantalla de acceso) se lanza un ping a `/health` para que la API arranque mientras el usuario escribe su contraseña. Si tarda, aparece "Iniciando el servidor…"; si no responde en 2 minutos, un botón de reintento.
  - **Límite real**: si la API estaba dormida, la primera persona del día puede esperar hasta ~1 minuto. Eliminarlo por completo requiere el plan *Starter* de Render, o un monitor externo que llame a `/health` cada 10–14 min (por ejemplo UptimeRobot o cron-job.org). Una sola instancia encendida todo el mes cabe en las 750 horas gratuitas, pero es un recurso no garantizado que Render puede cambiar.
- **Supabase (plan gratuito)**: el proyecto se pausa tras una semana sin actividad (se reanuda manualmente desde el panel) y no incluye respaldos diarios descargables. En producción se recomienda plan de pago (respaldos diarios y opción de recuperación a un punto en el tiempo).
- **Latencia**: elige la misma región (o la más cercana) para Render y Supabase.
- **Correo**: el SMTP integrado de Supabase tiene límites muy bajos; para invitaciones reales configura un SMTP propio (Resend, SES, etc.) en Authentication → SMTP.

## 12. Operación

- **Entornos**: proyectos separados de Supabase y servicios separados de Render para desarrollo y producción; variables de entorno distintas; nunca datos reales en desarrollo.
- **Migraciones**: solo por archivos en `supabase/migrations` (nunca cambios manuales en producción); se prueban primero en desarrollo.
- **Respaldos**: respaldo diario del plan de Supabase + exportación semanal con `supabase db dump` guardada fuera de Supabase; prueba de restauración trimestral en un proyecto de desarrollo.
- **Secretos**: la clave secreta solo existe en Render (API) y en tu `.env` local; si se filtra, se rota en Supabase → API Keys.
- **Auditoría**: inmutable (trigger que bloquea UPDATE/DELETE); registra actor, empresa, acción, entidad y cambios relevantes sin copiar datos sensibles.

## 13. Bloque 2: cómo quedó implementado

**Seguridad de escritura.** Las tablas de formularios y respuestas no tienen ningún permiso para `authenticated`. Las lecturas son funciones `SECURITY DEFINER` que filtran por empresa, derechos del formulario, alcance y campos sensibles. Las escrituras son funciones `svc_*` que solo puede ejecutar la API (clave secreta); reciben el usuario verificado del JWT (`p_actor`) y llaman a `app.act_as`, que adopta esa identidad, de modo que **todas las comprobaciones de permisos se ejecutan otra vez como ese usuario en la base de datos**. La API valida antes los datos con el mismo motor que usa el navegador (`packages/shared/src/forms.ts`): tipos, obligatorios, condiciones, cálculos, relaciones de la misma empresa y archivos del mismo registro.

**Motor de formularios.** 16 tipos de campo, secciones, campos condicionales, campos calculados (suma, multiplicación, resta, incluida la suma de una columna de un grupo), grupos repetibles (partidas), relaciones (persona, departamento o respuesta aprobada de otro formulario) y archivos. Los cálculos se rehacen en el servidor; lo que envía el navegador no se usa.

**Flujo de aprobación.** Pasos en orden con aprobador por rol, persona o rol dentro del departamento del solicitante, condición opcional y plazo. Al enviar se congelan los pasos que aplican. Quien envía no puede aprobar su propia solicitud (salvo superadministrador). Aprobar, rechazar o devolver bloquea la fila, exige la versión vista y la llave única impide aprobar dos veces el mismo paso. Devolver → corregir → reenviar crea una revisión nueva. Editar una solicitud en revisión o aprobada (quien tenga *editar*) invalida la aprobación y reinicia la revisión; queda en el historial con los cambios campo por campo.

**Archivos.** Bucket privado `record-files`, ruta `{empresa}/{registro}/{uuid}-{nombre}` (la base de datos exige que empiece con la empresa). Subida: la API autoriza y firma → el navegador sube directo → la API confirma en Storage y registra. Descarga: URL firmada de 60 s emitida solo si el usuario puede ver el registro y el campo.

**Exportaciones.** Excel (hoja de respuestas con tipos y formatos, una hoja por grupo repetible, hoja de información con filtros y usuario) y PDF (ficha de registro y reporte de lista). Usan la misma función que la tabla, por lo que respetan permisos, alcance y sensibles. Protección contra inyección de fórmulas. Son síncronas con límite de 20 000 filas (Excel) y 2 000 (PDF) para el plan gratuito; con más volumen se pasará a trabajos en segundo plano.

**Notificaciones.** Solo internas (campana con consulta cada 60 s): por aprobar, aprobada, rechazada, devuelta, modificada, eliminada. Sin datos sensibles en el texto. Tiempo real y push: Bloque 3.

## 14. Correcciones, rol Operativo y Bloque 3: cómo quedó implementado

**Migraciones:** `001800` (correcciones y rol Operativo), `001900` (tiempo real y push), `002000` (exportaciones en segundo plano), `002100` (puestos, equipos e inicio operativo).

**Campo de estado sin anular aprobaciones.** `svc_set_record_field` cambia una sola llave de tipo `status_select`, valida que el valor sea una opción del campo, exige el derecho de editar y la versión esperada, y registra el evento `field_updated`. No toca la revisión. `svc_save_record` también ignora las llaves de estado al decidir si reinicia la revisión.

**Cambio administrativo por permiso.** Nuevo permiso `responses.change_status` (asignado a los administradores de empresa). Lo exige la API (`requirePermission`), la función SQL (`app.has_permission`) y la interfaz solo lo usa para mostrar el selector. La revisión administrativa (envío sin pasos) avisa a quienes tienen ese permiso.

**Rol Operativo.** `app.seed_operativo_role` lo crea por empresa (también al dar de alta una empresa, por trigger). Permisos: `forms.view` (empresa) y `responses.view/create/edit/submit` (propio). En formularios recibe el mismo derecho de responder que Colaborador, con vista «solo las suyas». Sin `dashboard.view`, el inicio muestra dos tarjetas con datos de `list_my_records`, `list_my_pending` y `list_forms`.

**Tiempo real.** La tabla `notifications` tiene una política de lectura (solo las propias, solo en empresas con membresía) y está en la publicación `supabase_realtime`. El navegador escucha `INSERT` filtrado por `user_id`, descarta lo que no es de la empresa activa y refresca las consultas. Sigue la consulta cada 60 s como respaldo. React no puede escribir en la tabla.

**Push.** Tablas `push_subscriptions` y `notification_preferences` sin acceso directo (RLS sin políticas). La API registra el dispositivo con `svc_save_push_subscription` (a nombre del usuario del token). Un proceso de fondo toma lotes con `svc_claim_push_batch` (marca `pushed_at` con `SKIP LOCKED`, sin envíos dobles), respeta preferencias y descarta avisos de más de un día. El mensaje lleva solo el título (folio), el texto fijo «Abre IKARIS para ver el detalle», la ruta y el id de la empresa; nunca montos ni motivos. Suscripciones vencidas (404/410) se eliminan. Al cerrar sesión se borra la suscripción del dispositivo. El service worker (`public/sw.js`) no guarda caché.

**Recordatorios.** `svc_send_due_reminders` crea el aviso `approval_overdue` con llave de deduplicación por registro, revisión, paso y día (hora de Ciudad de México). Se llama cada 15 min desde la API y opcionalmente desde pg_cron.

**Exportaciones en segundo plano.** Excel de más de 5 000 filas responde `202` y crea un trabajo (`svc_create_export_job`, revisa el derecho de exportar y máximo 3 activos por persona). El proceso de fondo lee con `svc_get_form_as` / `svc_list_records_as`, que adoptan la identidad de quien pidió la exportación (mismos permisos y campos sensibles ocultos que en pantalla), genera el archivo, lo sube a `exports/{empresa}/{trabajo}.xlsx` y avisa. La descarga pasa por `svc_export_file` (solo el dueño, misma empresa, sin caducar) y un enlace firmado de 60 s. Los archivos caducan a los 7 días y se borran.

**Procesos de fondo.** Viven en el mismo servicio de la API (`apps/api/src/workers`), con bucles que nunca se ejecutan en paralelo consigo mismos y se adelantan tras cada escritura. En el plan gratuito de Render se detienen cuando el servicio se duerme y continúan al despertar; los trabajos pendientes no se pierden porque están en la base de datos.

**Puestos y equipos.** `list_positions`, `admin_save_position`, `list_teams`, `admin_save_team` (leer con `org.view` o `users.view`, escribir con `org.manage`). Las llaves compuestas impiden líderes o integrantes de otra empresa.

