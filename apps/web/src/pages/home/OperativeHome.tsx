import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ArrowRight, ClipboardList, Hourglass } from 'lucide-react';
import type { FormListItem, MyRecords, PendingItem } from '@ikaris/shared';
import { can } from '@ikaris/shared';
import { ErrorState } from '../../components/states/States.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';
import { Card, CardHeader } from '../../components/ui/Card.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useCompany, useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

/**
 * Inicio simple para personal operativo (sin permiso dashboard.view):
 * dos tarjetas grandes, Pendientes y Formularios, y la lista corta de lo
 * que requiere su atención. Todo con datos reales y sus propios permisos.
 */
export function OperativeHome() {
  const { me, activeCompany, context } = useCompany();
  const canApprove = can(context?.permissions, 'responses.approve');
  const mine = useQuery({ queryKey: useCompanyKey('my-records'), queryFn: () => api<MyRecords>('/my-records'), refetchInterval: 60_000 });
  const pending = useQuery({
    queryKey: useCompanyKey('pending'),
    queryFn: () => api<PendingItem[]>('/pending'),
    enabled: canApprove,
    refetchInterval: 60_000,
  });
  const forms = useQuery({ queryKey: useCompanyKey('forms'), queryFn: () => api<FormListItem[]>('/forms') });

  const respondable = (forms.data ?? []).filter((f) => f.status === 'published' && f.rights.respond);
  const returned = mine.data?.counts.returned ?? 0;
  const drafts = mine.data?.counts.draft ?? 0;
  const inReview = mine.data?.counts.in_review ?? 0;
  const toApprove = canApprove ? (pending.data?.length ?? 0) : 0;
  const attention = returned + drafts + toApprove;
  const firstName = me?.user.fullName.split(' ')[0] ?? '';
  const loadingPending = mine.isLoading || (canApprove && pending.isLoading);

  const pendingNote = [
    toApprove ? `${toApprove} por aprobar` : null,
    returned ? `${returned} devuelta${returned === 1 ? '' : 's'} para corregir` : null,
    drafts ? `${drafts} borrador${drafts === 1 ? '' : 'es'}` : null,
    inReview ? `${inReview} en revisión` : null,
  ].filter(Boolean);

  return (
    <>
      <PageHeader eyebrow="Inicio" title={`Hola${firstName ? `, ${firstName}` : ''}`} description={`Estás trabajando en ${activeCompany?.name ?? ''}.`} />

      <div className="grid gap-4 sm:grid-cols-2">
        <BigCard
          to="/pendientes"
          icon={<Hourglass aria-hidden className="size-7" />}
          title="Pendientes"
          value={loadingPending ? undefined : attention}
          note={loadingPending ? '' : pendingNote.length ? pendingNote.join(' · ') : 'No tienes nada pendiente'}
        />
        <BigCard
          to="/formularios"
          icon={<ClipboardList aria-hidden className="size-7" />}
          title="Formularios"
          value={forms.isLoading ? undefined : respondable.length}
          note={forms.isLoading ? '' : respondable.length === 1 ? 'formulario disponible para responder' : 'formularios disponibles para responder'}
        />
      </div>

      <Card className="mt-6">
        <CardHeader title="Mis solicitudes abiertas" description="Las devueltas aparecen primero: requieren tu corrección." />
        <div className="pt-3 pb-2">
          {mine.isLoading ? (
            <div className="space-y-3 px-5 pb-3 sm:px-6">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : mine.error ? (
            <ErrorState error={mine.error} onRetry={() => mine.refetch()} />
          ) : !mine.data?.items.length ? (
            <p className="px-5 pb-4 text-sm text-ink-muted sm:px-6">No tienes solicitudes abiertas.</p>
          ) : (
            <ul className="divide-y divide-line">
              {mine.data.items.slice(0, 8).map((r) => (
                <li key={r.id}>
                  <Link
                    to={r.status === 'in_review' ? `/respuestas/${r.id}` : `/respuestas/${r.id}/editar`}
                    className="flex flex-col gap-1 px-5 py-3 hover:bg-surface-muted/60 sm:flex-row sm:items-center sm:gap-4 sm:px-6"
                  >
                    <span className="w-32 shrink-0 font-semibold text-brand-700">{r.folio}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{r.formName}</span>
                      {r.stepName && <span className="block text-sm text-ink-muted">Paso: {r.stepName}</span>}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-ink-muted">
                      <StatusBadge status={r.status} />
                      {formatDateTime(r.updatedAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </>
  );
}

function BigCard({ to, icon, title, value, note }: { to: string; icon: React.ReactNode; title: string; value?: number; note: string }) {
  return (
    <Link to={to} className="group block rounded-2xl">
      <Card className="relative h-full overflow-hidden p-6 transition-shadow group-hover:shadow-pop sm:p-8">
        <div aria-hidden className="bg-iris absolute inset-x-0 top-0 h-1.5" />
        <div className="flex items-start justify-between gap-4">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">{icon}</div>
          <ArrowRight aria-hidden className="size-5 text-ink-muted transition-transform group-hover:translate-x-1 group-hover:text-brand-600" />
        </div>
        <h2 className="mt-6 text-xl font-semibold tracking-tight text-ink">{title}</h2>
        {value === undefined ? (
          <Skeleton className="mt-2 h-10 w-20" />
        ) : (
          <p className="mt-1 text-4xl font-bold tracking-tight text-ink tabular-nums">{value}</p>
        )}
        <p className="mt-2 min-h-5 text-sm text-ink-muted">{note}</p>
      </Card>
    </Link>
  );
}
