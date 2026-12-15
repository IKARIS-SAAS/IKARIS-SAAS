import { logger } from '../lib/logger.ts';

/**
 * Bucle sencillo para tareas de fondo dentro del mismo proceso de la API.
 * - Corre cada `intervalMs` mientras el servicio esté despierto (en el plan
 *   gratuito de Render el servicio se duerme sin tráfico; al despertar sigue).
 * - `kick()` lo adelanta (por ejemplo, justo después de crear una notificación).
 * - Nunca corre dos veces en paralelo.
 */
export interface Loop {
  start(): void;
  stop(): void;
  kick(): void;
  readonly running: boolean;
}

export function createLoop(name: string, intervalMs: number, tick: () => Promise<boolean | void>): Loop {
  let timer: NodeJS.Timeout | null = null;
  let busy = false;
  let started = false;
  let again = false;

  async function run() {
    if (!started) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      // Si la tarea indica que quedó trabajo pendiente, repite de inmediato.
      for (let i = 0; i < 20; i++) {
        const more = await tick();
        if (!more) break;
      }
    } catch (err) {
      logger.error({ err, worker: name }, 'Falló una tarea en segundo plano');
    } finally {
      busy = false;
      if (again) {
        again = false;
        setImmediate(run);
      }
    }
  }

  return {
    start() {
      if (started) return;
      started = true;
      timer = setInterval(run, intervalMs);
      timer.unref();
      setTimeout(run, 2_000).unref();
    },
    stop() {
      started = false;
      if (timer) clearInterval(timer);
      timer = null;
    },
    kick() {
      if (started) setImmediate(run);
    },
    get running() {
      return started;
    },
  };
}
