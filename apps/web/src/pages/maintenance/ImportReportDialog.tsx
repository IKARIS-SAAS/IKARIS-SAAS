import { useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Info } from 'lucide-react';
import { buildImportDraft, REPORT_TYPES, systemLabel, type FleetUnit, type FormListItem, type ImportPreview } from '@ikaris/shared';
import { money } from '../../components/maintenance/InterventionsPanel.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Select } from '../../components/ui/Field.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';

type Preview = ImportPreview & { unitMatch: FleetUnit | null; relayUnitMatch: FleetUnit | null };
const MAX_BYTES = 1024 * 1024;

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.readAsDataURL(file);
  });
}

/**
 * Importa UN reporte de fallas en Excel (formato del taller) como BORRADOR.
 * 1) El servidor lee el archivo y devuelve una vista previa (no guarda nada).
 * 2) La persona confirma cada dato ambiguo (sin respuestas preseleccionadas).
 * 3) Se crea el borrador con sus trabajos; se revisa y envía desde la captura.
 * La hoja «Ejemplo» se ignora siempre (datos ficticios).
 */
export function ImportReportDialog({ forms, onClose }: { forms: FormListItem[]; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [workshopTypes, setWorkshopTypes] = useState<Record<number, 'internal' | 'external'>>({});
  const [formId, setFormId] = useState(forms[0]?.id ?? '');
  const [missing, setMissing] = useState<string[]>([]);

  const read = useMutation({
    mutationFn: async (f: File) => {
      if (!/\.xlsx$/i.test(f.name)) throw new ApiError('invalid', 'Solo archivos .xlsx', 422);
      if (f.size > MAX_BYTES) throw new ApiError('invalid', 'El archivo supera 1 MB', 422);
      const base64 = await toBase64(f);
      const result = await api<Preview>('/maintenance/import/preview', { method: 'POST', body: { fileName: f.name, contentBase64: base64 } });
      return { result, name: f.name, base64 };
    },
    onSuccess: ({ result, name, base64 }) => {
      setFile({ name, base64 });
      setPreview(result);
      setDecisions({});
      setWorkshopTypes({});
      setMissing([]);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const draft = useMemo(
    () => (preview ? buildImportDraft(preview, decisions, { unitId: preview.unitMatch?.id ?? null, relayUnitId: preview.relayUnitMatch?.id ?? null }, workshopTypes) : null),
    [preview, decisions, workshopTypes],
  );
  const decisionIssues = preview?.issues.filter((i) => i.level === 'decision') ?? [];
  const pending = decisionIssues.filter((i) => !decisions[i.key]).map((i) => i.key);

  const confirm = useMutation({
    mutationFn: () =>
      api<{ id: string; folio: string }>('/maintenance/import/confirm', {
        method: 'POST',
        body: {
          fileName: file!.name,
          contentBase64: file!.base64,
          formId,
          data: draft!.data,
          interventions: draft!.interventions,
          decisions: decisionIssues.map((i) => ({ key: i.key, value: decisions[i.key] ?? '', label: i.options?.find((o) => o.value === decisions[i.key])?.label })),
        },
      }),
    onSuccess: (r) => {
      toast.success(`Borrador ${r.folio} creado. Revísalo y envíalo cuando esté completo.`);
      void qc.invalidateQueries({ queryKey: ['company'] });
      onClose();
      navigate(`/respuestas/${r.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details && Array.isArray((err.details as Record<string, unknown>).decisions)) setMissing((err.details as { decisions: string[] }).decisions);
      toast.error(errorMessage(err));
    },
  });

  const empty = Boolean(preview && !preview.header.unitNumber && !preview.header.reportDate && preview.rows.length === 0);
  const canConfirm = Boolean(preview && file && formId && draft && !empty && pending.length === 0 && draft.unresolvedRows.length === 0);
  const h = preview?.header;

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title="Importar reporte de fallas (Excel)"
      description="Se crea un borrador. Nada se guarda hasta que confirmes los datos dudosos."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          {preview && <Button onClick={() => confirm.mutate()} loading={confirm.isPending} disabled={!canConfirm}>Crear borrador</Button>}
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-3 rounded-xl border border-dashed border-line-strong p-4 sm:flex-row sm:items-center">
          <FileSpreadsheet aria-hidden className="size-8 shrink-0 text-brand-500" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">{file ? file.name : 'Elige el archivo .xlsx del reporte'}</p>
            <p className="text-xs text-ink-muted">Se lee la hoja «Reporte». Las hojas Ejemplo, Catalogo e Instrucciones se ignoran. Máximo 1 MB.</p>
          </div>
          <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read.mutate(f); e.target.value = ''; }} />
          <Button variant="secondary" loading={read.isPending} onClick={() => input.current?.click()}>{file ? 'Elegir otro' : 'Elegir archivo'}</Button>
        </div>

        {preview && h && draft && (
          <>
            {forms.length > 1 && (
              <Field label="Formulario de destino" required>
                {(p) => <Select {...p} value={formId} onChange={(e) => setFormId(e.target.value)}>{forms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}
              </Field>
            )}

            <section aria-labelledby="imp-header" className="rounded-xl border border-line p-4">
              <h3 id="imp-header" className="text-sm font-semibold">Datos del reporte</h3>
              <dl className="mt-2 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                <Item label="Unidad" value={h.unitNumber ? `${h.unitNumber}${preview.unitMatch ? ' · en catálogo' : ' · NO está en el catálogo'}` : null} warn={Boolean(h.unitNumber && !preview.unitMatch)} />
                <Item label="Placas" value={h.plates} />
                <Item label="Kilometraje" value={h.km === null ? null : h.km.toLocaleString('es-MX')} />
                <Item label="Fecha del reporte" value={h.reportDate} />
                <Item label="Fecha de reparación" value={h.repairDate} />
                <Item label="Tipo" value={h.reportTypes.map((t) => REPORT_TYPES.find((x) => x.value === t)?.label ?? t).join(', ') || null} />
                <Item label="Chofer" value={h.driver} />
                <Item label="Folio en papel" value={preview.originalFolio} />
                <Item label="Gastos (V-F, V-C, V-T, GEN.)" value={h.expensesPresent ? 'Incluidos' : 'El archivo no tiene esa sección'} warn={!h.expensesPresent} />
              </dl>
              {h.unitNumber && !preview.unitMatch && <p className="mt-2 text-xs text-warning-700">La unidad se dejará vacía en el borrador. Puedes darla de alta en Taller › Unidades y elegirla al revisar.</p>}
            </section>

            {decisionIssues.length > 0 && (
              <section aria-labelledby="imp-dec" className="space-y-3 rounded-xl border border-warning-700/25 bg-warning-50/40 p-4">
                <h3 id="imp-dec" className="flex items-center gap-2 text-sm font-semibold text-warning-700"><AlertTriangle aria-hidden className="size-4" />Confirma estos datos ({decisionIssues.length - pending.length} de {decisionIssues.length})</h3>
                {decisionIssues.map((i) => (
                  <Field key={i.key} label={i.message} required error={missing.includes(i.key) && !decisions[i.key] ? 'Elige una opción' : undefined}>
                    {(p) => (
                      <Select {...p} value={decisions[i.key] ?? ''} onChange={(e) => setDecisions((cur) => ({ ...cur, [i.key]: e.target.value }))}>
                        <option value="">Elige una opción…</option>
                        {i.options?.map((o) => <option key={o.value} value={o.value}>{o.label}{i.suggested === o.value ? ' (coincide con el texto escrito)' : ''}</option>)}
                      </Select>
                    )}
                  </Field>
                ))}
              </section>
            )}

            <section aria-labelledby="imp-rows">
              <h3 id="imp-rows" className="mb-2 text-sm font-semibold">Trabajos que se crearán ({draft.interventions.length})</h3>
              <ol className="space-y-2">
                {preview.rows.map((r) => {
                  const chosen = decisions[`sistema_${r.sourceRow}`] || r.suggested;
                  return (
                    <li key={r.sourceRow} className={cn('rounded-xl border p-3 text-sm', chosen ? 'border-line' : 'border-danger-600/40 bg-danger-50/40')}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="font-medium">
                          Fila {r.sourceRow}{r.continuationRows.length ? ` (+ ${r.continuationRows.join(', ')})` : ''} · {chosen ? systemLabel(chosen) : 'Sistema sin confirmar'}
                          <span className="ml-1 text-xs font-normal text-ink-muted">original: {r.code ?? '—'}{r.systemText ? ` «${r.systemText}»` : ''}</span>
                        </p>
                        <p className={cn('tabular-nums', r.cost === null ? 'text-warning-700' : 'font-semibold')}>{r.cost === null ? 'Costo pendiente' : money(r.cost)}</p>
                      </div>
                      {r.failure && <p className="mt-1 text-ink-soft"><span className="text-xs text-ink-muted">Falla: </span>{r.failure}</p>}
                      {r.solution && <p className="mt-0.5 whitespace-pre-wrap text-ink-soft"><span className="text-xs text-ink-muted">Solución: </span>{r.solution}</p>}
                      {r.workshop && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-ink-muted">Taller «{r.workshop}»:</span>
                          <select aria-label={`Tipo de taller de la fila ${r.sourceRow}`} className="h-8 rounded-lg border border-line-strong bg-surface px-2" value={workshopTypes[r.sourceRow] ?? 'internal'} onChange={(e) => setWorkshopTypes((cur) => ({ ...cur, [r.sourceRow]: e.target.value as 'internal' | 'external' }))}>
                            <option value="internal">Interno</option>
                            <option value="external">Externo (proveedor)</option>
                          </select>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-2 text-xs text-ink-muted">La mano de obra no viene separada en el Excel: se conserva el texto como «Solución» y la mano de obra queda por describir en cada trabajo.</p>
            </section>

            {preview.issues.some((i) => i.level !== 'decision') && (
              <section aria-labelledby="imp-notes" className="rounded-xl border border-line p-4">
                <h3 id="imp-notes" className="text-sm font-semibold">Observaciones de la lectura</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {preview.issues.filter((i) => i.level !== 'decision').map((i) => (
                    <li key={i.key} className="flex items-start gap-2">
                      {i.level === 'warning' ? <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-700" /> : <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-500" />}
                      <span>{i.message}</span>
                    </li>
                  ))}
                  {preview.ignoredSheets.map((s) => (
                    <li key={s.name} className="flex items-start gap-2 text-ink-muted"><CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />Hoja «{s.name}» ignorada: {s.reason}</li>
                  ))}
                </ul>
              </section>
            )}
            {!canConfirm && <p role="status" className="text-sm text-warning-700">{empty ? 'La hoja «Reporte» está vacía: el archivo solo trae la plantilla. No hay nada que importar.' : pending.length ? `Faltan ${pending.length} confirmación(es).` : draft.unresolvedRows.length ? `Hay filas sin sistema: ${draft.unresolvedRows.join(', ')}.` : !formId ? 'Elige el formulario de destino.' : ''}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Item({ label, value, warn }: { label: string; value: string | null; warn?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={cn('break-words', warn ? 'text-warning-700' : value ? 'text-ink' : 'text-ink-muted/70')}>{value ?? 'Sin dato'}</dd>
    </div>
  );
}
