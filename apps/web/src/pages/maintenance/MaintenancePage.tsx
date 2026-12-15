import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router';
import { AlertTriangle, CalendarClock, FileDown, FileSpreadsheet, Gauge, RotateCcw, Search, Truck, Upload, Wrench } from 'lucide-react';
import {
  MAINTENANCE_SYSTEMS,
  OPERATIONAL_STATUSES,
  REPORT_TYPES,
  systemLabel,
  type FleetUnit,
  type FormListItem,
  type MaintenanceKpis,
  type MaintenanceReportRow,
} from '@ikaris/shared';
import { money } from '../../components/maintenance/InterventionsPanel.tsx';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { DateTimePicker } from '../../components/ui/DateTimePicker.tsx';
import { Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Pagination } from '../../components/ui/Pagination.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, apiDownload, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { ImportReportDialog } from './ImportReportDialog.tsx';

interface Filters {
  from: string;
  to: string;
  formId: string;
  unitId: string;
  systemId: string;
  responsible: string;
  workshop: string;
  reportType: string;
  operationalStatus: string;
  status: string;
  search: string;
}
const EMPTY: Filters = { from: '', to: '', formId: '', unitId: '', systemId: '', responsible: '', workshop: '', reportType: '', operationalStatus: '', status: '', search: '' };
const ADMIN_STATUSES = [
  { value: 'draft', label: 'Borrador' },
  { value: 'in_review', label: 'En revisión' },
  { value: 'returned', label: 'Devuelta' },
  { value: 'approved', label: 'Aprobada' },
  { value: 'rejected', label: 'Rechazada' },
  { value: 'cancelled', label: 'Cancelada' },
];
const day = (iso: string | null) => (iso ? formatDate(`${iso}T12:00:00`) : '—');

