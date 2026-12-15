import { Loader2, ServerCrash } from 'lucide-react';
import { useServerStatus } from '../../hooks/useServerStatus.ts';
import { retryWarmup } from '../../lib/warmup.ts';

/** Aviso discreto mientras la API despierta. Desaparece al estar lista. */
export function ServerStatusNotice() {
  const status = useServerStatus();
  if (status === 'ready' || status === 'checking') return null;
  if (status === 'unreachable') {
    return (
      <div role="alert" className="flex items-center gap-2 rounded-xl bg-danger-50 px-3 py-2 text-sm text-danger-700">
        <ServerCrash aria-hidden className="size-4 shrink-0" />
        <span className="flex-1">No pudimos conectar con el servidor.</span>
        <button type="button" onClick={retryWarmup} className="font-semibold underline-offset-2 hover:underline">Reintentar</button>
      </div>
    );
  }
  return (
    <div role="status" className="flex items-center gap-2 rounded-xl bg-info-50 px-3 py-2 text-sm text-info-700">
      <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" />
      Iniciando el servidor… puede tardar hasta un minuto la primera vez.
    </div>
  );
}
