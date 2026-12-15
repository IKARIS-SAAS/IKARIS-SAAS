import { Router } from 'express';
import { z } from 'zod';
import type { DashboardStats, MyRecords, NotificationItem, NotificationPreferences, PendingItem } from '@ikaris/shared';
import { RELATION_TARGETS, notificationPreferencesSchema, pushSubscriptionSchema } from '@ikaris/shared';
import { env } from '../../config/env.ts';
import { logger } from '../../lib/logger.ts';
import { AppError } from '../../lib/errors.ts';
import { rpc } from '../../lib/rpc.ts';
import { svc } from '../../lib/svc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { requirePermission } from '../../middleware/company.ts';
import { pushConfigured } from '../../workers/push.ts';
import { parseBody } from '../../middleware/validate.ts';

/** Pendientes, notificaciones internas, tablero y opciones de relación. */
export const inboxRouter = Router();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

inboxRouter.get('/pending', async (req, res) => {
  res.json(await rpc<PendingItem[]>(req.auth!.db, 'list_my_pending', { p_company_id: req.company!.company.id }));
});

inboxRouter.get('/notifications', async (req, res) => {
  const q = parseBody(z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }), req.query);
  res.json(
    await rpc<{ unread: number; items: NotificationItem[] }>(req.auth!.db, 'list_my_notifications', {
      p_company_id: req.company!.company.id,
      p_unread_only: q.unread === 'true',
      p_limit: q.limit ?? 30,
    }),
  );
});

inboxRouter.post('/notifications/read', async (req, res) => {
  const { ids } = parseBody(z.object({ ids: z.array(z.uuid()).max(200).optional() }), req.body ?? {});
  await rpc(req.auth!.db, 'mark_notifications_read', { p_company_id: req.company!.company.id, p_ids: ids ?? null });
  res.status(204).end();
});

/** Tablero completo: solo con el permiso dashboard.view (los operativos ven el inicio simple). */
inboxRouter.get('/dashboard', requirePermission('dashboard.view'), async (req, res) => {
  const today = new Date();
  const monthAgo = new Date(today.getTime() - 29 * 86_400_000);
  const q = parseBody(z.object({ from: isoDate.optional(), to: isoDate.optional() }), req.query);
  res.json(
    await rpc<DashboardStats>(req.auth!.db, 'dashboard_stats', {
      p_company_id: req.company!.company.id,
      p_from: q.from ?? monthAgo.toISOString().slice(0, 10),
      p_to: q.to ?? today.toISOString().slice(0, 10),
    }),
  );
});

/** Inicio operativo: mis solicitudes abiertas (borradores, devueltas y en revisión). */
inboxRouter.get('/my-records', async (req, res) => {
  res.json(await rpc<MyRecords>(req.auth!.db, 'list_my_records', { p_company_id: req.company!.company.id }));
});

/** Preferencias de notificación de la persona (aplican a todas sus empresas). */
inboxRouter.get('/notifications/preferences', async (req, res) => {
  const prefs = await rpc<NotificationPreferences>(req.auth!.db, 'get_my_notification_preferences');
  res.json({ ...prefs, pushAvailable: pushConfigured, publicKey: pushConfigured ? env.VAPID_PUBLIC_KEY : null });
});

inboxRouter.put('/notifications/preferences', async (req, res) => {
  const input = parseBody(notificationPreferencesSchema, req.body);
  await rpc(req.auth!.db, 'save_my_notification_preferences', { p_push_enabled: input.pushEnabled, p_muted_types: input.mutedTypes });
  res.status(204).end();
});

/** Registro del dispositivo para Web Push (la suscripción queda a nombre del usuario verificado). */
inboxRouter.post('/push/subscriptions', async (req, res) => {
  if (!pushConfigured) throw new AppError('invalid', 'Las notificaciones push no están configuradas en el servidor');
  const input = parseBody(pushSubscriptionSchema, req.body);
  await svc(req, 'svc_save_push_subscription', {
    p_endpoint: input.endpoint,
    p_p256dh: input.keys.p256dh,
    p_auth: input.keys.auth,
    p_user_agent: (req.get('user-agent') ?? '').slice(0, 300),
  });
  res.status(204).end();
});

inboxRouter.delete('/push/subscriptions', async (req, res) => {
  const { endpoint } = parseBody(z.object({ endpoint: z.url().max(1000) }), req.body ?? {});
  await svc(req, 'svc_delete_push_subscription', { p_endpoint: endpoint });
  res.status(204).end();
});

inboxRouter.get('/relations', async (req, res) => {
  const q = parseBody(
    z.object({
      target: z.enum(RELATION_TARGETS), formId: z.uuid().optional(), search: z.string().max(100).optional(),
      includeSubmitted: z.enum(['true', 'false']).optional(),
    }),
    req.query,
  );
  res.json(
    await rpc<{ id: string; label: string }[]>(req.auth!.db, 'relation_options', {
      p_company_id: req.company!.company.id,
      p_target: q.target,
      p_form_id: q.formId ?? null,
      p_search: q.search ?? null,
      p_include_submitted: q.includeSubmitted === 'true',
    }),
  );
});

/**
 * Catálogo para configurar accesos y aprobadores de formularios
 * (roles, departamentos y personas de la empresa activa).
 * Solo para quien puede crear o editar formularios.
 */
inboxRouter.get('/principals', async (req, res) => {
  const perms = req.company!.permissions;
  if (!perms['forms.edit'] && !perms['forms.create']) throw new AppError('forbidden', 'No tienes permiso para configurar formularios');
  const companyId = req.company!.company.id;
  const [roles, departments, members] = await Promise.all([
    adminClient.from('roles').select('id, name').eq('company_id', companyId).order('name'),
    adminClient.from('departments').select('id, name').eq('company_id', companyId).eq('is_active', true).order('name'),
    adminClient
      .from('company_members')
      .select('id, profiles!company_members_user_id_fkey(full_name, email)')
      .eq('company_id', companyId)
      .eq('status', 'active'),
  ]);
  const failure = roles.error || departments.error || members.error;
  if (failure) {
    logger.error({ code: failure.code, message: failure.message, requestId: req.requestId }, 'No se pudo leer el catálogo de la empresa');
    throw new AppError('internal', 'No se pudo cargar el catálogo. Revisa los permisos de lectura de la API');
  }
  res.json({
    roles: roles.data,
    departments: departments.data,
    members: ((members.data ?? []) as unknown as { id: string; profiles: { full_name: string; email: string } | null }[])
      .map((m) => ({ id: m.id, name: m.profiles?.full_name || m.profiles?.email || 'Persona' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es')),
  });
});