/** Seguimiento de reportes de taller para Operaciones y Dirección (permiso maintenance.view). */
export function MaintenancePage() {
  const canExport = usePermission('responses.export');
  const canCreate = usePermission('responses.create');
  const canFleet = usePermission('fleet.manage', 'company');
  const canView = usePermission('maintenance.view');
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<'list' | 'detail' | null>(null);
  const debouncedText = useDebouncedValue(`${filters.search}|${filters.responsible}|${filters.workshop}`, 350);
  const query = useMemo(() => {
    const [search, responsible, workshop] = debouncedText.split('|');
    const q: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...filters, search, responsible, workshop })) if (v) q[k] = v as string;
    return q;
  }, [filters, debouncedText]);
  const set = (k: keyof Filters, v: string) => { setFilters((cur) => ({ ...cur, [k]: v })); setPage(1); };
  const active = Object.values(filters).some(Boolean);

  const forms = useQuery({ queryKey: useCompanyKey('forms'), queryFn: () => api<FormListItem[]>('/forms'), enabled: canView });
  const maintenanceForms = (forms.data ?? []).filter((f) => f.kind === 'maintenance');
  const units = useQuery({ queryKey: useCompanyKey('fleet-units', 'all'), queryFn: () => api<FleetUnit[]>('/maintenance/units', { query: { includeInactive: 'true' } }), enabled: canView });
  const kpis = useQuery({ queryKey: useCompanyKey('maintenance-kpis', query), queryFn: () => api<MaintenanceKpis>('/maintenance/kpis', { query }), placeholderData: keepPreviousData, enabled: canView });
  const reports = useQuery({
    queryKey: useCompanyKey('maintenance-reports', query, page),
    queryFn: () => api<{ items: MaintenanceReportRow[]; total: number; page: number; pageSize: number }>('/maintenance/reports', { query: { ...query, page, pageSize: 25 } }),
    placeholderData: keepPreviousData,
    enabled: canView,
  });

  async function exportFile(mode: 'list' | 'detail') {
    setExporting(mode);
    try {
      await apiDownload(`/maintenance/export?${new URLSearchParams({ ...query, mode }).toString()}`, { fallbackName: `taller-${mode === 'detail' ? 'detalle' : 'reportes'}.xlsx` });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(null);
    }
  }

  if (!canView) return canFleet ? <Navigate to="/taller/unidades" replace /> : <ForbiddenState message="Necesitas el permiso «Consultar reportes de taller» para ver esta sección." />;

  return (
    <>
      <PageHeader
        eyebrow="Operación"
        title="Taller"
        description="Fallas, servicios y reparaciones de unidades: estado, responsables, costos y tiempos."
        actions={
          <div className="flex flex-wrap gap-2">
            {canFleet && <Link to="/taller/unidades" className="inline-flex h-10 items-center gap-2 rounded-xl border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-surface-muted"><Truck aria-hidden className="size-4" />Unidades</Link>}
            {canCreate && maintenanceForms.some((f) => f.status === 'published' && f.rights.respond) && <Button variant="secondary" onClick={() => setImporting(true)} icon={<Upload aria-hidden className="size-4" />}>Importar Excel</Button>}
            {canExport && <Button variant="secondary" loading={exporting === 'list'} onClick={() => void exportFile('list')} icon={<FileSpreadsheet aria-hidden className="size-4" />}>Excel de reportes</Button>}
            {canExport && <Button variant="secondary" loading={exporting === 'detail'} onClick={() => void exportFile('detail')} icon={<FileDown aria-hidden className="size-4" />}>Excel con mano de obra</Button>}
          </div>
        }
      />

      <Card className="mb-5 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Buscar" className="sm:col-span-2">
            {(p) => (
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                <Input {...p} type="search" placeholder="Folio, unidad, placas, falla o mano de obra" className="pl-9" value={filters.search} onChange={(e) => set('search', e.target.value)} />
              </div>
            )}
          </Field>
          <Field label="Desde">{(p) => <DateTimePicker id={p.id} kind="date" value={filters.from} onValueChange={(v) => set('from', v)} />}</Field>
          <Field label="Hasta">{(p) => <DateTimePicker id={p.id} kind="date" value={filters.to} onValueChange={(v) => set('to', v)} />}</Field>
          <Field label="Unidad">
            {(p) => <Select {...p} value={filters.unitId} onChange={(e) => set('unitId', e.target.value)}><option value="">Todas</option>{units.data?.map((u) => <option key={u.id} value={u.id}>{u.unitNumber}{u.plates ? ` · ${u.plates}` : ''}{u.isActive ? '' : ' (inactiva)'}</option>)}</Select>}
          </Field>
          <Field label="Sistema">
            {(p) => <Select {...p} value={filters.systemId} onChange={(e) => set('systemId', e.target.value)}><option value="">Todos</option>{MAINTENANCE_SYSTEMS.map((s) => <option key={s.id} value={s.id}>{s.catalogNo}. {s.label}</option>)}</Select>}
          </Field>
          <Field label="Tipo de reporte">
            {(p) => <Select {...p} value={filters.reportType} onChange={(e) => set('reportType', e.target.value)}><option value="">Todos</option>{REPORT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>}
          </Field>
          <Field label="Estado de la reparación">
            {(p) => <Select {...p} value={filters.operationalStatus} onChange={(e) => set('operationalStatus', e.target.value)}><option value="">Todos</option><option value="abiertos">Abiertos (sin terminar)</option>{OPERATIONAL_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select>}
          </Field>
          <Field label="Estado administrativo">
            {(p) => <Select {...p} value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">Todos</option>{ADMIN_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select>}
          </Field>
          <Field label="Responsable">{(p) => <Input {...p} value={filters.responsible} maxLength={120} onChange={(e) => set('responsible', e.target.value)} />}</Field>
          <Field label="Taller">{(p) => <Input {...p} value={filters.workshop} maxLength={120} placeholder="Interno o nombre del proveedor" onChange={(e) => set('workshop', e.target.value)} />}</Field>
          {maintenanceForms.length > 1 && (
            <Field label="Formulario">
              {(p) => <Select {...p} value={filters.formId} onChange={(e) => set('formId', e.target.value)}><option value="">Todos</option>{maintenanceForms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}
            </Field>
          )}
        </div>
        {active && <div className="mt-3 flex justify-end"><Button variant="ghost" size="sm" onClick={() => { setFilters(EMPTY); setPage(1); }} icon={<RotateCcw aria-hidden className="size-4" />}>Limpiar filtros</Button></div>}
      </Card>

      <KpiGrid kpis={kpis.data} loading={kpis.isLoading} error={kpis.error} units={units.data ?? []} />

      {reports.isLoading ? (
        <LoadingState label="Cargando reportes…" />
      ) : reports.error ? (
        <ErrorState error={reports.error} onRetry={() => reports.refetch()} />
      ) : !reports.data?.items.length ? (
        <Card>
          <EmptyState
            icon={<Wrench aria-hidden className="size-6" />}
            title={active ? 'Sin reportes con estos filtros' : 'Aún no hay reportes de taller'}
            description={active ? 'Prueba con otro periodo o quita filtros.' : maintenanceForms.length ? 'Los reportes capturados en los formularios de taller aparecerán aquí.' : 'Crea el formulario desde Formularios › Reporte de taller y publícalo.'}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ReportsTable rows={reports.data.items} />
          <div className="border-t border-line px-4 py-3">
            <Pagination page={page} pageSize={reports.data.pageSize} total={reports.data.total} onChange={setPage} noun="reportes" />
          </div>
        </Card>
      )}
      {importing && <ImportReportDialog forms={maintenanceForms.filter((f) => f.status === 'published' && f.rights.respond)} onClose={() => setImporting(false)} />}
    </>
  );
}

function KpiGrid({ kpis, loading, error, units }: { kpis?: MaintenanceKpis; loading: boolean; error: unknown; units: FleetUnit[] }) {
  if (error) return <div className="mb-5"><ErrorState error={error} /></div>;
  const unitName = (id: string, fallback: string) => units.find((u) => u.id === id)?.unitNumber ?? fallback;
  const v = (n: number | null | undefined, f: (x: number) => string = String) => (loading || n === undefined ? '…' : n === null ? 'Sin datos' : f(n));
  return (
    <section aria-label="Indicadores del taller" className="mb-5 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Wrench} label="Reportes abiertos" value={v(kpis?.openReports)} definition="Reportes con estado Reportada, En diagnóstico, En reparación o Esperando refacciones. No depende del periodo." />
        <Kpi icon={Truck} label="Unidades en reparación" value={v(kpis?.unitsInShop)} definition="Unidades distintas con un reporte en diagnóstico, reparación o esperando refacciones." />
        <Kpi icon={Gauge} label="Costo de reparaciones" value={v(kpis?.repairCost, money)} definition={`Suma de trabajos con costo de los reportes del periodo; cada trabajo cuenta una vez.${kpis?.repairPending ? ` ${kpis.repairPending} trabajo(s) sin costo: el total está incompleto.` : ''}`} warn={Boolean(kpis?.repairPending)} />
        <Kpi icon={CalendarClock} label="Tiempo promedio de reparación" value={v(kpis?.avgRepairDays, (n) => `${n.toLocaleString('es-MX', { maximumFractionDigits: 1 })} días`)} definition={`Fecha de reparación − fecha del reporte, en ${kpis?.avgRepairSample ?? 0} reporte(s) con ambas fechas.`} />
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Kpi icon={FileSpreadsheet} label="Gastos V-F, V-C, V-T y GEN." value={v(kpis?.expensesTotal, money)} definition="Suma de los gastos del formato de los reportes del periodo, una vez por reporte (no se mezclan con los trabajos)." />
        <Card className="p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink"><AlertTriangle aria-hidden className="size-4 text-warning-700" />Fallas recurrentes</p>
          <p className="mt-0.5 text-xs text-ink-muted">Misma unidad y mismo sistema en 2 o más reportes del periodo. {kpis?.reincidenceFlagged ? `${kpis.reincidenceFlagged} reporte(s) marcados como reincidencia por quien capturó.` : ''}</p>
          {kpis?.recurring.length ? (
            <ul className="mt-2 flex flex-wrap gap-2">
              {kpis.recurring.slice(0, 12).map((r) => (
                <li key={`${r.unitId}-${r.systemId}`} className="rounded-lg border border-warning-700/20 bg-warning-50/60 px-2.5 py-1 text-xs text-warning-700">
                  Unidad {unitName(r.unitId, r.unitNumber)} · {systemLabel(r.systemId)} · {r.reports} reportes
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-ink-muted">{loading ? 'Calculando…' : 'Sin fallas recurrentes en el periodo.'}</p>
          )}
        </Card>
      </div>
    </section>
  );
}

function Kpi({ icon: Icon, label, value, definition, warn }: { icon: typeof Wrench; label: string; value: string; definition: string; warn?: boolean }) {
  return (
    <Card className="relative overflow-hidden p-4">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-iris" />
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Icon className="size-4" /></span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-ink-muted">{label}</p>
          <p className="mt-0.5 text-xl font-bold tracking-tight tabular-nums text-ink">{value}</p>
          <p className={cn('mt-1 text-[11px] leading-relaxed', warn ? 'text-warning-700' : 'text-ink-muted')}>{definition}</p>
        </div>
      </div>
    </Card>
  );
}

function OperationalBadge({ value }: { value: string | null }) {
  const s = OPERATIONAL_STATUSES.find((x) => x.value === value);
  if (!s) return <span className="text-xs text-ink-muted">Sin estado</span>;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap" style={{ backgroundColor: `${s.color}18`, color: s.color }}>
      <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: s.color }} />{s.label}
    </span>
  );
}

function Amounts({ r }: { r: MaintenanceReportRow }) {
  return (
    <div className="text-right tabular-nums">
      <p className="font-semibold text-ink">{money(r.repairTotal)}{r.repairPending > 0 && <span className="ml-1 text-xs font-medium text-warning-700">+{r.repairPending} pend.</span>}</p>
      <p className="text-xs text-ink-muted">Gastos {r.expensesTotal === null ? 'sin capturar' : money(r.expensesTotal)}{r.expensesTotal !== null && r.expensesMissing > 0 ? ` (${r.expensesMissing} de 4 vacíos)` : ''}</p>
    </div>
  );
}

const typeLabel = (v: string) => REPORT_TYPES.find((t) => t.value === v)?.label ?? v;

function ReportsTable({ rows }: { rows: MaintenanceReportRow[] }) {
  return (
    <>
      {/* Celular: tarjetas */}
      <ul className="divide-y divide-line md:hidden">
        {rows.map((r) => (
          <li key={r.id} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/respuestas/${r.id}`} className="font-semibold text-brand-700 hover:underline">{r.folio}</Link>
                <p className="text-sm font-medium text-ink">Unidad {r.unitNumber ?? '—'}{r.plates ? ` · ${r.plates}` : ''}</p>
                <p className="text-xs text-ink-muted">{day(r.reportDate)} · {r.reportTypes.map(typeLabel).join(', ') || 'Sin tipo'}</p>
              </div>
              <Amounts r={r} />
            </div>
            <p className="mt-2 text-sm text-ink-soft">{r.systems.map(systemLabel).join(', ') || 'Sin trabajos registrados'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <OperationalBadge value={r.operationalStatus} />
              <StatusBadge status={r.status} />
              <span className="text-xs text-ink-muted">{r.daysInRepair !== null ? `${r.daysInRepair} día(s) en reparación` : r.daysOpen !== null ? `${r.daysOpen} día(s) abierto` : ''}</span>
            </div>
          </li>
        ))}
      </ul>
      {/* Escritorio: tabla */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[1100px] text-sm">
          <caption className="sr-only">Reportes de taller</caption>
          <thead className="bg-surface-muted/70 text-left text-xs text-ink-muted">
            <tr>
              {['Folio', 'Unidad', 'Fecha', 'Tipo', 'Sistemas', 'Responsable / taller', 'Estado', 'Días', 'Reparación / gastos', 'Actualizado'].map((h) => <th key={h} scope="col" className={cn('px-3 py-2.5 font-medium', h === 'Reparación / gastos' && 'text-right')}>{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id} className="align-top hover:bg-surface-muted/40">
                <td className="px-3 py-3 whitespace-nowrap"><Link to={`/respuestas/${r.id}`} className="font-semibold text-brand-700 hover:underline">{r.folio}</Link></td>
                <td className="px-3 py-3 whitespace-nowrap"><p className="font-medium">{r.unitNumber ?? '—'}</p><p className="text-xs text-ink-muted">{r.plates ?? 'Sin placas'}</p></td>
                <td className="px-3 py-3 whitespace-nowrap">{day(r.reportDate)}{r.repairDate && <p className="text-xs text-ink-muted">Rep. {day(r.repairDate)}</p>}</td>
                <td className="px-3 py-3">{r.reportTypes.map(typeLabel).join(', ') || '—'}</td>
                <td className="max-w-[220px] px-3 py-3">{r.systems.map(systemLabel).join(', ') || <span className="text-ink-muted">Sin trabajos</span>}<p className="text-[11px] text-ink-muted">{r.interventions} trabajo(s)</p></td>
                <td className="max-w-[200px] px-3 py-3"><p>{r.responsibles.join(', ') || '—'}</p><p className="text-xs text-ink-muted">{r.workshops.join(', ')}</p></td>
                <td className="px-3 py-3"><div className="flex flex-col items-start gap-1"><OperationalBadge value={r.operationalStatus} /><StatusBadge status={r.status} /></div></td>
                <td className="px-3 py-3 tabular-nums">{r.daysInRepair !== null ? r.daysInRepair : r.daysOpen !== null ? <span title="Días desde el reporte, sin fecha de reparación">{r.daysOpen} abierto</span> : '—'}</td>
                <td className="min-w-[150px] px-3 py-3"><Amounts r={r} /></td>
                <td className="px-3 py-3 text-xs whitespace-nowrap text-ink-muted">{formatDateTime(r.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
