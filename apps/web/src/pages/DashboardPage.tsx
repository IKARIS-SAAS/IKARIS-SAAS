import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CheckCircle2, ClipboardList, Clock3, Hourglass, Inbox, Undo2, XCircle } from 'lucide-react';
import type { DashboardStats } from '@ikaris/shared';
import { can, SCOPE_LABELS } from '@ikaris/shared';
import { ActivityChart } from '../components/charts/ActivityChart.tsx';
import { EmptyState, ErrorState } from '../components/states/States.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Skeleton } from '../components/ui/Skeleton.tsx';
import { Tabs } from '../components/ui/Tabs.tsx';
import { useCompany, useCompanyKey } from '../company/CompanyProvider.tsx';
import { api } from '../lib/api.ts';
import { OperativeHome } from './home/OperativeHome.tsx';

function StatCard({ icon, label, value, loading, note, to }: { icon: React.ReactNode; label: string; value?: number | string; loading?: boolean; note?: string; to?: string }) {
  const body = (
    <Card className="flex h-full min-w-0 flex-col items-start gap-2 p-3 transition-shadow hover:shadow-pop sm:flex-row sm:gap-4 sm:p-5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 sm:size-11">
        {icon}
      </div>

      <div className="min-w-0 w-full">
        <p className="text-xs leading-snug text-ink-muted sm:text-sm">
          {label}
        </p>

        {loading ? (
          <Skeleton className="mt-2 h-7 w-16" />
        ) : (
          <p className="mt-1 text-2xl font-bold tracking-tight text-ink tabular-nums sm:mt-0.5">
            {value ?? '—'}
          </p>
        )}

        {note && (
          <p className="mt-1 text-[11px] leading-snug text-ink-muted sm:text-xs">
            {note}
          </p>
        )}
      </div>
    </Card>
  );

  return to ? (
    <Link to={to} className="block min-w-0 rounded-2xl">
      {body}
    </Link>
  ) : (
    body
  );
}

const PERIODS = { '7': 'Últimos 7 días', '30': 'Últimos 30 días', '90': 'Últimos 90 días' } as const;
type Period = keyof typeof PERIODS;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Inicio: con el permiso dashboard.view se muestra el tablero completo;
 * sin él (personal operativo), el inicio simple de dos tarjetas.
 */
export function DashboardPage() {
  const { context } = useCompany();
  return can(context?.permissions, 'dashboard.view') ? <FullDashboard /> : <OperativeHome />;
}

/**
 * Tablero con indicadores reales: solo cuenta solicitudes que el usuario
 * tiene permitido ver (mismas reglas que la tabla de respuestas).
 */
