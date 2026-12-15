import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, Save } from 'lucide-react';
import {
  maintenanceChecklist,
  maintenanceDays,
  maintenanceTotals,
  trackingKeys,
  validateRecordData,
  visibleSectionFields,
  type RecordData,
  type RecordDetail,
} from '@ikaris/shared';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { fieldErrorsFromApi } from '../../lib/records.ts';
import { FieldControl } from '../forms/FieldInput.tsx';
import { Button } from '../ui/Button.tsx';
import { Card, CardHeader } from '../ui/Card.tsx';
import { Field } from '../ui/Field.tsx';
import { useToast } from '../ui/Toast.tsx';
import { InterventionsPanel, money, useInterventions } from './InterventionsPanel.tsx';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Paneles del expediente de taller dentro del detalle del registro. */
export function MaintenanceWorkspace({ record }: { record: RecordDetail }) {
  const qc = useQueryClient();
  const recordKey = useCompanyKey('record', record.id);
  const interventions = useInterventions(record.id);
  const canWork = record.actions.includes('edit') || Boolean(interventions.data?.canAdd);
  return (
    <div className="space-y-5">
      <MaintenanceSummary data={record.data} interventions={interventions.data?.items ?? []} loading={interventions.isLoading} />
      <InterventionsPanel recordId={record.id} onChanged={() => void qc.invalidateQueries({ queryKey: recordKey })} />
      <TrackingPanel record={record} canEdit={canWork && !record.deletedAt && !['cancelled', 'rejected'].includes(record.status)} />
    </div>
  );
}

