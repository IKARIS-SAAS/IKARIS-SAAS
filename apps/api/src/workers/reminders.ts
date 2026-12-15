import { logger } from '../lib/logger.ts';
import { svcRead } from '../lib/svc.ts';
import { createLoop } from './loop.ts';
import { kickPush } from './push.ts';

/**
 * Recordatorios de pasos de aprobación vencidos (una vez al día por paso).
 * Corre cada 15 minutos mientras la API esté despierta. Para que corran
 * aunque la API esté dormida, se puede programar también con pg_cron
 * (ver README): select public.svc_send_due_reminders();
 */
export const remindersLoop = createLoop('reminders', 15 * 60_000, async () => {
  const sent = await svcRead<number>('svc_send_due_reminders', {});
  if (sent > 0) {
    logger.info({ sent, worker: 'reminders' }, 'Recordatorios de plazos enviados');
    kickPush();
  }
  return false;
});
