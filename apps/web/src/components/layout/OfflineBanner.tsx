import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';

export function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div role="status" className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-warning-50 px-4 py-2 text-sm font-medium text-warning-700">
      <WifiOff aria-hidden className="size-4" />
      Sin conexión. No se guardarán cambios hasta que vuelvas a conectarte.
    </div>
  );
}
