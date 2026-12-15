import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Save, Send, Wrench } from 'lucide-react';
import { createRecordDefaults, validateRecordData, type FormDetail, type FormSchema, type RecordData, type RecordDetail } from '@ikaris/shared';
import { FormRenderer } from '../../components/forms/FormRenderer.tsx';
import { InterventionsPanel } from '../../components/maintenance/InterventionsPanel.tsx';
import { Card } from '../../components/ui/Card.tsx';
import type { FileInfo } from '../../components/forms/FileField.tsx';
import { ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { ConfirmDialog } from '../../components/ui/Dialog.tsx';
import { DepartmentMark, departmentCardStyle } from '../../components/ui/DepartmentIdentity.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { fieldErrorsFromApi } from '../../lib/records.ts';

interface SaveResult {
  id: string;
  folio: string;
  status: string;
  version: number;
}

/**
 * Captura: nueva respuesta (/formularios/:formId/responder) o edición
 * (/respuestas/:recordId/editar). Los datos se validan aquí para guiar al
 * usuario y se vuelven a validar en la API antes de guardar.
 */
export function CapturePage() {
  const { formId, recordId: routeRecordId } = useParams();
  const isNew = Boolean(formId);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();

  const form = useQuery({ queryKey: useCompanyKey('form', formId ?? ''), queryFn: () => api<FormDetail>(`/forms/${formId}`), enabled: isNew });
  const record = useQuery({ queryKey: useCompanyKey('record', routeRecordId ?? ''), queryFn: () => api<RecordDetail>(`/records/${routeRecordId}`), enabled: !isNew, staleTime: 0 });

  const [data, setData] = useState<RecordData>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, FileInfo>>({});
  const [saved, setSaved] = useState<{ id: string; version: number; folio: string; status: string } | null>(null);
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const loaded = useRef(false);
  const savedRef = useRef<SaveResult | null>(null);
  const createInFlight = useRef<Promise<SaveResult> | null>(null);
  const uploadsRef = useRef(0);
  const [uploads, setUploads] = useState(0);

  useEffect(() => {
    if (record.data && !loaded.current) {
      loaded.current = true;
      setData(record.data.data);
      setFiles(Object.fromEntries(record.data.files.map((f) => [f.id, f])));
      savedRef.current = { id: record.data.id, version: record.data.version, folio: record.data.folio, status: record.data.status };
      setSaved(savedRef.current);
    }
  }, [record.data]);

  useEffect(() => {
    const schema = form.data?.currentVersion?.schema;
    if (isNew && schema && !loaded.current) {
      loaded.current = true;
      setData(createRecordDefaults(schema));
    }
  }, [isNew, form.data]);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !busy && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const schema: FormSchema | undefined = isNew ? form.data?.currentVersion?.schema : record.data?.formVersion.schema;
  const formName = isNew ? form.data?.name : record.data?.form.name;
  const realFormId = isNew ? formId! : record.data?.form.id;
  const status = saved?.status ?? 'draft';
  const isOwner = isNew || record.data?.actions.includes('submit');
  const canSubmit = isNew || (record.data?.actions.includes('submit') ?? false);
  const editingSubmitted = !isNew && !['draft', 'returned'].includes(status);
  const isMaintenance = (isNew ? form.data?.kind : record.data?.form.kind) === 'maintenance';
  const [preparing, setPreparing] = useState(false);

  async function persist(submit: boolean): Promise<SaveResult> {
    const current = savedRef.current;
    const result = current
      ? await api<SaveResult>(`/records/${current.id}`, { method: 'PUT', body: { data, submit, version: current.version } })
      : await api<SaveResult>(`/forms/${realFormId}/records`, { method: 'POST', body: { data, submit } });
    savedRef.current = result;
    setSaved(result);
    return result;
  }

  async function save(submit: boolean) {
    if (!schema || busy) return;
    if (uploadsRef.current > 0) { toast.info('Espera a que terminen las operaciones de archivos'); return; }
    if (submit || editingSubmitted) {
      const check = validateRecordData(schema, data, 'submit');
      if (!check.ok) {
        setErrors(check.errors);
        toast.error('Revisa los campos marcados');
        document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        return;
      }
    }
    setBusy(submit ? 'submit' : 'draft');
    setErrors({});
    try {
      const r = await persist(submit);
      setDirty(false);
      qc.invalidateQueries({ queryKey: ['company'] });
      if (submit) {
        toast.success(r.status === 'approved' ? `${r.folio} enviada y aprobada automáticamente` : `${r.folio} enviada a revisión`);
        navigate(`/respuestas/${r.id}`, { replace: true });
      } else if (editingSubmitted || (!isNew && !canSubmit)) {
        toast.success('Cambios guardados');
        navigate(`/respuestas/${r.id}`, { replace: true });
      } else {
        toast.success(`Borrador ${r.folio} guardado`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(fieldErrorsFromApi(err.details));
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
      setConfirmSubmit(false);
    }
  }

  /** Para adjuntar archivos el registro debe existir: guarda el borrador primero. */
  async function ensureRecordId(): Promise<string> {
    if (savedRef.current) return savedRef.current.id;
    if (!createInFlight.current) {
      createInFlight.current = persist(false)
        .then((result) => { toast.info(`Se guardó el borrador ${result.folio} para poder adjuntar archivos`); return result; })
        .finally(() => { createInFlight.current = null; });
    }
    return (await createInFlight.current).id;
  }

  function onUploadStateChange(active: boolean) {
    uploadsRef.current = Math.max(0, uploadsRef.current + (active ? 1 : -1));
    setUploads(uploadsRef.current);
    if (active) setDirty(true);
  }

  const loading = isNew ? form.isLoading : record.isLoading;
  const error = isNew ? form.error : record.error;
  if (loading) return <LoadingState label="Cargando formulario…" />;
  if (error) return <ErrorState error={error} onRetry={() => (isNew ? form.refetch() : record.refetch())} />;
  if (!schema) return <ErrorState error={new ApiError('invalid', 'El formulario no tiene una versión publicada', 422)} />;
  if (isNew && form.data && !form.data.rights.respond) return <ErrorState error={new ApiError('forbidden', 'No tienes permiso para responder este formulario', 403)} />;
  if (!isNew && record.data && !record.data.actions.includes('edit')) return <ErrorState error={new ApiError('forbidden', 'No puedes editar este registro en su estado actual', 403)} />;

  return (
    <div className="mx-auto max-w-3xl pb-28">
      <Link to={saved && !isNew ? `/respuestas/${saved.id}` : '/formularios'} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden className="size-4" /> {saved && !isNew ? 'Volver al registro' : 'Formularios'}
      </Link>
      <div className={isNew && form.data?.department ? 'mb-5 rounded-2xl border p-5 [&>div]:mb-0' : undefined} style={isNew ? departmentCardStyle(form.data?.department?.color) : undefined}>
        {isNew && form.data?.department && <div className="mb-3 flex items-center gap-3"><DepartmentMark icon={form.data.department.icon} color={form.data.department.color} /><span className="text-sm font-medium">{form.data.department.name}</span></div>}
      <PageHeader eyebrow={saved ? `Folio ${saved.folio}` : 'Nueva respuesta'} title={formName ?? ''} description={isNew ? form.data?.description ?? undefined : undefined} actions={saved && <StatusBadge status={status} />} />
      </div>

      {status === 'returned' && <Alert tone="warning" className="mb-4" title="Devuelta para corrección">Revisa los comentarios en el historial, corrige y vuelve a enviar.</Alert>}
      {editingSubmitted && (
        <Alert tone="warning" className="mb-4" title="Estás editando una solicitud ya enviada">
          {status === 'approved' ? 'Si guardas cambios, la aprobación anterior quedará sin efecto y se iniciará una nueva revisión.' : status === 'in_review' ? 'Si guardas cambios, la revisión se reiniciará desde el primer paso.' : 'Los cambios quedarán registrados en el historial.'}
        </Alert>
      )}
      {!isNew && !canSubmit && !editingSubmitted && <Alert tone="info" className="mb-4" title="Edición con permiso del formulario">Los cambios quedarán registrados y se notificará al solicitante. El envío de la respuesta seguirá a cargo de su creador.</Alert>}
      {(record.data?.hiddenKeys.length ?? 0) > 0 && <Alert tone="info" className="mb-4">Algunos campos sensibles no se muestran por tus permisos; su valor se conserva sin cambios.</Alert>}

      <FormRenderer
        schema={schema}
        data={data}
        onChange={(d) => {
          setData(d);
          setDirty(true);
        }}
        errors={errors}
        relationLabels={record.data?.relationLabels}
        files={files}
        onFileAdded={(f) => setFiles((prev) => ({ ...prev, [f.id]: f }))}
        ensureRecordId={ensureRecordId}
        onUploadStateChange={onUploadStateChange}
        disabled={Boolean(busy)}
      />

      {isMaintenance && (
        <div className="mt-5">
          {saved ? (
            <InterventionsPanel recordId={saved.id} />
          ) : (
            <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:p-6">
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Wrench className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold">Fallas y trabajos</h2>
                <p className="text-sm text-ink-muted">Para registrar fallas, mano de obra y costos primero se guarda el borrador del reporte.</p>
              </div>
              <Button
                variant="secondary"
                loading={preparing}
                disabled={Boolean(busy) || uploads > 0}
                onClick={async () => {
                  setPreparing(true);
                  try { await ensureRecordId(); setDirty(false); } catch (err) { toast.error(errorMessage(err)); } finally { setPreparing(false); }
                }}
              >
                Guardar borrador y agregar trabajos
              </Button>
            </Card>
          )}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:pl-72">
        <div className="mx-auto flex max-w-3xl flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <p className="text-xs text-ink-muted sm:mr-auto" aria-live="polite">{uploads > 0 ? 'Procesando archivos…' : dirty ? 'Cambios sin guardar' : saved ? 'Todo guardado' : ''}</p>
          {editingSubmitted || (!isNew && !canSubmit) ? (
            <Button onClick={() => save(false)} loading={busy === 'draft'} disabled={uploads > 0} icon={<Save aria-hidden className="size-4" />}>Guardar cambios</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => save(false)} loading={busy === 'draft'} disabled={uploads > 0 || Boolean(busy) || (!dirty && Boolean(saved))} icon={<Save aria-hidden className="size-4" />}>Guardar borrador</Button>
              {isOwner && canSubmit && (
                <Button onClick={() => setConfirmSubmit(true)} loading={busy === 'submit'} disabled={uploads > 0 || Boolean(busy)} icon={<Send aria-hidden className="size-4" />}>
                  {status === 'returned' ? 'Reenviar' : 'Enviar'}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmSubmit}
        onClose={() => setConfirmSubmit(false)}
        onConfirm={() => save(true)}
        loading={busy === 'submit'}
        title={status === 'returned' ? 'Reenviar a revisión' : 'Enviar respuesta'}
        description="Después de enviarla no podrás modificarla, salvo que te la devuelvan para corrección."
        confirmLabel={status === 'returned' ? 'Reenviar' : 'Enviar'}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Tienes cambios sin guardar"
        description="Si sales ahora, perderás lo que capturaste desde el último guardado."
        confirmLabel="Salir sin guardar"
        tone="danger"
      />
    </div>
  );
}
