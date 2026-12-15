# IKARIS-SAAS

Plataforma ERP multiempresa (evolución de Logione). Monorepo con:

| Carpeta | Qué es |
|---|---|
| `apps/web` | Frontend React + Vite + TypeScript + Tailwind CSS |
| `apps/api` | API Node.js + Express 5 + TypeScript |
| `packages/shared` | Tipos, catálogo de permisos y validaciones (Zod) compartidos |
| `supabase/migrations` | Esquema de base de datos, RLS y funciones (SQL versionado) |
| `supabase/tests` | Pruebas SQL: aislamiento multiempresa, formularios, correcciones y Bloque 3 |
| `docs/` | Arquitectura, plan por fases y estado de implementación |

Lee primero [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) y [`docs/ESTADO.md`](docs/ESTADO.md).

---

## 1. Requisitos

- Node.js 22.12 o superior (`node -v`)
- Una cuenta de Supabase y una de Render
- Opcional, recomendado: [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) para aplicar migraciones

## 2. Crear los proyectos de Supabase

Crea **dos** proyectos: `ikaris-dev` (desarrollo) e `ikaris-prod` (producción). Nunca pruebes contra producción.

En cada proyecto:

1. **Project Settings → JWT Keys**: migra a llaves de firma asimétricas (ECC/RSA) si tu proyecto aún usa el secreto compartido. Así la API valida los tokens localmente y más rápido. Si no lo haces, también funciona, pero cada solicitud consulta a Supabase Auth.
2. **Project Settings → API Keys**: copia la clave **publicable** (`sb_publishable_…`) y la **secreta** (`sb_secret_…`). La secreta solo va en la API.
3. **Authentication → URL Configuration**:
   - Site URL: `http://localhost:5173` (dev) o la URL de Render (prod)
   - Redirect URLs: agrega `http://localhost:5173/restablecer-contrasena` y la de producción `https://TU-WEB.onrender.com/restablecer-contrasena`
4. **Authentication → Sign In / Providers → Email**: desactiva *Allow new users to sign up*. En IKARIS-SAAS solo se entra por invitación.

## 3. Aplicar las migraciones

Opción A (recomendada, Supabase CLI):

```bash
npx supabase login
npx supabase link --project-ref TU_PROJECT_REF
npx supabase db push
```

Opción B (sin CLI): abre **SQL Editor** y ejecuta, en orden, cada archivo de `supabase/migrations/` (del `000100` al `002100`).

La migración `001000` crea el bucket privado **record-files** (límite 25 MB por archivo) para los adjuntos de respuestas. Si tu proyecto no lo creó (por ejemplo, porque aplicaste el SQL sin el esquema `storage`), créalo en **Storage → New bucket** con ese nombre exacto, **privado**. No necesita políticas: solo la API (clave secreta) emite URLs firmadas tras validar permisos.

La migración `002000` crea el bucket privado **exports** (límite 100 MB) para las exportaciones grandes en segundo plano. Igual que el anterior: si no existe, créalo a mano con ese nombre, **privado** y sin políticas.

La migración `001900` agrega la tabla `notifications` a la publicación **supabase_realtime** (tiempo real de la campana). Compruébalo en **Database → Publications → supabase_realtime**: debe aparecer `notifications`. Si no, actívala ahí.

**Recordatorios de plazos vencidos (opcional, recomendado).** La API los envía cada 15 minutos mientras está despierta. Para que corran aunque la API esté dormida (plan gratuito), activa **Database → Extensions → pg_cron** y ejecuta una vez en SQL Editor:

```sql
select cron.schedule('ikaris-recordatorios', '*/15 * * * *', $$select public.svc_send_due_reminders()$$);
```

La función no duplica avisos: envía como máximo un recordatorio por paso vencido y por día (hora de Ciudad de México).

> No ejecutes `supabase/tests/00_stub_supabase.sql` en Supabase: es solo para pruebas locales.

## 4. Variables de entorno

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Llena los valores de Supabase en ambos archivos (la clave secreta **solo** en `apps/api/.env`).

**Notificaciones push (opcional).** Genera un par de claves VAPID una sola vez:

```bash
npx web-push generate-vapid-keys
```

Agrega en `apps/api/.env` (y en Render, servicio de la API):

```
VAPID_PUBLIC_KEY=la clave pública generada
VAPID_PRIVATE_KEY=la clave privada generada
VAPID_SUBJECT=mailto:tu@correo.com
```

La clave privada nunca va al frontend: el navegador recibe la pública desde la API. Sin estas variables todo funciona igual, solo que el push queda desactivado (la campana y el tiempo real siguen activos). `WORKERS_ENABLED=false` apaga los procesos de fondo (push, recordatorios y exportaciones) si alguna vez necesitas correr dos instancias de la API.

## 5. Instalar y arrancar

```bash
npm install
npm run bootstrap -- --email tu@correo.com --nombre "Tu Nombre" \
  --empresa1 "Nombre Empresa 1" --slug1 empresa-1 --prefijo1 EMPA \
  --empresa2 "Nombre Empresa 2" --slug2 empresa-2 --prefijo2 EMPB
```

