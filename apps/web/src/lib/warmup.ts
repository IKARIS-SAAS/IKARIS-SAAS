import { env } from './env.ts';

/**
 * Despertar la API en cuanto se abre el programa.
 * En el plan gratuito de Render la API se duerme tras ~15 min sin uso y
 * tarda hasta ~1 min en arrancar. Este ping a /health (sin datos ni
 * sesión) se lanza al cargar la página, incluso en la pantalla de acceso,
 * para que el arranque ocurra mientras el usuario escribe su contraseña.
 */
export type ServerStatus = 'checking' | 'slow' | 'ready' | 'unreachable';

let status: ServerStatus = 'checking';
const listeners = new Set<() => void>();
const MAX_WAIT_MS = 120_000;

function set(next: ServerStatus) {
  if (status === next) return;
  status = next;
  listeners.forEach((l) => l());
}

export function getServerStatus(): ServerStatus {
  return status;
}

export function subscribeServerStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let started = false;
export function startWarmup(): void {
  if (started) return;
  started = true;
  const startedAt = Date.now();
  const slowTimer = window.setTimeout(() => status === 'checking' && set('slow'), 4000);

  const attempt = async (): Promise<void> => {
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 70_000);
      const res = await fetch(`${env.apiUrl}/health`, { signal: controller.signal, cache: 'no-store' });
      window.clearTimeout(timeout);
      if (res.ok) {
        window.clearTimeout(slowTimer);
        set('ready');
        return;
      }
    } catch {
      // Red caída o servidor aún arrancando: reintentar.
    }
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      set('unreachable');
      return;
    }
    window.setTimeout(() => void attempt(), 4000);
  };
  void attempt();
}

/** Reintento manual desde la interfaz. */
export function retryWarmup(): void {
  started = false;
  set('checking');
  startWarmup();
}
