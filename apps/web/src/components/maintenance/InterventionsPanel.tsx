import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Hammer, Loader2, Paperclip, Pencil, Plus, Trash2, Wrench } from 'lucide-react';
import {
  ALLOWED_MIME_TYPES,
  MAINTENANCE_SYSTEMS,
  MAX_FILE_BYTES,
  interventionCost,
  interventionInputSchema,
  systemById,
  type FormField,
  type InterventionInput,
  type InterventionRow,
} from '@ikaris/shared';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { supabase } from '../../lib/supabase.ts';
import { AttachmentGallery } from '../forms/AttachmentGallery.tsx';
import { FieldControl } from '../forms/FieldInput.tsx';
import { ReasonDialog } from '../records/ReasonDialog.tsx';
import { Button } from '../ui/Button.tsx';
import { Card, CardHeader } from '../ui/Card.tsx';
import { DateTimePicker } from '../ui/DateTimePicker.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field, Input, Select } from '../ui/Field.tsx';
import { Textarea } from '../ui/Textarea.tsx';
import { useToast } from '../ui/Toast.tsx';

export interface InterventionList {
  canAdd: boolean;
  items: InterventionRow[];
}

const mxn = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const money = (n: number | null | undefined) => (n === null || n === undefined ? 'Pendiente' : mxn.format(n));

export function useInterventions(recordId: string | null | undefined) {
  return useQuery({
    queryKey: useCompanyKey('interventions', recordId ?? ''),
    queryFn: () => api<InterventionList>(`/maintenance/records/${recordId}/interventions`),
    enabled: Boolean(recordId),
  });
}

