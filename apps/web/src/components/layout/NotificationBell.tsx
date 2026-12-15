import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Bell, CheckCheck } from 'lucide-react';
import type { NotificationItem } from '@ikaris/shared';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDateTime } from '../../lib/format.ts';
import { Button } from '../ui/Button.tsx';

/**
 * Notificaciones internas. Llegan en tiempo real (Supabase Realtime, ver
 * useRealtimeNotifications) y además se consultan cada 60 s como respaldo.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = useCompanyKey('notifications');
  const q = useQuery({ queryKey: key, queryFn: () => api<{ unread: number; items: NotificationItem[] }>('/notifications'), refetchInterval: 60_000 });
  const markRead = useMutation({
    mutationFn: (ids?: string[]) => api('/notifications/read', { method: 'POST', body: { ids } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const unread = q.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="icon" aria-label={unread ? `Notificaciones, ${unread} sin leer` : 'Notificaciones'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Bell aria-hidden className="size-5" />
        {unread > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 flex min-w-4 items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
      </Button>
      {open && (
        <div className="fixed inset-x-2 top-16 z-40 max-h-[70dvh] overflow-hidden rounded-2xl border border-line bg-surface shadow-pop sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-96">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="font-semibold">Notificaciones</h2>
            {unread > 0 && <Button variant="ghost" size="sm" onClick={() => markRead.mutate(undefined)} icon={<CheckCheck aria-hidden className="size-4" />}>Marcar todas</Button>}
          </div>
          <ul className="max-h-[58dvh] divide-y divide-line overflow-y-auto">
            {(q.data?.items ?? []).length === 0 && <li className="px-4 py-8 text-center text-sm text-ink-muted">No tienes notificaciones.</li>}
            {q.data?.items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-surface-muted/60', !n.readAt && 'bg-brand-50/50')}
                  onClick={() => {
                    if (!n.readAt) markRead.mutate([n.id]);
                    setOpen(false);
                    if (n.type.startsWith('export_')) navigate('/exportaciones');
                    else if (n.recordId) navigate(`/respuestas/${n.recordId}`);
                  }}
                >
                  <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{n.title}{!n.readAt && <span className="sr-only"> (sin leer)</span>}</span>
                    {n.body && <span className="block truncate text-xs text-ink-muted">{n.body}</span>}
                    <span className="block text-xs text-ink-muted">{formatDateTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-4 py-2.5 text-right">
            <Button variant="ghost" size="sm" onClick={() => { setOpen(false); navigate('/notificaciones'); }}>Preferencias</Button>
          </div>
        </div>
      )}
    </div>
  );
}
