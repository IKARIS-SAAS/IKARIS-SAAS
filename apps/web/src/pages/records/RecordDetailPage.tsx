import { can as hasPermission, evaluateCondition } from '@ikaris/shared';
import { MaintenanceWorkspace } from '../../components/maintenance/MaintenanceWorkspace.tsx';
import { StatusFieldBadge } from '../../components/forms/StatusField.tsx';
import { AttachmentGallery } from '../../components/forms/AttachmentGallery.tsx';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Ban, Check, CheckCircle2, Circle, CircleDot, FileDown, MessageSquare, Pencil, RotateCcw, Send, Trash2, Undo2, XCircle, UserRound, Clock3, CalendarDays, ClipboardList, Paperclip, Type, AlignLeft, Hash, Banknote, Percent, Mail, Phone, ListChecks, List, ToggleLeft, Link2, Rows3, Calculator, type LucideIcon } from 'lucide-react';
import type { FormField, RecordAction, RecordDetail, RecordStep } from '@ikaris/shared';
import { RecordStatusSelect } from '../../components/records/RecordStatusSelect.tsx';
import { ReasonDialog } from '../../components/records/ReasonDialog.tsx';
import { ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Avatar } from '../../components/ui/Avatar.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../components/ui/Card.tsx';
import { Tabs } from '../../components/ui/Tabs.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompany, useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, apiDownload, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { formatDateTime } from '../../lib/format.ts';
import { displayValue } from '../../lib/records.ts';

type Transition = 'approve' | 'reject' | 'return' | 'cancel' | 'delete' | 'restore';
const DIALOGS: Record<Transition, { title: string; label: string; required: boolean; tone: 'primary' | 'danger'; description: string }> = {
  approve: { title: 'Aprobar', label: 'Aprobar', required: false, tone: 'primary', description: 'Se registrará tu aprobación en este paso.' },
  reject: { title: 'Rechazar solicitud', label: 'Rechazar', required: true, tone: 'danger', description: 'La solicitud termina como rechazada. No se puede reenviar.' },
  return: { title: 'Devolver para corrección', label: 'Devolver', required: true, tone: 'primary', description: 'La persona podrá corregir y reenviar; la revisión empezará de nuevo.' },
  cancel: { title: 'Cancelar solicitud', label: 'Cancelar solicitud', required: true, tone: 'danger', description: 'La solicitud dejará de estar en trámite.' },
  delete: { title: 'Eliminar registro', label: 'Eliminar', required: true, tone: 'danger', description: 'Se elimina de forma lógica: queda en auditoría y se puede restaurar.' },
  restore: { title: 'Restaurar registro', label: 'Restaurar', required: false, tone: 'primary', description: 'El registro volverá a estar visible con su estado anterior.' },
};

