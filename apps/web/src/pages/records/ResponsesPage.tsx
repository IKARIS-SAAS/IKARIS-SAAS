import { can } from '@ikaris/shared';
import { DateTimePicker } from '../../components/ui/DateTimePicker.tsx';
import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, BookmarkPlus, CheckCheck, Columns3, FileSpreadsheet, FileText, FilePlus2, Filter, Search, Trash2, X, Eye, Pencil } from 'lucide-react';
import { allFields, RECORD_STATUS_LABELS, type FormDetail, type FormField, type RecordListResponse, type RecordListItem, type RecordStatus, type SavedView } from '@ikaris/shared';
import { EditableStatusCell } from '../../components/forms/StatusField.tsx';
import { RecordStatusSelect } from '../../components/records/RecordStatusSelect.tsx';
import { CustomSelect } from '../../components/ui/CustomSelect.tsx';
import { ReasonDialog } from '../../components/records/ReasonDialog.tsx';
import { EmptyState, ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Pagination } from '../../components/ui/Pagination.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompany, useCompanyKey } from '../../company/CompanyProvider.tsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, apiDownload, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDateTime } from '../../lib/format.ts';
import { displayValue } from '../../lib/records.ts';

type FilterRow = { field: string; op: 'eq' | 'contains' | 'gte' | 'lte'; value: string };
const OP_LABELS = { eq: 'es igual a', contains: 'contiene', gte: 'es mayor o igual a', lte: 'es menor o igual a' } as const;
const TAB_ORDER: ('all' | RecordStatus)[] = ['all', 'in_review', 'approved', 'returned', 'rejected', 'draft', 'cancelled'];
const PAGE_SIZE = 20;