El comando crea tu usuario superadministrador y las dos empresas con sus roles iniciales (como superadministrador ves ambas sin asignación) e imprime un enlace para definir tu contraseña. Abre ese enlace **después** de arrancar el frontend. Al segundo superadministrador lo agregas desde **Plataforma → Superadministradores → Agregar**.

```bash
# Terminal 1
npm run dev:api      # http://localhost:4000/health
# Terminal 2
npm run dev:web      # http://localhost:5173
```

## 6. Comprobaciones

```bash
npm run typecheck    # tipos de todo el monorepo
npm test             # 28 pruebas de la API
npm run test:db      # 144 pruebas SQL: aislamiento, permisos, formularios, aprobaciones, correcciones y Bloque 3 (requiere Postgres local)
```

`test:db` usa un Postgres local desechable (no Supabase). Ejemplo con Docker:

```bash
docker run -d --name ikaris-pg -e POSTGRES_HOST_AUTH_METHOD=trust -p 54329:5432 postgres:16
PGHOST=localhost PGPORT=54329 PGUSER=postgres npm run test:db
```

Prueba manual de las correcciones y del Bloque 3:

1. **Usuarios → Invitar usuario** con el rol **Operativo**. Al entrar ve **Inicio** con dos tarjetas (Pendientes y Formularios), sin el tablero completo; en **Formularios** solo responde y ve sus propias respuestas.
2. En **Roles y permisos**, abre un rol distinto de Administrador y activa *Cambiar estado de respuestas (administrativo)* con alcance Empresa: ese rol ya puede usar el selector de estado de una respuesta.
3. En un formulario con un campo **Estado** (status_select), aprueba una solicitud y luego cambia ese campo desde la tabla: la solicitud sigue **Aprobada**. Edita cualquier otro campo: se reinicia la revisión, como antes.
4. Con dos pestañas abiertas (aprobador y solicitante), envía una solicitud: la campana del aprobador se actualiza al instante, sin recargar.
5. **Notificaciones → Activar en este dispositivo** (requiere VAPID). Cierra la pestaña y envía otra solicitud desde otro usuario: llega un push con solo el folio y «Abre IKARIS para ver el detalle». Al tocarlo abre el registro en la empresa correcta.
6. Exporta a Excel más de 5 000 respuestas: aparece el aviso de segundo plano; al terminar llega la notificación y el archivo se descarga desde **Exportaciones** (enlace temporal de 60 s, el archivo se borra a los 7 días).
7. **Puestos** y **Equipos**: crea un puesto, asígnalo en **Usuarios → Puesto**, crea un equipo con líder e integrantes.

Prueba manual del flujo del Bloque 2 (formularios y aprobaciones):

1. **Formularios → Nuevo formulario**: nombre «Solicitud de gastos», clave `GASTOS`.
2. En **Campos** agrega: Concepto (texto, obligatorio), Tipo (selección), Partidas (grupo repetible con Descripción e Importe), Total (calculado: suma de Partidas › Importe) y Comprobantes (archivos).
3. En **Aprobaciones** agrega un paso «Gerencia» con aprobador *Rol: Coordinación* y otro «Dirección» con la condición *Total es mayor que 50000*.
4. En **Accesos** da *Responder* + *Solo las suyas* al rol Colaborador y *Todas* + *Exportar* a Finanzas. Guarda accesos.
5. **Vista previa → Probar validación**, después **Publicar**.
6. Con el usuario colaborador: **Responder**, adjunta un PDF (se guarda borrador automáticamente), **Enviar**.
7. Con un usuario con rol Coordinación: la campana muestra la notificación y **Pendientes** la solicitud. Abre el detalle → **Devolver** con motivo.
8. El colaborador corrige y **Reenvía** (revisión 2). Coordinación **Aprueba**.
9. En **Respuestas**: filtra por estado, busca, elige columnas, guarda una vista, **Exportar → Excel** y **PDF** del registro.
10. Intenta abrir la URL de un registro de la otra empresa: responde «no existe o no tienes acceso».

Prueba manual del flujo del Bloque 1:

1. Entra con tu usuario → ves el selector con las dos empresas y la sección **Plataforma**.
2. Ve a **Departamentos** y crea uno.
3. Ve a **Usuarios → Invitar usuario**, invita un correo tuyo secundario con rol *Colaborador*.
4. Abre el correo de invitación, crea la contraseña y entra: solo verá el Tablero de esa empresa.
5. Con tu usuario, desactívalo: al recargar, el invitado ya no podrá entrar a esa empresa.
6. Revisa **Auditoría**: aparecen todas las acciones anteriores.

## 7. Desplegar en Render

1. Sube el repositorio a GitHub.
2. Render → **New → Blueprint** → elige el repositorio (usa `render.yaml`).
3. Captura las variables que pide (las de producción).
4. Cuando tengas las URLs, actualiza `CORS_ORIGINS` y `APP_URL` en la API, `VITE_API_URL` en el frontend, y las Redirect URLs en Supabase.
5. Recomendado: agrega `CREDENTIALS_KEY` a la API (`openssl rand -base64 32`). Cifra la copia de contraseñas que Dirección ve en Usuarios; no la cambies después.
6. Opcional: agrega `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT` a la API para activar push.
7. Ejecuta `npm run bootstrap` **una vez** apuntando a producción (con el `.env` de producción en tu equipo).
