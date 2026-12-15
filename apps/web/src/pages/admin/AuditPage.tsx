import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import type { AuditRow, Paginated } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Pagination } from '../../components/ui/Pagination.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

const PAGE_SIZE = 30;

export function AuditPage() {
  const canView = usePermission('audit.view', 'company');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: [...useCompanyKey('audit'), page],
    queryFn: () => api<Paginated<AuditRow>>('/admin/audit', { query: { page, pageSize: PAGE_SIZE } }),
    enabled: canView,
    placeholderData: (prev) => prev,
  });

  if (!canView) return <ForbiddenState />;

  return (
    <>
      <PageHeader eyebrow="Administración" title="Auditoría" description="Registro inmutable de cambios relevantes en esta empresa." />
      <Card>
        {query.isLoading ? <LoadingState label="Cargando actividad…" /> : query.error ? <ErrorState error={query.error} onRetry={() => query.refetch()} /> : !query.data?.items.length ? (
          <EmptyState icon={<History aria-hidden className="size-6" />} title="Sin actividad registrada" />
        ) : (
          <>
            <ol className="divide-y divide-line">
              {query.data.items.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div>
                    <p className="text-sm font-medium text-ink">{a.summary}</p>
                    <p className="text-xs text-ink-muted">{a.actorName ?? 'Sistema'} · <code className="text-[0.7rem]">{a.action}</code></p>
                  </div>
                  <time dateTime={a.createdAt} className="text-xs text-ink-muted">{formatDateTime(a.createdAt)}</time>
                </li>
              ))}
            </ol>
            <Pagination page={page} pageSize={PAGE_SIZE} total={query.data.total} onChange={setPage} noun="eventos" />
          </>
        )}
      </Card>
    </>
  );
}
