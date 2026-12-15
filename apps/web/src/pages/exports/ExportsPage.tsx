import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock3, Download, FileDown, Loader2 } from 'lucide-react';
import type { ExportJob } from '@ikaris/shared';
import { EXPORT_JOB_STATUS_LABELS } from '@ikaris/shared';
import { EmptyState, ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

const TONE = { queued: 'neutral', running: 'info', done: 'success', failed: 'danger', expired: 'neutral' } as const;
const ICON = { queued: Clock3, running: Loader2, done: CheckCircle2, failed: AlertTriangle, expired: Clock3 } as const;

/**
 * Exportaciones grandes generadas en segundo plano. Solo se listan las
 * propias de la empresa activa. El archivo se guarda en un bucket privado
 * y cada descarga pide un enlace temporal de 60 segundos.
 */
export function ExportsPage() {
  const toast = useToast();
  const jobs = useQuery({
    queryKey: useCompanyKey('exports'),
    queryFn: () => api<ExportJob[]>('/exports'),
    // Mientras haya trabajos en proceso se refresca más seguido.
    refetchInterval: (q) => ((q.state.data ?? []).some((j) => j.status === 'queued' || j.status === 'running') ? 10_000 : 60_000),
  });
  const download = useMutation({
    mutationFn: (id: string) => api<{ url: string; fileName: string }>(`/exports/${id}/download`, { method: 'POST' }),
    onSuccess: ({ url, fileName }) => {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <>
      <PageHeader
        eyebrow="Operación"
        title="Exportaciones"
        description="Los Excel de más de 5 000 filas se generan aquí en segundo plano. Te avisamos al terminar; los archivos se borran a los 7 días."
      />
      <Card>
        {jobs.isLoading ? (
          <LoadingState label="Cargando exportaciones…" />
        ) : jobs.error ? (
          <ErrorState error={jobs.error} onRetry={() => jobs.refetch()} />
        ) : !jobs.data?.length ? (
          <EmptyState icon={<FileDown aria-hidden className="size-6" />} title="No tienes exportaciones en segundo plano" description="Cuando exportes a Excel más de 5 000 respuestas desde un formulario, el archivo aparecerá aquí." />
        ) : (
          <ul className="divide-y divide-line">
            {jobs.data.map((j) => {
              const Icon = ICON[j.status];
              return (
                <li key={j.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                      {j.formName}
                      <Badge tone={TONE[j.status]} icon={<Icon aria-hidden className={j.status === 'running' ? 'size-3.5 animate-spin' : 'size-3.5'} />}>
                        {EXPORT_JOB_STATUS_LABELS[j.status]}
                      </Badge>
                    </p>
                    <p className="mt-0.5 text-sm text-ink-muted">
                      Solicitada {formatDateTime(j.createdAt)}
                      {j.rowCount != null && ` · ${j.rowCount.toLocaleString('es-MX')} filas`}
                      {j.status === 'done' && j.expiresAt && ` · Disponible hasta ${formatDateTime(j.expiresAt)}`}
                    </p>
                    {j.description.length > 0 && <p className="mt-0.5 truncate text-xs text-ink-muted">{j.description.join(' · ')}</p>}
                    {j.status === 'failed' && j.error && <p className="mt-1 text-sm text-danger-700">{j.error}</p>}
                  </div>
                  {j.status === 'done' && (
                    <Button
                      variant="success"
                      size="sm"
                      icon={<Download aria-hidden className="size-4" />}
                      loading={download.isPending && download.variables === j.id}
                      onClick={() => download.mutate(j.id)}
                    >
                      Descargar<span className="sr-only"> {j.fileName}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