/** Fallas y trabajos del expediente: uno por sistema atendido, con autor y fecha. */
export function InterventionsPanel({ recordId, onChanged }: { recordId: string; onChanged?: () => void }) {
  const list = useInterventions(recordId);
  const qc = useQueryClient();
  const key = useCompanyKey('interventions', recordId);
  const toast = useToast();
  const [editing, setEditing] = useState<InterventionRow | 'new' | null>(null);
  const [removing, setRemoving] = useState<InterventionRow | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    onChanged?.();
  };
  const remove = useMutation({
    mutationFn: ({ item, reason }: { item: InterventionRow; reason: string }) =>
      api(`/maintenance/interventions/${item.id}/remove`, { method: 'POST', body: { version: item.version, reason } }),
    onSuccess: () => {
      toast.success('Trabajo quitado. Queda registrado en el historial.');
      setRemoving(null);
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const items = list.data?.items ?? [];
  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Fallas y trabajos"
        description="Cada trabajo indica el sistema, qué falló, qué se hizo, la mano de obra, quién lo hizo y cuánto costó."
        actions={list.data?.canAdd && <Button size="sm" onClick={() => setEditing('new')} icon={<Plus aria-hidden className="size-4" />}>Agregar trabajo</Button>}
      />
      <div className="space-y-3 px-5 pt-4 pb-5 sm:px-6">
        {list.isLoading && <p className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 aria-hidden className="size-4 animate-spin" />Cargando trabajos…</p>}
        {list.error && <p role="alert" className="text-sm text-danger-700">{errorMessage(list.error)} <button type="button" className="underline" onClick={() => void list.refetch()}>Reintentar</button></p>}
        {!list.isLoading && !list.error && items.length === 0 && (
          <div className="rounded-xl border border-dashed border-line-strong p-5 text-center text-sm text-ink-muted">
            <Wrench aria-hidden className="mx-auto mb-2 size-5 text-brand-400" />
            Todavía no hay fallas ni trabajos registrados.{list.data?.canAdd ? ' Agrega el primero.' : ''}
          </div>
        )}
        {items.map((item) => (
          <InterventionCard key={item.id} recordId={recordId} item={item} onEdit={() => setEditing(item)} onRemove={() => setRemoving(item)} onFilesChanged={refresh} />
        ))}
      </div>
      {editing && (
        <InterventionDialog
          recordId={recordId}
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      {removing && (
        <ReasonDialog
          open
          onClose={() => setRemoving(null)}
          onConfirm={(reason) => remove.mutate({ item: removing, reason })}
          loading={remove.isPending}
          title={`Quitar trabajo ${removing.seq}`}
          description="El trabajo deja de contar en totales y reportes. Queda en el historial con tu nombre y el motivo."
          confirmLabel="Quitar"
          required
          tone="danger"
          label="Motivo"
        />
      )}
    </Card>
  );
}

function InterventionCard({ recordId, item, onEdit, onRemove, onFilesChanged }: { recordId: string; item: InterventionRow; onEdit: () => void; onRemove: () => void; onFilesChanged: () => void }) {
  const system = systemById(item.systemId);
  const cost = interventionCost(item);
  return (
    <article className="rounded-xl border border-line bg-surface p-4" aria-labelledby={`int-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wider text-brand-700 uppercase">Trabajo {item.seq}{system ? ` · Catálogo ${system.catalogNo}` : ''}</p>
          <h3 id={`int-${item.id}`} className="mt-0.5 text-base font-semibold break-words text-ink">{system?.label ?? item.systemId}</h3>
          {(item.sourceCode || item.sourceText) && <p className="mt-0.5 text-xs text-ink-muted">En el archivo original: {[item.sourceCode && `núm. ${item.sourceCode}`, item.sourceText].filter(Boolean).join(' · ')}</p>}
        </div>
        <div className="text-right">
          <p className={cn('text-base font-semibold tabular-nums', cost === null ? 'text-warning-700' : 'text-brand-800')}>{cost === null ? 'Costo pendiente' : money(cost)}</p>
          {item.partsAmount !== null && item.laborAmount !== null && <p className="text-xs text-ink-muted">Refacciones {money(item.partsAmount)} · Mano de obra {money(item.laborAmount)}</p>}
        </div>
      </div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <Text label="Falla reportada" value={item.failureDescription} />
        <Text label="Diagnóstico" value={item.diagnosis} />
        <Text label="Solución aplicada" value={item.solution} />
        <div className="min-w-0 rounded-lg border border-brand-100 bg-brand-50/40 p-3">
          <dt className="flex items-center gap-1.5 text-xs font-semibold text-brand-800"><Hammer aria-hidden className="size-3.5" />Mano de obra</dt>
          <dd className={cn('mt-1 whitespace-pre-wrap break-words', item.laborDescription ? 'text-ink' : 'text-warning-700')}>{item.laborDescription ?? 'Sin describir'}</dd>
        </div>
        <Text label="Responsable" value={item.responsibleName} />
        <Text label="Taller" value={item.workshopType === 'external' ? `Externo · ${item.workshopName ?? ''}` : `Interno${item.workshopName ? ` · ${item.workshopName}` : ''}`} />
        {(item.startedOn || item.finishedOn) && <Text label="Fechas" value={`${item.startedOn ? `Inicio ${formatDate(`${item.startedOn}T12:00:00`)}` : ''}${item.startedOn && item.finishedOn ? ' · ' : ''}${item.finishedOn ? `Término ${formatDate(`${item.finishedOn}T12:00:00`)}` : ''}`} />}
      </dl>
      {item.files.length > 0 && <div className="mt-3"><AttachmentGallery files={item.files} onRemove={item.canEdit ? async (id) => { await api(`/files/${id}`, { method: 'DELETE' }); onFilesChanged(); } : undefined} /></div>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <p className="text-xs text-ink-muted">Registró {item.createdByName} · {formatDateTime(item.createdAt)}{item.updatedByName && item.updatedAt !== item.createdAt ? ` · Modificó ${item.updatedByName} ${formatDateTime(item.updatedAt)}` : ''}</p>
        {item.canEdit && (
          <div className="flex flex-wrap gap-1.5">
            <EvidenceUpload recordId={recordId} interventionId={item.id} onUploaded={onFilesChanged} />
            <Button size="sm" variant="secondary" onClick={onEdit} icon={<Pencil aria-hidden className="size-3.5" />}>Editar</Button>
            <Button size="sm" variant="ghost" onClick={onRemove} icon={<Trash2 aria-hidden className="size-3.5 text-danger-600" />}>Quitar</Button>
          </div>
        )}
      </div>
    </article>
  );
}

function Text({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className={cn('mt-1 whitespace-pre-wrap break-words', value ? 'text-ink' : 'text-ink-muted/70')}>{value || 'Sin capturar'}</dd>
    </div>
  );
}

/** Fotos o documentos del trabajo: mismo bucket privado y mismas reglas que los adjuntos del formulario. */
function EvidenceUpload({ recordId, interventionId, onUploaded }: { recordId: string; interventionId: string; onUploaded: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of [...files].slice(0, 10)) {
        if (!file.size || file.size > MAX_FILE_BYTES) { toast.error(`«${file.name}»: el archivo debe pesar entre 1 byte y 25 MB`); continue; }
        if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) { toast.error(`«${file.name}»: tipo de archivo no permitido`); continue; }
        const meta = { fileName: file.name, mimeType: file.type, size: file.size };
        const base = `/maintenance/records/${recordId}/interventions/${interventionId}/files`;
        const signed = await api<{ path: string; token: string }>(`${base}/upload-url`, { method: 'POST', body: meta });
        const { error } = await supabase.storage.from('record-files').uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type });
        if (error) throw new Error(`No se pudo subir «${file.name}». Intenta de nuevo`);
        await api(base, { method: 'POST', body: { ...meta, path: signed.path } });
      }
      onUploaded();
    } catch (err) {
      toast.error(err instanceof ApiError ? errorMessage(err) : err instanceof Error ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }
  return (
    <>
      <input ref={input} type="file" multiple accept={ALLOWED_MIME_TYPES.join(',')} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void upload(e.target.files)} />
      <Button size="sm" variant="secondary" loading={busy} onClick={() => input.current?.click()} icon={<Paperclip aria-hidden className="size-3.5" />}>Evidencia</Button>
    </>
  );
}

type CostMode = 'single' | 'split';
interface Draft {
  systemId: string;
  failureDescription: string;
  diagnosis: string;
  solution: string;
  laborDescription: string;
  responsibleMemberId: string | null;
  responsibleName: string;
  workshopType: 'internal' | 'external';
  workshopName: string;
  startedOn: string;
  finishedOn: string;
  costMode: CostMode;
  costAmount: string;
  partsAmount: string;
  laborAmount: string;
}

function toDraft(item: InterventionRow | null): Draft {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  return {
    systemId: item?.systemId ?? '',
    failureDescription: s(item?.failureDescription),
    diagnosis: s(item?.diagnosis),
    solution: s(item?.solution),
    laborDescription: s(item?.laborDescription),
    responsibleMemberId: item?.responsibleMemberId ?? null,
    // El nombre que devuelve la API para un responsable del catálogo no se reenvía como texto libre.
    responsibleName: item?.responsibleMemberId ? '' : s(item?.responsibleName),
    workshopType: item?.workshopType ?? 'internal',
    workshopName: s(item?.workshopName),
    startedOn: s(item?.startedOn),
    finishedOn: s(item?.finishedOn),
    costMode: item && item.partsAmount !== null && item.laborAmount !== null ? 'split' : 'single',
    costAmount: s(item?.costAmount),
    partsAmount: s(item?.partsAmount),
    laborAmount: s(item?.laborAmount),
  };
}

function toInput(d: Draft): InterventionInput {
  const n = (v: string) => (v.trim() === '' ? null : v.trim());
  return {
    systemId: d.systemId,
    failureDescription: n(d.failureDescription),
    diagnosis: n(d.diagnosis),
    solution: n(d.solution),
    laborDescription: n(d.laborDescription),
    responsibleMemberId: d.responsibleMemberId,
    responsibleName: n(d.responsibleName),
    workshopType: d.workshopType,
    workshopName: n(d.workshopName),
    startedOn: n(d.startedOn),
    finishedOn: n(d.finishedOn),
    costAmount: d.costMode === 'single' ? n(d.costAmount) : null,
    partsAmount: d.costMode === 'split' ? n(d.partsAmount) : null,
    laborAmount: d.costMode === 'split' ? n(d.laborAmount) : null,
  };
}

const RESPONSIBLE_FIELD: FormField = { key: 'responsable', type: 'relation', label: 'Responsable (persona de la empresa)', relation: { target: 'member' } };

function InterventionDialog({ recordId, item, onClose, onSaved }: { recordId: string; item: InterventionRow | null; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(item));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toast = useToast();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((cur) => ({ ...cur, [k]: v }));
  const save = useMutation({
    mutationFn: (body: InterventionInput) =>
      item
        ? api(`/maintenance/records/${recordId}/interventions/${item.id}`, { method: 'PUT', body: { ...body, version: item.version } })
        : api(`/maintenance/records/${recordId}/interventions`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(item ? 'Trabajo actualizado' : 'Trabajo registrado');
      onSaved();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details) setErrors(Object.fromEntries(Object.entries(err.details).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v)])));
      toast.error(errorMessage(err));
    },
  });

  function submit() {
    const input = toInput(d);
    const parsed = interventionInputSchema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const k = String(issue.path[0] ?? 'general');
        if (!next[k]) next[k] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    save.mutate(input);
  }

  const splitTotal = d.costMode === 'split' && d.partsAmount !== '' && d.laborAmount !== '' ? Math.round((Number(d.partsAmount) + Number(d.laborAmount)) * 100) / 100 : null;
  const general = errors.general ?? errors[''];

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={item ? `Editar trabajo ${item.seq}` : 'Agregar falla o trabajo'}
      description="Describe por separado la falla, la solución y la mano de obra. Un costo vacío queda como pendiente, no como cero."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending}>{item ? 'Guardar cambios' : 'Registrar trabajo'}</Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        {general && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{general}</p>}
        <Field label="Sistema o tipo de trabajo" required error={errors.systemId}>
          {(p) => (
            <Select {...p} value={d.systemId} onChange={(e) => set('systemId', e.target.value)}>
              <option value="">Selecciona…</option>
              {MAINTENANCE_SYSTEMS.map((s) => <option key={s.id} value={s.id}>{s.catalogNo}. {s.label}</option>)}
            </Select>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Falla reportada" error={errors.failureDescription}>
            {(p) => <Textarea {...p} rows={3} maxLength={3000} value={d.failureDescription} onChange={(e) => set('failureDescription', e.target.value)} />}
          </Field>
          <Field label="Diagnóstico" error={errors.diagnosis}>
            {(p) => <Textarea {...p} rows={3} maxLength={3000} value={d.diagnosis} onChange={(e) => set('diagnosis', e.target.value)} />}
          </Field>
          <Field label="Solución aplicada" error={errors.solution}>
            {(p) => <Textarea {...p} rows={3} maxLength={3000} value={d.solution} onChange={(e) => set('solution', e.target.value)} />}
          </Field>
          <Field label="Mano de obra (qué trabajo se realizó)" hint="Ejemplo: SE REALIZÓ SERVICIO DE LIMPIEZA AL RADIADOR" error={errors.laborDescription}>
            {(p) => <Textarea {...p} rows={3} maxLength={5000} value={d.laborDescription} onChange={(e) => set('laborDescription', e.target.value)} />}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={RESPONSIBLE_FIELD.label} error={errors.responsibleMemberId}>
            {({ id, describedBy, invalid }) => (
              <FieldControl
                field={RESPONSIBLE_FIELD}
                value={d.responsibleMemberId}
                onChange={(v) => set('responsibleMemberId', typeof v === 'string' && v ? v : null)}
                id={id}
                describedBy={describedBy}
                invalid={invalid}
                relationLabels={item?.responsibleMemberId && item.responsibleName ? { [item.responsibleMemberId]: item.responsibleName } : {}}
              />
            )}
          </Field>
          <Field label="O nombre del responsable" hint="Para personal sin usuario o de un proveedor." error={errors.responsibleName}>
            {(p) => <Input {...p} maxLength={120} value={d.responsibleName} onChange={(e) => set('responsibleName', e.target.value)} />}
          </Field>
        </div>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Taller</legend>
          <Field label="Taller" error={errors.workshopType}>
            {(p) => (
              <Select {...p} value={d.workshopType} onChange={(e) => set('workshopType', e.target.value as Draft['workshopType'])}>
                <option value="internal">Interno</option>
                <option value="external">Externo (proveedor)</option>
              </Select>
            )}
          </Field>
          <Field label={d.workshopType === 'external' ? 'Nombre del taller externo' : 'Área o taller interno'} required={d.workshopType === 'external'} error={errors.workshopName}>
            {(p) => <Input {...p} maxLength={160} value={d.workshopName} onChange={(e) => set('workshopName', e.target.value)} />}
          </Field>
          <Field label="Inicio del trabajo" error={errors.startedOn}>
            {(p) => <DateTimePicker id={p.id} aria-describedby={p.describedBy} invalid={p.invalid} kind="date" value={d.startedOn} onValueChange={(v) => set('startedOn', v || '')} />}
          </Field>
          <Field label="Término del trabajo" error={errors.finishedOn}>
            {(p) => <DateTimePicker id={p.id} aria-describedby={p.describedBy} invalid={p.invalid} kind="date" value={d.finishedOn} onValueChange={(v) => set('finishedOn', v || '')} />}
          </Field>
        </fieldset>
        <fieldset className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold text-ink-soft">Costo del trabajo</legend>
          <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Forma de capturar el costo">
            {([['single', 'Un solo importe'], ['split', 'Refacciones + mano de obra']] as const).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={d.costMode === v} onClick={() => set('costMode', v)} className={cn('rounded-full border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand-500', d.costMode === v ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-soft hover:bg-surface-muted')}>
                {label}
              </button>
            ))}
          </div>
          {d.costMode === 'single' ? (
            <Field label="Importe total" hint="Déjalo vacío si aún no se conoce." error={errors.costAmount}>
              {(p) => <MoneyInput {...p} value={d.costAmount} onChange={(v) => set('costAmount', v)} />}
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Refacciones" error={errors.partsAmount}>
                {(p) => <MoneyInput {...p} value={d.partsAmount} onChange={(v) => set('partsAmount', v)} />}
              </Field>
              <Field label="Mano de obra (importe)" error={errors.laborAmount}>
                {(p) => <MoneyInput {...p} value={d.laborAmount} onChange={(v) => set('laborAmount', v)} />}
              </Field>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-ink-soft">Total del trabajo</span>
                <output className="flex h-11 items-center rounded-xl border border-dashed border-brand-200 bg-brand-50/60 px-3.5 font-semibold text-brand-800">{splitTotal === null ? 'Captura ambos importes' : money(splitTotal)}</output>
              </div>
            </div>
          )}
        </fieldset>
      </form>
    </Dialog>
  );
}

function MoneyInput({ id, describedBy, invalid, value, onChange }: { id: string; describedBy?: string; invalid: boolean; value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-muted">$</span>
      <Input id={id} aria-describedby={describedBy} invalid={invalid} type="number" inputMode="decimal" min={0} step="0.01" className="pl-7" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
