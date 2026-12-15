import { useEffect, useState, type ReactNode } from 'react';
import { Inbox, Loader2, Lock, RefreshCw, ServerCrash, WifiOff } from 'lucide-react';
import { ApiError } from '../../lib/api.ts';
import { useServerStatus } from '../../hooks/useServerStatus.ts';
import { Button } from '../ui/Button.tsx';

/**
 * Carga. Si tarda más de 6 s explica la causa más probable: en el plan
 * gratuito de Render la API se "duerme" y tarda hasta ~1 min en despertar.
 */
export function LoadingState({ label = 'Cargando…' }: { label?: string }) {
  const [slow, setSlow] = useState(false);
  const server = useServerStatus();
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center text-ink-muted">
      <Loader2 aria-hidden className="size-6 animate-spin text-brand-600" />
      <p className="text-sm">{label}</p>
      {(slow || server === 'slow') && server !== 'ready' && <p className="max-w-sm text-xs">El servidor está iniciando. La primera carga puede tardar hasta un minuto.</p>}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
        {icon ?? <Inbox aria-hidden className="size-6" />}
      </div>
      <div>
        <p className="font-semibold text-ink">{title}</p>
        {description && <p className="mt-1 max-w-md text-sm text-ink-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const isNetwork = error instanceof ApiError && error.code === 'network';
  const isForbidden = error instanceof ApiError && error.code === 'forbidden';
  if (isForbidden) return <ForbiddenState message={(error as ApiError).message} />;
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-danger-50 text-danger-700">
        {isNetwork ? <WifiOff aria-hidden className="size-6" /> : <ServerCrash aria-hidden className="size-6" />}
      </div>
      <div>
        <p className="font-semibold text-ink">{isNetwork ? 'Sin conexión' : 'No pudimos cargar la información'}</p>
        <p className="mt-1 max-w-md text-sm text-ink-muted">
          {error instanceof ApiError ? error.message : 'Ocurrió un error inesperado.'}
        </p>
      </div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} icon={<RefreshCw aria-hidden className="size-4" />}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

export function ForbiddenState({ message }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-warning-50 text-warning-700">
        <Lock aria-hidden className="size-6" />
      </div>
      <div>
        <p className="font-semibold text-ink">No tienes acceso a esta sección</p>
        <p className="mt-1 max-w-md text-sm text-ink-muted">
          {message ?? 'Si necesitas acceso, solicítalo al administrador de tu empresa.'}
        </p>
      </div>
    </div>
  );
}
