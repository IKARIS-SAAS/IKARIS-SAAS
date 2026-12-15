import { env } from '../config/env.ts';
import { logger } from '../lib/logger.ts';
import { exportsLoop } from './exports.ts';
import { pushConfigured, pushLoop } from './push.ts';
import { remindersLoop } from './reminders.ts';

/** Arranca los procesos de fondo (no se usan en pruebas). */
export function startWorkers(): void {
  if (!env.WORKERS_ENABLED) {
    logger.info('Procesos en segundo plano desactivados (WORKERS_ENABLED=false)');
    return;
  }
  exportsLoop.start();
  remindersLoop.start();
  if (pushConfigured) pushLoop.start();
  else logger.warn('Web Push sin configurar: faltan VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY o VAPID_SUBJECT');
}

export function stopWorkers(): void {
  exportsLoop.stop();
  remindersLoop.stop();
  pushLoop.stop();
}