export function ResponsesPage() {
  const { formId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const qc = useQueryClient();
  const { context, me } = useCompany();
  // Permiso asignable desde Roles y permisos; la API y la BD lo vuelven a comprobar.
  const canManageStatus = can(context?.permissions, 'responses.change_status', 'company');
  const canRestore = usePermission('responses.restore', 'company');
  const canDelete = usePermission('responses.delete', 'company');

  const requestedStatus = params.get('estado');
  const status = TAB_ORDER.includes(requestedStatus as RecordStatus) ? requestedStatus as RecordStatus : 'all';
  const page = Number(params.get('pagina') ?? 1) || 1;
  const mine = params.get('mios') === '1';
  const deleted = params.get('eliminadas') === '1';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const debounced = useDebouncedValue(search, 350);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'created_at', dir: 'desc' });
  const [filters, setFilters] = useState<FilterRow[]>([]);
  const [columns, setColumns] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<Map<string, number>>(new Map());
  const [panel, setPanel] = useState<'filters' | 'columns' | 'export' | 'view' | null>(null);
  const [bulk, setBulk] = useState<'approve' | 'delete' | null>(null);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k);
    else next.set(k, v);
    if (k !== 'pagina') next.delete('pagina');
    setParams(next, { replace: true });
    setSelected(new Map());
  };
  useEffect(() => {
    if ((params.get('q') ?? '') !== debounced) setParam('q', debounced || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const form = useQuery({ queryKey: useCompanyKey('form', formId), queryFn: () => api<FormDetail>(`/forms/${formId}`) });
  const views = useQuery({ queryKey: useCompanyKey('views', formId), queryFn: () => api<SavedView[]>(`/forms/${formId}/views`) });

  const query = {
    page,
    pageSize: PAGE_SIZE,
    search: debounced || undefined,
    status: status === 'all' ? undefined : status,
    from: from || undefined,
    to: to || undefined,
    mine: mine ? 'true' : undefined,
    deleted: deleted ? 'true' : undefined,
    sort: sort.field,
    dir: sort.dir,
    filters: filters.length ? JSON.stringify(filters.filter((f) => f.value !== '')) : undefined,
  };
  const recordsKey = useCompanyKey('records', formId, JSON.stringify(query));
  const records = useQuery({
    queryKey: recordsKey,
    queryFn: () => api<RecordListResponse>(`/forms/${formId}/records`, { query }),
    placeholderData: keepPreviousData,
  });

  const schema = form.data?.currentVersion?.schema;
  const fields = useMemo(() => (schema ? allFields(schema).filter((f) => f.type !== 'group') : []), [schema]);
  const hidden = new Set(records.data?.hiddenKeys ?? []);
  const visibleFields = fields.filter((f) => !hidden.has(f.key));
  const activeColumns = columns ?? visibleFields.slice(0, 4).map((f) => f.key);
  const shownFields = activeColumns.map((k) => visibleFields.find((f) => f.key === k)).filter(Boolean) as FormField[];
  const rights = records.data?.rights ?? form.data?.rights;
  const counts = records.data?.counts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const items = records.data?.items ?? [];
  // Misma regla de edición que aplica app.record_actions; la API la vuelve a verificar.
  const canEditRecord = (row: RecordListItem) => !row.deletedAt && (
    (Boolean(rights?.edit) && row.status !== 'cancelled') ||
    (row.ownerUserId === me?.user.id && (row.status === 'draft' || row.status === 'returned'))
  );

  useEffect(() => { setSelected(new Map()); }, [formId, debounced, status, from, to, mine, deleted, JSON.stringify(filters)]);

  const toggleSort = (field: string) => setSort((s) => (s.field === field ? { field, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { field, dir: 'asc' }));

  const bulkMutation = useMutation({
    mutationFn: ({ action, comment }: { action: 'approve' | 'delete'; comment: string }) =>
      api<{ succeeded: number; failed: number; results: { id: string; ok: boolean; message?: string }[] }>('/records/bulk', {
        method: 'POST',
        body: { action, comment: comment || null, items: [...selected].map(([id, version]) => ({ id, version })) },
      }),
    onSuccess: (r, v) => {
      const verb = v.action === 'approve' ? 'aprobada(s)' : 'eliminada(s)';
      if (r.failed === 0) toast.success(`${r.succeeded} ${verb}`);
      else toast.error(`${r.succeeded} ${verb}; ${r.failed} no se pudieron procesar. ${r.results.find((x) => !x.ok)?.message ?? ''}`);
      setBulk(null);
      setSelected(new Map());
      qc.invalidateQueries({ queryKey: ['company'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const saveView = useMutation({
    mutationFn: (name: string) => api(`/forms/${formId}/views`, { method: 'POST', body: { name, config: { columns: activeColumns, status: status === 'all' ? undefined : status, search: debounced || undefined, filters, sort } } }),
    onSuccess: () => {
      toast.success('Vista guardada');
      setPanel(null);
      views.refetch();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const deleteView = useMutation({
    mutationFn: (id: string) => api(`/forms/views/${id}`, { method: 'DELETE' }),
    onSuccess: () => views.refetch(),
  });
  const applyView = (v: SavedView) => {
    const c = v.config;
    setColumns(c.columns ?? null);
    setFilters((c.filters as FilterRow[] | undefined) ?? []);
    if (c.sort) setSort(c.sort);
    setSearch(c.search ?? '');
    const next = new URLSearchParams();
    if (c.status) next.set('estado', c.status);
    if (c.search) next.set('q', c.search);
    setParams(next, { replace: true });
  };

  async function doExport(format: 'xlsx' | 'pdf', scope: 'filtered' | 'selected' | 'all') {
    try {
      const { page: _p, pageSize: _s, ...rest } = query;
      const result = await apiDownload(`/forms/${formId}/export`, {
        method: 'POST',
        fallbackName: `respuestas.${format}`,
        body: {
          format,
          scope,
          ids: scope === 'selected' ? [...selected.keys()] : undefined,
          query: scope === 'filtered' ? { ...rest, mine: mine || undefined, deleted: deleted || undefined, filters: query.filters } : undefined,
        },
      });
      setPanel(null);
      if (result.kind === 'queued') {
        toast.success(`La exportación tiene ${result.total.toLocaleString('es-MX')} registros y se está generando. Te avisaremos cuando esté lista en Exportaciones`);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  if (form.isLoading) return <LoadingState label="Cargando respuestas…" />;
  if (form.error) return <ErrorState error={form.error} onRetry={() => form.refetch()} />;
  const f = form.data!;

  const allSelected = items.length > 0 && items.every((i) => selected.has(i.id));
  const toggleAll = () => {
    const next = new Map(selected);
    if (allSelected) items.forEach((i) => next.delete(i.id));
    else items.forEach((i) => next.set(i.id, i.version));
    setSelected(next);
  };

  const SortHeader = ({ field, children, className }: { field: string; children: React.ReactNode; className?: string }) => {
    const active = sort.field === field;
    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th scope="col" className={cn('px-3 py-3 text-center', className)} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => toggleSort(field)} className="inline-flex w-full items-center justify-center gap-1 font-semibold uppercase hover:text-ink">
          {children} <Icon aria-hidden className={cn('size-3.5', !active && 'opacity-40')} />
        </button>
      </th>
    );
  };

  return (
    <>
      <Link to="/formularios" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden className="size-4" /> Formularios
      </Link>
      <PageHeader
        eyebrow={`Respuestas · ${f.code}`}
        title={f.name}
        description={rights?.view === 'company' ? 'Ves todas las respuestas del formulario.' : rights?.view === 'department' ? 'Ves las respuestas de tu departamento y las que te toca aprobar.' : 'Ves tus respuestas y las que te toca aprobar.'}
        actions={
          <>
            {rights?.export && <Button variant="success" onClick={() => setPanel('export')} icon={<FileSpreadsheet aria-hidden className="size-4" />}>Exportar</Button>}
            {f.status === 'published' && f.rights.respond && (
              <Link to={`/formularios/${formId}/responder`} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
                <FilePlus2 aria-hidden className="size-4" /> Nueva respuesta
              </Link>
            )}
          </>
        }
      />

      <Card>
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-ink">Filtros de respuestas <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{total}</span></p>
            <div className="flex flex-wrap items-center gap-2">
              {(search || status !== 'all' || from || to || filters.length > 0 || mine || deleted) && (
                <Button variant="ghost" size="sm" onClick={() => {
                  setSearch(''); setFrom(''); setTo(''); setFilters([]); setSelected(new Map());
                  const next = new URLSearchParams(params);
                  for (const key of ['q', 'estado', 'pagina', 'mios', 'eliminadas']) next.delete(key);
                  setParams(next, { replace: true });
                }} icon={<X aria-hidden className="size-4" />}>Limpiar filtros</Button>
              )}
              <Button size="sm" variant={filters.length ? 'primary' : 'secondary'} onClick={() => setPanel('filters')} icon={<Filter aria-hidden className="size-4" />}>Avanzados{filters.length ? ` (${filters.length})` : ''}</Button>
              <Button size="sm" variant="secondary" onClick={() => setPanel('columns')} icon={<Columns3 aria-hidden className="size-4" />}>Columnas</Button>
            </div>
          </div>
          <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(16rem,1.6fr)_minmax(12rem,1fr)_minmax(11rem,0.85fr)_minmax(11rem,0.85fr)]">
            <Field label="Buscar respuestas">
              {({ id }) => <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                <Input id={id} type="search" placeholder="Folio, solicitante o contenido" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>}
            </Field>
            <Field label="Estado de la respuesta">
              {({ id }) => <CustomSelect id={id} aria-label="Filtrar por estado" value={status} onValueChange={(next) => setParam('estado', next === 'all' ? null : next)} options={TAB_ORDER.map((state) => ({ value: state, label: `${state === 'all' ? 'Todas las respuestas' : RECORD_STATUS_LABELS[state]} (${state === 'all' ? total : counts[state] ?? 0})` }))} />}
            </Field>
            <Field label="Fecha · desde">
              {({ id }) => <DateTimePicker id={id} kind="date" aria-label="Desde" value={from} onValueChange={(next) => { setFrom(next); setParam('pagina', null); }} />}
            </Field>
            <Field label="Fecha · hasta">
              {({ id }) => <DateTimePicker id={id} kind="date" aria-label="Hasta" value={to} onValueChange={(next) => { setTo(next); setParam('pagina', null); }} />}
            </Field>
          </div>
          <div className="flex flex-col gap-3 border-t border-line pt-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-x-5 gap-y-3">
              <Checkbox label="Pendientes de mi aprobación" checked={mine} onChange={(e) => setParam('mios', e.target.checked ? '1' : null)} />
              {canRestore && <Checkbox label="Incluir eliminadas" checked={deleted} onChange={(e) => setParam('eliminadas', e.target.checked ? '1' : null)} />}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="w-full sm:w-56"><Select aria-label="Vistas guardadas" className="h-10 text-sm" value="" onChange={(e) => { const v = views.data?.find((x) => x.id === e.target.value); if (v) applyView(v); }}>
                <option value="">Vistas guardadas…</option>
                {views.data?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select></div>
              <Button variant="ghost" size="sm" onClick={() => setPanel('view')} icon={<BookmarkPlus aria-hidden className="size-4" />}>Guardar vista</Button>
            </div>
          </div>
        </div>

        {selected.size > 0 && (
          <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-brand-50 px-4 py-2 text-sm sm:mx-6" role="region" aria-label="Acciones sobre la selección">
            <span className="font-medium text-brand-800">{selected.size} seleccionada(s)</span>
            <Button size="sm" variant="aqua" onClick={() => setBulk('approve')} icon={<CheckCheck aria-hidden className="size-4" />}>Aprobar</Button>
            {rights?.export && <Button size="sm" variant="success" onClick={() => doExport('xlsx', 'selected')} icon={<FileSpreadsheet aria-hidden className="size-4" />}>Excel</Button>}
            {canDelete && <Button size="sm" variant="danger" onClick={() => setBulk('delete')} icon={<Trash2 aria-hidden className="size-4" />}>Eliminar</Button>}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())} icon={<X aria-hidden className="size-4" />}>Quitar selección</Button>
          </div>
        )}

        {records.isLoading ? (
          <LoadingState label="Cargando respuestas…" />
        ) : records.error ? (
          <ErrorState error={records.error} onRetry={() => records.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title="No hay respuestas con estos filtros" description={total === 0 && !debounced ? 'Cuando alguien envíe este formulario, aparecerá aquí.' : 'Prueba con otro estado, fechas o búsqueda.'} />
        ) : (
          <>
            {/* Escritorio: tabla */}
            <div className={cn('hidden overflow-x-auto md:block', records.isFetching && 'opacity-70')}>
              <table className="w-full text-center text-sm [&_td]:text-center [&_th]:text-center">
                <caption className="sr-only">Respuestas de {f.name}</caption>
                <thead className="border-y border-line bg-surface-muted text-center text-xs tracking-wide text-ink-muted">
                  <tr>
                    <th scope="col" className="w-10 px-4 py-3 sm:pl-6">
                      <input type="checkbox" className="size-4 accent-brand-600" aria-label="Seleccionar todas las de esta página" checked={allSelected} onChange={toggleAll} />
                    </th>
                    <SortHeader field="folio">Folio</SortHeader>
                    <SortHeader field="status">Estado</SortHeader>
                    {shownFields.map((fl) => <SortHeader key={fl.key} field={`data.${fl.key}`}>{fl.label}</SortHeader>)}
                    <th scope="col" className="px-3 py-3 font-semibold uppercase" title="Última persona en modificar la respuesta">Revisión</th>
                    <SortHeader field="submitted_at" className="text-center [&_button]:justify-center [&_button]:w-full">Usuario</SortHeader>
                    <th scope="col" className="px-3 py-3 pr-5 text-center font-semibold uppercase">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((r) => (
                    <tr key={r.id} className={cn('hover:bg-surface-muted/50', selected.has(r.id) && 'bg-brand-50/50')}>
                      <td className="px-4 py-3 sm:pl-6">
                        <input
                          type="checkbox"
                          className="size-4 accent-brand-600"
                          aria-label={`Seleccionar ${r.folio}`}
                          checked={selected.has(r.id)}
                          onChange={(e) => {
                            const next = new Map(selected);
                            if (e.target.checked) next.set(r.id, r.version);
                            else next.delete(r.id);
                            setSelected(next);
                          }}
                        />
                      </td>
                      <td className="px-3 py-3 font-semibold whitespace-nowrap">
                        <Link to={`/respuestas/${r.id}`} className="text-brand-700 hover:underline">{r.folio}</Link>
                        {r.revision > 1 && <span className="ml-1 text-xs font-normal text-ink-muted">rev. {r.revision}</span>}
                      </td>
                      <td className="px-3 py-3"><RecordStatusSelect record={r} canManage={canManageStatus} disabled={records.isPlaceholderData} onChanged={() => setSelected((current) => { const next = new Map(current); next.delete(r.id); return next; })} /></td>
                      {shownFields.map((fl) => (
                        <td key={fl.key} className={cn('max-w-56 truncate px-3 py-3', ['currency', 'number', 'percent', 'calculated'].includes(fl.type) && 'tabular-nums')}>
                          {fl.type === 'status_select' ? <EditableStatusCell currentVersionId={f.currentVersion?.id} field={fl} record={r} canEdit={canEditRecord(r)} disabled={records.isPlaceholderData} /> : displayValue(fl, r.data[fl.key], records.data?.relationLabels)}
                        </td>
                      ))}
                      <td className="px-3 py-3 text-xs">
                        <span className="mx-auto block max-w-48 truncate font-medium text-ink" title={r.updatedByName || undefined}>{r.updatedByName || 'Sin cambios registrados'}</span>
                        {r.updatedAt && <time dateTime={r.updatedAt} className="mt-1 block whitespace-nowrap text-ink-muted">{formatDateTime(r.updatedAt)}</time>}
                      </td>
                      <td className="px-3 py-3 text-center">
                        {r.submittedAt ? <div className="mx-auto flex min-w-40 max-w-52 flex-col items-center gap-1">
                          <span className="max-w-full truncate text-xs font-medium text-ink" title={r.ownerName}>{r.ownerName}</span>
                          <time dateTime={r.submittedAt} className="text-xs whitespace-nowrap text-ink-muted">{formatDateTime(r.submittedAt)}</time>
                        </div> : <span className="text-xs text-ink-muted">Sin enviar</span>}
                      </td>
                      <td className="px-3 py-3 pr-5">
                        <div className="flex items-center justify-center gap-1">
                          <Link to={`/respuestas/${r.id}`} aria-label={`Ver respuesta ${r.folio}`} title="Ver respuesta" className="inline-flex size-9 items-center justify-center rounded-xl text-ink-muted hover:bg-brand-50 hover:text-brand-700"><Eye aria-hidden className="size-4" /></Link>
                          {canEditRecord(r) && <Link to={`/respuestas/${r.id}/editar`} aria-label={`Editar respuesta ${r.folio}`} title="Editar respuesta" className="inline-flex size-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100"><Pencil aria-hidden className="size-4" /></Link>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Celular: tarjetas */}
            <ul className="divide-y divide-line border-t border-line md:hidden">
              {items.map((r) => (
                <li key={r.id} className="flex gap-3 px-4 py-3">
                  <input
                    type="checkbox"
                    className="mt-1 size-5 accent-brand-600"
                    aria-label={`Seleccionar ${r.folio}`}
                    checked={selected.has(r.id)}
                    onChange={(e) => {
                      const next = new Map(selected);
                      if (e.target.checked) next.set(r.id, r.version);
                      else next.delete(r.id);
                      setSelected(next);
                    }}
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/respuestas/${r.id}`} className="font-semibold text-brand-700 hover:underline">{r.folio}</Link>
                      <RecordStatusSelect record={r} canManage={canManageStatus} disabled={records.isPlaceholderData} onChanged={() => setSelected((current) => { const next = new Map(current); next.delete(r.id); return next; })} />
                    </div>
                    <Link to={`/respuestas/${r.id}`} className="block min-w-0">
                      
                      {shownFields.slice(0, 2).filter((fl) => fl.type !== 'status_select').map((fl) => <p key={fl.key} className="truncate text-xs text-ink-muted">{fl.label}: {displayValue(fl, r.data[fl.key], records.data?.relationLabels)}</p>)}
                      <p className="mt-1 text-xs text-ink-muted">Revisión: {r.updatedByName || 'Sin cambios registrados'}</p>
                    </Link>
                    {shownFields.slice(0, 2).filter((fl) => fl.type === 'status_select').map((fl) => <div key={fl.key} className="space-y-1"><p className="text-xs text-ink-muted">{fl.label}</p><EditableStatusCell currentVersionId={f.currentVersion?.id} field={fl} record={r} canEdit={canEditRecord(r)} disabled={records.isPlaceholderData} /></div>)}
                    <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line pt-2">
                      <div className="min-w-0 text-xs">
                        <p className="text-ink-muted">Usuario</p>
                        {r.submittedAt ? <><p className="truncate font-medium text-ink">{r.ownerName}</p><time dateTime={r.submittedAt} className="text-ink-muted">{formatDateTime(r.submittedAt)}</time></> : <p className="text-ink-muted">Sin enviar</p>}
                      </div>
                      {canEditRecord(r) && <Link to={`/respuestas/${r.id}/editar`} aria-label={`Editar respuesta ${r.folio}`} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-700 hover:bg-brand-100"><Pencil aria-hidden className="size-3.5" />Editar respuesta</Link>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination page={page} pageSize={PAGE_SIZE} total={records.data?.total ?? 0} onChange={(p) => setParam('pagina', String(p))} noun="respuestas" />
          </>
        )}
      </Card>

      {/* Filtros por campo */}
      <Dialog open={panel === 'filters'} onClose={() => setPanel(null)} title="Filtros por campo" size="lg" footer={<><Button variant="secondary" onClick={() => setFilters([])}>Quitar todos</Button><Button onClick={() => setPanel(null)}>Listo</Button></>}>
        <div className="space-y-3">
          {filters.length === 0 && <p className="text-sm text-ink-muted">Sin filtros. Agrega uno para buscar por el valor de un campo.</p>}
          {filters.map((fr, i) => {
            const fl = visibleFields.find((x) => x.key === fr.field);
            return (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
                <Select aria-label="Campo" value={fr.field} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, field: e.target.value, value: '' } : x)))}>
                  {visibleFields.filter((x) => !['file', 'calculated'].includes(x.type) || x.type === 'calculated').map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </Select>
                <Select aria-label="Operador" value={fr.op} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, op: e.target.value as FilterRow['op'] } : x)))}>
                  {(Object.keys(OP_LABELS) as FilterRow['op'][]).map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
                </Select>
                {fl?.options ? (
                  <Select aria-label="Valor" value={fr.value} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}>
                    <option value="">Selecciona…</option>
                    {fl.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                ) : fl?.type === 'date' || fl?.type === 'time' ? (
                  <DateTimePicker kind={fl.type} aria-label="Valor" value={fr.value} onValueChange={(value) => setFilters(filters.map((x, j) => j === i ? { ...x, value } : x))} />
                ) : (
                  <Input aria-label="Valor" type="text" value={fr.value} maxLength={200} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                )}
                <Button variant="ghost" size="icon" aria-label="Quitar filtro" onClick={() => setFilters(filters.filter((_, j) => j !== i))}><Trash2 aria-hidden className="size-4" /></Button>
              </div>
            );
          })}
          {filters.length < 10 && visibleFields.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => setFilters([...filters, { field: visibleFields[0]!.key, op: 'eq', value: '' }])}>Agregar filtro</Button>
          )}
        </div>
      </Dialog>

      {/* Columnas */}
      <Dialog open={panel === 'columns'} onClose={() => setPanel(null)} title="Columnas visibles" footer={<Button onClick={() => setPanel(null)}>Listo</Button>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {visibleFields.map((fl) => (
            <Checkbox
              key={fl.key}
              label={fl.label}
              checked={activeColumns.includes(fl.key)}
              onChange={(e) => setColumns(e.target.checked ? [...activeColumns, fl.key] : activeColumns.filter((k) => k !== fl.key))}
            />
          ))}
        </div>
        {hidden.size > 0 && <p className="mt-4 text-xs text-ink-muted">{hidden.size} campo(s) sensible(s) no disponibles por tus permisos.</p>}
      </Dialog>

      {/* Exportar */}
      <Dialog open={panel === 'export'} onClose={() => setPanel(null)} title="Exportar respuestas" description="Solo se incluyen los registros y campos que tienes permitido ver.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Button variant="success" size="lg" onClick={() => doExport('xlsx', 'filtered')} icon={<FileSpreadsheet aria-hidden className="size-5 text-success-700" />}>Excel (filtros actuales)</Button>
          <Button variant="secondary" size="lg" onClick={() => doExport('pdf', 'filtered')} icon={<FileText aria-hidden className="size-5 text-danger-600" />}>PDF (filtros actuales)</Button>
          <Button variant="success" size="lg" onClick={() => doExport('xlsx', 'all')} icon={<FileSpreadsheet aria-hidden className="size-5 text-success-700" />}>Excel (todo)</Button>
          {selected.size > 0 && <Button variant="secondary" size="lg" onClick={() => doExport('pdf', 'selected')} icon={<FileText aria-hidden className="size-5 text-danger-600" />}>PDF ({selected.size} seleccionadas)</Button>}
        </div>
        <p className="mt-4 text-xs text-ink-muted">Excel de hasta 5 000 filas se descarga al momento; de 5 001 a 50 000 se genera en segundo plano y te avisamos en Exportaciones. PDF: hasta 2 000 filas.</p>
      </Dialog>

      <SaveViewDialog open={panel === 'view'} onClose={() => setPanel(null)} onSave={(n) => saveView.mutate(n)} loading={saveView.isPending} views={views.data ?? []} onDelete={(id) => deleteView.mutate(id)} />

      <ReasonDialog
        open={bulk === 'approve'}
        onClose={() => setBulk(null)}
        onConfirm={(c) => bulkMutation.mutate({ action: 'approve', comment: c })}
        loading={bulkMutation.isPending}
        title={`Aprobar ${selected.size} respuesta(s)`}
        description="Solo se aprobarán aquellas en las que te corresponde el paso actual. Las demás se reportarán."
        confirmLabel="Aprobar"
      />
      <ReasonDialog
        open={bulk === 'delete'}
        onClose={() => setBulk(null)}
        onConfirm={(c) => bulkMutation.mutate({ action: 'delete', comment: c })}
        loading={bulkMutation.isPending}
        title={`Eliminar ${selected.size} respuesta(s)`}
        description="Se eliminan de forma lógica: quedan en el historial y se pueden restaurar."
        confirmLabel="Eliminar"
        tone="danger"
        required
        label="Motivo"
      />
    </>
  );
}

function SaveViewDialog({ open, onClose, onSave, loading, views, onDelete }: { open: boolean; onClose: () => void; onSave: (name: string) => void; loading: boolean; views: SavedView[]; onDelete: (id: string) => void }) {
  const [name, setName] = useState('');
  return (
    <Dialog open={open} onClose={onClose} title="Vistas guardadas" description="Guarda columnas, filtros, orden y estado para usarlos después. Solo tú las ves." footer={<><Button variant="secondary" onClick={onClose}>Cerrar</Button><Button onClick={() => onSave(name)} loading={loading} disabled={!name.trim()}>Guardar vista actual</Button></>}>
      <Field label="Nombre de la vista">{(p) => <Input {...p} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Pendientes de Finanzas" />}</Field>
      {views.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
          {views.map((v) => (
            <li key={v.id} className="flex items-center justify-between px-3 py-2 text-sm">
              {v.name}
              <Button variant="danger" size="sm" aria-label={`Eliminar vista ${v.name}`} onClick={() => onDelete(v.id)} icon={<Trash2 aria-hidden className="size-4" />} />
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