export function MaintenanceSummary({ data, interventions, loading }: { data: RecordData; interventions: Parameters<typeof maintenanceTotals>[1] & Parameters<typeof maintenanceChecklist>[1]; loading?: boolean }) {
  const totals = maintenanceTotals(data, interventions);
  const days = maintenanceDays(data, today());
  const checklist = maintenanceChecklist(data, interventions);
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Resumen del reporte" description="Cada trabajo cuenta una vez; los gastos del formato se suman aparte. Lo pendiente no se toma como cero." />
      <div className="grid gap-3 px-5 pt-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <Metric label="Reparación" value={loading ? '…' : money(totals.repairTotal)} detail={totals.repairPending ? `${totals.repairPending} trabajo(s) sin costo` : `${totals.interventions} trabajo(s)`} warn={totals.repairPending > 0} />
        <Metric label="Gastos (V-F, V-C, V-T, GEN.)" value={money(totals.expensesTotal)} detail={totals.expensesMissing ? `${totals.expensesMissing} de 4 sin capturar` : 'Completos'} warn={totals.expensesMissing > 0} />
        <Metric label={totals.complete ? 'Total' : 'Total parcial'} value={loading ? '…' : money(totals.grandTotal)} detail={totals.complete ? 'Sin pendientes' : 'Incompleto: faltan importes'} warn={!totals.complete} strong />
        <Metric
          label="Días en reparación"
          value={days.daysInRepair !== null ? String(days.daysInRepair) : days.daysOpen !== null ? `${days.daysOpen} abiertos` : 'Sin fechas'}
          detail={days.daysInShop !== null ? `${days.daysInShop} día(s) en taller desde el ingreso` : 'Fecha de reparación − fecha del reporte'}
        />
      </div>
      <div className="px-5 pt-4 pb-5 sm:px-6">
        <h3 className="text-sm font-semibold text-ink">{checklist.missing.length ? `Falta para cerrar (${checklist.missing.length})` : 'Reporte completo'}</h3>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {checklist.items.map((i) => (
            <li key={i.key} className={cn('flex items-start gap-2 text-sm', i.done ? 'text-ink-soft' : 'text-ink')}>
              {i.done ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-700" /> : <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-700" />}
              <span>{i.label}<span className="sr-only">{i.done ? ': listo' : ': pendiente'}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Metric({ label, value, detail, warn, strong }: { label: string; value: string; detail: string; warn?: boolean; strong?: boolean }) {
  return (
    <div className={cn('min-w-0 rounded-xl border p-3', strong ? 'border-brand-200 bg-brand-50/50' : 'border-line bg-surface')}>
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className={cn('mt-1 text-lg font-semibold tabular-nums break-words', strong ? 'text-brand-800' : 'text-ink')}>{value}</p>
      <p className={cn('mt-0.5 text-xs', warn ? 'text-warning-700' : 'text-ink-muted')}>{detail}</p>
    </div>
  );
}

/**
 * Seguimiento: estado de la reparación, fechas, gastos y conformidad.
 * Se actualiza después de enviar SIN reiniciar la aprobación (la API valida
 * con el mismo motor y la base de datos solo acepta campos de seguimiento).
 */
function TrackingPanel({ record, canEdit }: { record: RecordDetail; canEdit: boolean }) {
  const schema = record.formVersion.schema;
  const qc = useQueryClient();
  const toast = useToast();
  const recordKey = useCompanyKey('record', record.id);
  const [values, setValues] = useState<RecordData>(record.data);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => setValues(record.data), [record.data]);
  const keys = useMemo(() => new Set(trackingKeys(schema)), [schema]);
  const fields = visibleSectionFields(schema, values).filter((f) => keys.has(f.key) && f.type !== 'calculated' && f.type !== 'file' && f.type !== 'group');
  const changed = fields.filter((f) => JSON.stringify(values[f.key] ?? null) !== JSON.stringify(record.data[f.key] ?? null)).map((f) => f.key);

  const save = useMutation({
    mutationFn: () => api(`/maintenance/records/${record.id}/tracking`, { method: 'PATCH', body: { version: record.version, values: Object.fromEntries(changed.map((k) => [k, values[k] ?? null])) } }),
    onSuccess: () => {
      toast.success('Seguimiento actualizado');
      setErrors({});
      void qc.invalidateQueries({ queryKey: recordKey });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details) setErrors(fieldErrorsFromApi(err.details));
      toast.error(errorMessage(err));
    },
  });

  if (!fields.length || !canEdit) return null;
  const check = () => {
    const mode = ['draft', 'returned'].includes(record.status) ? 'draft' : 'submit';
    const result = validateRecordData(schema, values, mode);
    const relevant = Object.fromEntries(Object.entries(result.errors).filter(([k]) => keys.has(k)));
    setErrors(relevant);
    if (Object.keys(relevant).length) { toast.error('Revisa los campos marcados'); return; }
    save.mutate();
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader title="Seguimiento del taller" description="Cambiar estos datos no reinicia la aprobación. Cada cambio queda en el historial." />
      <form className="grid gap-4 px-5 pt-4 pb-5 sm:grid-cols-2 sm:px-6" onSubmit={(e) => { e.preventDefault(); check(); }} noValidate>
        {fields.map((f) => (
          <Field key={f.key} label={f.label} hint={f.help} error={errors[f.key]} className={cn(f.type === 'textarea' && 'sm:col-span-2')}>
            {({ id, describedBy, invalid }) => (
              <FieldControl field={f} value={values[f.key]} onChange={(v) => setValues((cur) => ({ ...cur, [f.key]: v }))} id={id} describedBy={describedBy} invalid={invalid} relationLabels={record.relationLabels} disabled={save.isPending} />
            )}
          </Field>
        ))}
        <div className="flex items-center justify-end gap-3 sm:col-span-2">
          <p className="text-xs text-ink-muted" aria-live="polite">{changed.length ? `${changed.length} cambio(s) sin guardar` : 'Sin cambios'}</p>
          <Button type="submit" loading={save.isPending} disabled={!changed.length} icon={<Save aria-hidden className="size-4" />}>Guardar seguimiento</Button>
        </div>
      </form>
    </Card>
  );
}