export function RecordDetailPage() {
  const { recordId = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { context } = useCompany();
  // Permiso asignable desde Roles y permisos; la API y la BD lo vuelven a comprobar.
  const canManageStatus = hasPermission(context?.permissions, 'responses.change_status', 'company');
  const key = useCompanyKey('record', recordId);
  const record = useQuery({ queryKey: key, queryFn: () => api<RecordDetail>(`/records/${recordId}`) });
  const [tab, setTab] = useState<'taller' | 'data' | 'history' | 'comments' | 'files' | null>(null);
  const [dialog, setDialog] = useState<Transition | null>(null);
  const [comment, setComment] = useState('');

  const transition = useMutation({
    mutationFn: ({ action, comment }: { action: Transition; comment: string }) =>
      api(`/records/${recordId}/transition`, { method: 'POST', body: { action, version: record.data!.version, comment: comment || null } }),
    onSuccess: (_d, v) => {
      toast.success({ approve: 'Aprobado', reject: 'Solicitud rechazada', return: 'Devuelta para corrección', cancel: 'Solicitud cancelada', delete: 'Registro eliminado', restore: 'Registro restaurado' }[v.action]);
      setDialog(null);
      qc.invalidateQueries({ queryKey: ['company'] });
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      record.refetch();
    },
  });
  const addComment = useMutation({
    mutationFn: () => api(`/records/${recordId}/comments`, { method: 'POST', body: { body: comment } }),
    onSuccess: () => {
      setComment('');
      record.refetch();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (record.isLoading) return <LoadingState label="Cargando registro…" />;
  if (record.error) return <ErrorState error={record.error} onRetry={() => record.refetch()} />;
  const r = record.data!;
  const can = (a: RecordAction) => r.actions.includes(a);
  const fileNames = Object.fromEntries(r.files.map((f) => [f.id, f.fileName]));
  const isMaintenance = r.form.kind === 'maintenance';
  const activeTab = tab ?? (isMaintenance ? 'taller' : 'data');


  return (
    <>
      <Link to={`/formularios/${r.form.id}/respuestas`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden className="size-4" /> {r.form.name}
      </Link>
      <Card className="mb-5 overflow-hidden">
      <div aria-hidden className="h-1.5 bg-iris" />
      <div className="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-brand-700 uppercase">{r.form.code} · versión {r.formVersion.version}{r.revision > 1 ? ` · revisión ${r.revision}` : ''}</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight sm:text-[2rem]">{r.folio}</h1>
            <RecordStatusSelect record={r} canManage={canManageStatus} />
          </div>
          <p className="mt-1.5 text-sm text-ink-muted">{r.form.name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('approve') && <Button variant="aqua" onClick={() => setDialog('approve')} icon={<Check aria-hidden className="size-4" />}>Aprobar</Button>}
          {can('return') && <Button variant="secondary" onClick={() => setDialog('return')} icon={<Undo2 aria-hidden className="size-4" />}>Devolver</Button>}
          {can('reject') && <Button variant="secondary" onClick={() => setDialog('reject')} icon={<XCircle aria-hidden className="size-4 text-danger-600" />}>Rechazar</Button>}
          {can('edit') && (
            <Button variant="secondary" onClick={() => navigate(`/respuestas/${r.id}/editar`)} icon={can('submit') ? <Send aria-hidden className="size-4" /> : <Pencil aria-hidden className="size-4" />}>
              {can('submit') ? (r.status === 'returned' ? 'Corregir y reenviar' : 'Continuar captura') : 'Editar'}
            </Button>
          )}
          {can('export') && (
            isMaintenance
              ? <Button variant="secondary" onClick={() => apiDownload(`/maintenance/records/${r.id}/pdf`, { fallbackName: `${r.folio}-taller.pdf` }).catch((e) => toast.error(errorMessage(e)))} icon={<FileDown aria-hidden className="size-4" />}>PDF del reporte</Button>
              : <Button variant="secondary" onClick={() => apiDownload(`/records/${r.id}/pdf`, { fallbackName: `${r.folio}.pdf` }).catch((e) => toast.error(errorMessage(e)))} icon={<FileDown aria-hidden className="size-4" />}>PDF</Button>
          )}
          {can('cancel') && <Button variant="ghost" onClick={() => setDialog('cancel')} icon={<Ban aria-hidden className="size-4" />}>Cancelar</Button>}
          {can('delete') && <Button variant="danger" onClick={() => setDialog('delete')} icon={<Trash2 aria-hidden className="size-4" />}>Eliminar</Button>}
          {can('restore') && <Button variant="secondary" onClick={() => setDialog('restore')} icon={<RotateCcw aria-hidden className="size-4" />}>Restaurar</Button>}
        </div>
      </div>
      <div className="grid gap-4 border-t border-line bg-surface-muted/30 p-5 sm:grid-cols-3 sm:px-6">
        <SummaryItem icon={UserRound} label="Solicitante" value={r.owner.name} detail={r.department?.name ?? 'Sin departamento'} />
        <SummaryItem icon={Send} label="Enviada por" value={r.submittedAt ? r.owner.name : 'Sin enviar'} detail={r.submittedAt ? formatDateTime(r.submittedAt) : 'La respuesta todavía no se ha enviado'} />
        <SummaryItem icon={Clock3} label="Última modificación" value={r.updatedBy || r.createdBy || r.owner.name} detail={formatDateTime(r.updatedAt)} />
      </div>
      </Card>

      {r.deletedAt && <Alert tone="danger" className="mb-4" title="Registro eliminado">{`Eliminado ${formatDateTime(r.deletedAt)}. Motivo: ${r.deleteReason ?? 'sin motivo'}`}</Alert>}
      {r.hiddenKeys.length > 0 && <Alert tone="info" className="mb-4">{r.hiddenKeys.length} campo(s) sensible(s) no se muestran por tus permisos.</Alert>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <Tabs label="Información del registro" value={activeTab} onChange={setTab} className="mb-4" items={[...(isMaintenance ? [{ id: 'taller' as const, label: 'Taller' }] : []), { id: 'data', label: 'Datos' }, { id: 'history', label: 'Historial', count: r.events.length }, { id: 'comments', label: 'Comentarios', count: r.comments.length }, { id: 'files', label: 'Archivos', count: r.files.length }]} />

          {activeTab === 'taller' && isMaintenance && <MaintenanceWorkspace record={r} />}

          {activeTab === 'data' && (
            <div className="space-y-5">
              {r.formVersion.schema.sections.filter((s) => evaluateCondition(s.visibleIf, r.data)).map((s) => (
                <Card key={s.id} className="overflow-hidden">
                  <div className="flex items-start gap-3 border-b border-line bg-surface px-4 py-4 sm:px-5">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><ClipboardList className="size-4" /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-base font-semibold text-ink">{s.title}</h2>
                      {s.description && <p className="mt-1 text-xs leading-relaxed text-ink-muted">{s.description}</p>}
                      <p className="mt-1 text-xs text-ink-muted">{s.fields.filter((field) => answered(r.data[field.key])).length} de {s.fields.length} campos con respuesta</p>
                    </div>
                  </div>
                  <dl className="grid gap-3 bg-canvas/35 p-4 sm:grid-cols-2 sm:p-5">
                    {s.fields.map((f) => <DataItem key={f.key} field={f} value={r.data[f.key]} labels={r.relationLabels} files={r.files} fileNames={fileNames} />)}
                  </dl>
                </Card>
              ))}
            </div>
          )}

          {activeTab === 'history' && (
            <Card className="overflow-hidden">
              <CardHeader title="Actividad del registro" description="Envíos, modificaciones y decisiones, de lo más reciente a lo más antiguo." />
              <ol className="space-y-4 px-5 pb-5 sm:px-6">
                {r.events.length === 0 && <li className="py-4 text-sm text-ink-muted">Sin actividad registrada.</li>}
                {[...r.events].reverse().map((event) => (
                  <li key={event.id} className="flex gap-3">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full border border-brand-100 bg-brand-50 text-brand-600"><Clock3 className="size-4" /></span>
                    <div className="min-w-0 flex-1 rounded-xl border border-line p-3 sm:p-4">
                      <p className="text-sm font-semibold text-ink">{event.summary}</p>
                      <p className="mt-1 text-xs text-ink-muted">{event.actorName} · {formatDateTime(event.createdAt)}</p>
                      {event.comment && <p className="mt-3 whitespace-pre-wrap break-words rounded-lg border-l-2 border-brand-300 bg-brand-50/50 px-3 py-2 text-sm text-ink-soft">{event.comment}</p>}
                      {(event.changes?.campos?.length ?? 0) > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{event.changes!.campos!.map((key) => <span key={key} className="rounded-full bg-surface-muted px-2 py-1 text-[11px] text-ink-muted">{r.formVersion.schema.sections.flatMap((section) => section.fields).find((field) => field.key === key)?.label ?? 'Campo restringido'}</span>)}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {activeTab === 'comments' && (
            <Card className="overflow-hidden">
              <CardHeader title="Conversación" description="Comentarios relacionados con esta respuesta." />
              {can('comment') && <form className="mx-5 mb-5 rounded-xl border border-brand-100 bg-brand-50/30 p-3 sm:mx-6" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) addComment.mutate(); }}>
                <label htmlFor="nuevo-comentario" className="mb-2 block text-xs font-semibold text-ink-soft">Nuevo comentario</label>
                <Textarea id="nuevo-comentario" rows={3} maxLength={2000} placeholder="Escribe un comentario para dar seguimiento…" value={comment} onChange={(e) => setComment(e.target.value)} />
                <div className="mt-2 flex justify-end"><Button type="submit" loading={addComment.isPending} disabled={!comment.trim()} icon={<MessageSquare aria-hidden className="size-4" />}>Comentar</Button></div>
              </form>}
              <ul className="space-y-4 px-5 pb-5 sm:px-6">
                {r.comments.length === 0 && <li className="rounded-xl bg-surface-muted/50 p-5 text-center text-sm text-ink-muted">Todavía no hay comentarios.</li>}
                {[...r.comments].reverse().map((c) => <li key={c.id} className="flex gap-3">
                  <Avatar name={c.authorName} size="sm" />
                  <div className="min-w-0 flex-1 rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-1"><p className="text-xs font-semibold text-ink">{c.authorName}</p><time dateTime={c.createdAt} className="text-[11px] text-ink-muted">{formatDateTime(c.createdAt)}</time></div>
                    <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-ink-soft">{c.body}</p>
                  </div>
                </li>)}
              </ul>
            </Card>
          )}

          {activeTab === 'files' && <Card className="overflow-hidden">
            <CardHeader title="Archivos de la respuesta" description="Pulsa una tarjeta para abrir su vista previa." />
            <div className="px-5 pb-5 sm:px-6">{r.files.length ? <AttachmentGallery files={r.files} /> : <p className="rounded-xl bg-surface-muted/50 p-6 text-center text-sm text-ink-muted">Esta respuesta no tiene archivos adjuntos.</p>}</div>
          </Card>}

        </div>

        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <CardHeader title="Seguimiento" description={r.status === 'in_review' && r.steps.length ? `${r.steps.filter((step) => step.state === 'approved').length} de ${r.steps.length} pasos aprobados` : r.status === 'in_review' ? 'Pendiente de revisión administrativa' : 'Sin pasos de revisión activos'} />
            {r.status === 'in_review' && r.steps.length > 0 && <div className="mx-5 mb-4 h-1.5 overflow-hidden rounded-full bg-brand-50 sm:mx-6" role="progressbar" aria-label="Pasos aprobados" aria-valuemin={0} aria-valuemax={r.steps.length} aria-valuenow={r.steps.filter((step) => step.state === 'approved').length}><div className="h-full rounded-full bg-iris" style={{ width: `${r.steps.filter((step) => step.state === 'approved').length / r.steps.length * 100}%` }} /></div>}
            <ol className="space-y-3 px-5 pb-5 sm:px-6">{r.steps.map((step) => <StepItem key={step.id} step={step} active={r.status === 'in_review'} />)}</ol>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Información del registro" />
            <dl className="space-y-4 px-5 pb-5 text-sm sm:px-6">
              <div><dt className="text-xs text-ink-muted">Creó</dt><dd className="mt-1 font-medium">{r.createdBy || r.owner.name}</dd><dd className="mt-0.5 text-xs text-ink-muted">{formatDateTime(r.createdAt)}</dd></div>
              <div className="flex justify-between gap-2 border-t border-line pt-3"><dt className="text-xs text-ink-muted">Versión del formulario</dt><dd className="text-xs font-medium">{r.formVersion.version}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-xs text-ink-muted">Revisión de la respuesta</dt><dd className="text-xs font-medium">{r.revision}</dd></div>
              {r.decidedAt && <div className="border-t border-line pt-3"><dt className="text-xs text-ink-muted">Última resolución</dt><dd className="mt-1 text-xs font-medium">{formatDateTime(r.decidedAt)}</dd></div>}
            </dl>
          </Card>
        </aside>
      </div>

      {dialog && (
        <ReasonDialog
          open
          onClose={() => setDialog(null)}
          onConfirm={(c) => transition.mutate({ action: dialog, comment: c })}
          loading={transition.isPending}
          title={`${DIALOGS[dialog].title} · ${r.folio}`}
          description={DIALOGS[dialog].description}
          confirmLabel={DIALOGS[dialog].label}
          required={DIALOGS[dialog].required}
          tone={DIALOGS[dialog].tone}
          label={DIALOGS[dialog].required ? 'Motivo' : 'Comentario'}
        />
      )}
    </>
  );
}

function SummaryItem({ icon: Icon, label, value, detail }: { icon: LucideIcon; label: string; value: string; detail: string }) {
  return <div className="flex min-w-0 items-start gap-3">
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-brand-500"><Icon className="size-4" /></span>
    <div className="min-w-0"><p className="text-[11px] font-medium text-ink-muted">{label}</p><p className="mt-1 break-words text-sm font-semibold text-ink">{value}</p><p className="mt-1 text-xs leading-relaxed text-ink-muted">{detail}</p></div>
  </div>;
}
function answered(value: unknown) { return value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0); }
const FIELD_ICONS: Partial<Record<FormField['type'], LucideIcon>> = { text: Type, textarea: AlignLeft, number: Hash, currency: Banknote, percent: Percent, date: CalendarDays, time: Clock3, email: Mail, phone: Phone, select: List, status_select: CircleDot, multiselect: ListChecks, checkbox: ToggleLeft, file: Paperclip, relation: Link2, group: Rows3, calculated: Calculator };
function DataItem({ field, value, labels, files, fileNames }: {
  field: FormField; value: unknown; labels: Record<string, string>; files: RecordDetail['files']; fileNames: Record<string, string>;
}) {
  const Icon = FIELD_ICONS[field.type] ?? Type;
  const wide = ['textarea', 'multiselect', 'file', 'group'].includes(field.type);
  const hasAnswer = answered(value);
  return <div className={cn('min-w-0 rounded-xl border border-line/80 bg-surface p-4', wide && 'sm:col-span-2', !hasAnswer && 'border-dashed bg-surface/60')}>
    <dt className="flex items-center gap-2 text-xs font-medium text-ink-muted"><Icon aria-hidden className="size-3.5 shrink-0 text-brand-400" /><span className="break-words">{field.label}</span></dt>
    <dd className="mt-2 min-w-0 break-words text-sm leading-relaxed text-ink">
      {!hasAnswer ? <span className="text-ink-muted/70">Sin respuesta</span> : field.type === 'group' ? <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-center text-sm [&_td]:text-center [&_th]:text-center"><caption className="sr-only">{field.label}</caption>
          <thead className="bg-surface-muted text-center text-xs text-ink-muted"><tr><th scope="col" className="px-3 py-2">#</th>{(field.fields ?? []).map((sub) => <th key={sub.key} scope="col" className="px-3 py-2 font-medium">{sub.label}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{(value as Record<string, unknown>[]).map((row, index) => <tr key={index} className="hover:bg-surface-muted/40"><td className="px-3 py-2 text-xs text-ink-muted">{index + 1}</td>{(field.fields ?? []).map((sub) => <td key={sub.key} className={cn('px-3 py-2', ['currency', 'number', 'calculated'].includes(sub.type) && 'text-right tabular-nums')}>{sub.type === 'status_select' ? <StatusFieldBadge field={sub} value={row[sub.key]} /> : displayValue(sub, row[sub.key], labels, fileNames)}</td>)}</tr>)}</tbody>
        </table>
      </div> : field.type === 'file' ? <AttachmentGallery files={files.filter((file) => (value as string[]).includes(file.id))} />
      : field.type === 'status_select' ? <StatusFieldBadge field={field} value={value} />
      : field.type === 'select' || field.type === 'multiselect' ? <span className="flex flex-wrap gap-1.5">{(Array.isArray(value) ? value : [value]).map((option) => <span key={String(option)} className="rounded-lg border border-brand-100 bg-brand-50/70 px-2.5 py-1 text-xs font-medium text-brand-800">{field.options?.find((item) => item.value === option)?.label ?? String(option)}</span>)}</span>
      : field.type === 'checkbox' ? <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium', value ? 'bg-success-50 text-success-700' : 'bg-surface-muted text-ink-muted')}>{value ? <CheckCircle2 aria-hidden className="size-3.5" /> : <Circle aria-hidden className="size-3.5" />}{value ? 'Sí' : 'No'}</span>
      : <span className={cn('whitespace-pre-wrap', ['number', 'percent', 'currency', 'calculated'].includes(field.type) && 'font-semibold tabular-nums', field.type === 'currency' && 'text-lg text-brand-800')}>{field.type === 'time' && typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? `${Number(value.slice(0, 2)) % 12 || 12}:${value.slice(3, 5)} ${Number(value.slice(0, 2)) >= 12 ? 'p. m.' : 'a. m.'}` : displayValue(field, value, labels, fileNames)}</span>}
    </dd>
  </div>;
}

function StepItem({ step, active }: { step: RecordStep; active: boolean }) {
  const icon = {
    approved: <CheckCircle2 aria-hidden className="size-5 text-success-700" />,
    rejected: <XCircle aria-hidden className="size-5 text-danger-600" />,
    returned: <Undo2 aria-hidden className="size-5 text-warning-700" />,
    current: <CircleDot aria-hidden className="size-5 text-brand-600" />,
    pending: <Circle aria-hidden className="size-5 text-ink-muted" />,
  }[step.state];
  const label = { approved: 'Aprobado', rejected: 'Rechazado', returned: 'Devuelto', current: 'En espera', pending: active ? 'Pendiente' : 'Sin resolución individual' }[step.state];
  const overdue = step.state === 'current' && step.dueAt && new Date(step.dueAt) < new Date();
  return (
    <li className={cn("flex gap-3 rounded-xl border p-3", step.state === 'current' ? 'border-brand-100 bg-brand-50/50' : 'border-line bg-surface')}>
      {icon}
      <div className="min-w-0 flex-1">
        <p className="font-medium">{step.name} <span className="text-xs font-normal text-ink-muted">· {label}</span></p>
        <p className="text-xs text-ink-muted">{step.approverLabel}</p>
        {step.state === 'current' && step.assignees && <p className="mt-0.5 text-xs">Pueden aprobar: {step.assignees.length ? step.assignees.join(', ') : 'nadie disponible (revisa la configuración)'}</p>}
        {step.decidedBy && <p className="mt-0.5 text-xs">{step.decidedBy} · {step.decidedAt ? formatDateTime(step.decidedAt) : ''}</p>}
        {step.comment && <p className="mt-1 rounded-lg bg-surface-muted px-2 py-1 text-xs">«{step.comment}»</p>}
        {step.state === 'current' && step.dueAt && <p className={cn('mt-0.5 text-xs', overdue ? 'font-semibold text-danger-700' : 'text-ink-muted')}>{overdue ? 'Vencido desde' : 'Vence'} {formatDateTime(step.dueAt)}</p>}
      </div>
    </li>
  );
}
