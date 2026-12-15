import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { AlarmClock, CheckCircle2, Inbox } from 'lucide-react';
import type { MyRecords, PendingItem } from '@ikaris/shared';
import { can } from '@ikaris/shared';
import { EmptyState, ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Badge, StatusBadge } from '../../components/ui/Badge.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Tabs } from '../../components/ui/Tabs.tsx';
import { useCompany, useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

type Tab = 'approve' | 'mine';

/**
 * Pendientes en dos pestañas:
 * - Por aprobar: solicitudes cuyo paso actual me corresponde (solo si puedo aprobar).
 * - Mis solicitudes: mis borradores, devueltas y en revisión.
 */
export function PendingPage() {
  const { context } = useCompany();
  const canApprove = can(context?.permissions, 'responses.approve');
  const [tab, setTab] = useState<Tab>(canApprove ? 'approve' : 'mine');
  const pending = useQuery({
    queryKey: useCompanyKey('pending'),
    queryFn: () => api<PendingItem[]>('/pending'),
    enabled: canApprove,
    refetchInterval: 60_000,
  });
  const mine = useQuery({ queryKey: useCompanyKey('my-records'), queryFn: () => api<MyRecords>('/my-records'), refetchInterval: 60_000 });
  const mineCount = mine.data?.items.length;
  const active: Tab = canApprove ? tab : 'mine';

  return (
    <>
      <PageHeader eyebrow="Operación" title="Pendientes" description="Lo que espera tu decisión y el avance de tus propias solicitudes." />
      {canApprove && (
        <Tabs
          label="Tipo de pendiente"
          value={active}
          onChange={setTab}
          className="mb-4"
          items={[
            { id: 'approve', label: 'Por aprobar', count: pending.data?.length },
            { id: 'mine', label: 'Mis solicitudes', count: mineCount },
          ]}
        />
      )}
      <Card>{active === 'approve' ? <ApproveList query={pending} /> : <MineList query={mine} />}</Card>
    </>
  );
}

function ApproveList({ query }: { query: ReturnType<typeof useQuery<PendingItem[]>> }) {
  const now = Date.now();
  if (query.isLoading) return <LoadingState label="Cargando pendientes…" />;
  if (query.error) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (!query.data?.length) {
    return <EmptyState icon={<CheckCircle2 aria-hidden className="size-6" />} title="No tienes pendientes de aprobar" description="Cuando alguien envíe una solicitud que debas aprobar, aparecerá aquí y en tus notificaciones." />;
  }
  return (
    <ul className="divide-y divide-line">
      {query.data.map((p) => {
        const overdue = p.dueAt && new Date(p.dueAt).getTime() < now;
        return (
          <li key={p.id}>
            <Link to={`/respuestas/${p.id}`} className="flex flex-col gap-1 px-5 py-4 hover:bg-surface-muted/60 sm:flex-row sm:items-center sm:gap-4 sm:px-6">
              <span className="w-32 shrink-0 font-semibold text-brand-700">{p.folio}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.formName}</span>
                <span className="block text-sm text-ink-muted">{p.ownerName} · Paso: {p.stepName}</span>
              </span>
              <span className="flex items-center gap-2 text-xs text-ink-muted">
                {overdue && <Badge tone="danger" icon={<AlarmClock aria-hidden className="size-3.5" />}>Vencida</Badge>}
                Enviada {formatDateTime(p.submittedAt)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function MineList({ query }: { query: ReturnType<typeof useQuery<MyRecords>> }) {
  if (query.isLoading) return <LoadingState label="Cargando tus solicitudes…" />;
  if (query.error) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (!query.data?.items.length) {
    return <EmptyState icon={<Inbox aria-hidden className="size-6" />} title="No tienes solicitudes abiertas" description="Tus borradores, solicitudes devueltas y en revisión aparecerán aquí." />;
  }
  return (
    <ul className="divide-y divide-line">
      {query.data.items.map((r) => (
        <li key={r.id}>
          <Link
            to={r.status === 'in_review' ? `/respuestas/${r.id}` : `/respuestas/${r.id}/editar`}
            className="flex flex-col gap-1 px-5 py-4 hover:bg-surface-muted/60 sm:flex-row sm:items-center sm:gap-4 sm:px-6"
          >
            <span className="w-32 shrink-0 font-semibold text-brand-700">{r.folio}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{r.formName}</span>
              <span className="block text-sm text-ink-muted">
                {r.status === 'returned' ? 'Devuelta: corrige y vuelve a enviar' : r.status === 'draft' ? 'Borrador sin enviar' : `En revisión${r.stepName ? ` · Paso: ${r.stepName}` : ''}`}
              </span>
            </span>
            <span className="flex items-center gap-2 text-xs text-ink-muted">
              <StatusBadge status={r.status} />
              {formatDateTime(r.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