function FullDashboard() {
  const { me, activeCompany, context } = useCompany();
  const [period, setPeriod] = useState<Period>('30');
  const to = new Date();
  const from = new Date(to.getTime() - (Number(period) - 1) * 86_400_000);
  const stats = useQuery({
    queryKey: useCompanyKey('dashboard', period),
    queryFn: () => api<DashboardStats>('/dashboard', { query: { from: iso(from), to: iso(to) } }),
  });
  const s = stats.data;
  const firstName = me?.user.fullName.split(' ')[0] ?? '';
  const maxForm = Math.max(1, ...(s?.byForm ?? []).map((f) => f.count));

  return (
    <>
      <PageHeader eyebrow="Vista general" title={`Hola${firstName ? `, ${firstName}` : ''}`} description={`Estás trabajando en ${activeCompany?.name ?? ''}.`} />
      <Tabs label="Periodo" value={period} onChange={setPeriod} className="mb-4" items={(Object.keys(PERIODS) as Period[]).map((p) => ({ id: p, label: PERIODS[p] }))} />

      {stats.error ? (
        <Card><ErrorState error={stats.error} onRetry={() => stats.refetch()} /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              icon={<Inbox aria-hidden className="size-5" />}
              label="Solicitudes recibidas"
              value={s?.received}
              loading={stats.isLoading}
            />

            <StatCard
              icon={<CheckCircle2 aria-hidden className="size-5" />}
              label="Aprobadas"
              value={s?.approved}
              loading={stats.isLoading}
              note={
                s && s.received
                  ? `${Math.round((s.approved / s.received) * 100)} % de las recibidas`
                  : undefined
              }
            />

            <StatCard
              icon={<Hourglass aria-hidden className="size-5" />}
              label="Pendientes de mi aprobación"
              value={s?.myPending}
              loading={stats.isLoading}
              to="/pendientes"
              note="Total actual, sin importar el periodo"
            />

            <StatCard
              icon={<Clock3 aria-hidden className="size-5" />}
              label="Tiempo promedio de resolución"
              value={
                s?.avgDecisionHours != null
                  ? `${s.avgDecisionHours} h`
                  : '—'
              }
              loading={stats.isLoading}
              note="Desde el envío hasta aprobar o rechazar"
            />
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Card>
              <CardHeader title="Actividad de solicitudes" description={PERIODS[period]} />
              <div className="px-5 pt-3 pb-5 sm:px-6">
                {stats.isLoading ? <Skeleton className="h-56 w-full" /> : s && s.received > 0 ? <ActivityChart data={s.byDay} /> : (
                  <EmptyState icon={<ClipboardList aria-hidden className="size-6" />} title="Sin solicitudes en este periodo" description="Cuando se envíen respuestas a los formularios, verás aquí su evolución." />
                )}
              </div>
            </Card>
            <div className="space-y-6">
              <Card>
                <CardHeader title="Estado de lo recibido" />
                <ul className="space-y-2 px-5 pt-3 pb-5 text-sm sm:px-6">
                  <li className="flex items-center gap-2"><Hourglass aria-hidden className="size-4 text-info-700" /><span className="flex-1">En revisión</span><b className="tabular-nums">{s?.inReview ?? '—'}</b></li>
                  <li className="flex items-center gap-2"><Undo2 aria-hidden className="size-4 text-warning-700" /><span className="flex-1">Devueltas</span><b className="tabular-nums">{s?.returned ?? '—'}</b></li>
                  <li className="flex items-center gap-2"><XCircle aria-hidden className="size-4 text-danger-700" /><span className="flex-1">Rechazadas</span><b className="tabular-nums">{s?.rejected ?? '—'}</b></li>
                </ul>
              </Card>
              <Card>
                <CardHeader title="Por formulario" />
                <ul className="space-y-3 px-5 pt-3 pb-5 sm:px-6">
                  {(s?.byForm ?? []).length === 0 && <li className="text-sm text-ink-muted">Sin datos en el periodo.</li>}
                  {(s?.byForm ?? []).slice(0, 6).map((f) => (
                    <li key={f.formId}>
                      <div className="flex justify-between text-sm"><Link to={`/formularios/${f.formId}/respuestas`} className="truncate hover:underline">{f.name}</Link><b className="tabular-nums">{f.count}</b></div>
                      <div className="mt-1 h-2 rounded-full bg-surface-muted"><div className="h-2 rounded-full bg-iris" style={{ width: `${(f.count / maxForm) * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card>
                <CardHeader title="Tu acceso" description={activeCompany?.name} />
                <div className="space-y-3 px-5 pt-3 pb-5 sm:px-6">
                  <div className="flex flex-wrap gap-2">
                    {context?.isPlatformAdmin && <Badge tone="brand">Superadministrador</Badge>}
                    {context?.roles.map((r) => <Badge key={r.key} tone="brand">{r.name}</Badge>)}
                    {!context?.roles.length && !context?.isPlatformAdmin && <span className="text-sm text-ink-muted">Sin roles asignados</span>}
                  </div>
                  {context?.permissions['responses.view'] && <p className="text-sm text-ink-muted">Alcance de consulta: {SCOPE_LABELS[context.permissions['responses.view']]}</p>}
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
