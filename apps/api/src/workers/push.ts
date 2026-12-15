import webpush from 'web-push';
import { env } from '../config/env.ts';
import { logger } from '../lib/logger.ts';
import { svcRead } from '../lib/svc.ts';
import { adminClient } from '../lib/supabase.ts';
import { createLoop } from './loop.ts';

interface PushItem {
  id: string;
  userId: string;
  companyId: string;
  type: string;
  title: string;
  recordId: string | null;
  subscriptions: { endpoint: string; p256dh: string; auth: string }[] | null;
}

export const pushConfigured = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
if (pushConfigured) webpush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);

const BATCH = 50;

/**
 * Contenido del push: solo el título genérico de la notificación (ya no
 * lleva montos ni datos del registro) y un texto fijo. El detalle se ve
 * dentro de IKARIS, con sesión iniciada y permisos aplicados.
 */
export function pushPayload(item: Pick<PushItem, 'id' | 'companyId' | 'type' | 'title' | 'recordId'>): string {
  const path = item.type.startsWith('export_') ? '/exportaciones' : item.recordId ? `/respuestas/${item.recordId}` : '/pendientes';
  return JSON.stringify({
    id: item.id,
    title: item.title.slice(0, 120),
    body: 'Abre IKARIS para ver el detalle',
    // La empresa viaja como identificador (no es dato sensible) para abrir la correcta.
    url: `${path}?empresa=${item.companyId}`,
    type: item.type,
  });
}

async function tick(): Promise<boolean> {
  const items = await svcRead<PushItem[]>('svc_claim_push_batch', { p_limit: BATCH });
  for (const item of items) {
    for (const sub of item.subscriptions ?? []) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, pushPayload(item), {
          TTL: 60 * 60 * 12,
          urgency: item.type === 'approval_pending' || item.type === 'approval_overdue' ? 'high' : 'normal',
        });
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // El navegador revocó la suscripción: se elimina.
          await adminClient.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        } else {
          logger.warn({ status, worker: 'push' }, 'No se pudo entregar un push');
        }
      }
    }
  }
  return items.length === BATCH;
}

export const pushLoop = createLoop('push', 30_000, tick);

/** Adelanta el envío después de una acción que crea notificaciones. */
export function kickPush(): void {
  if (pushConfigured) pushLoop.kick();
}
