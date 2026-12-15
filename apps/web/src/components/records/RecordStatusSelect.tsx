import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Clock3, FilePenLine, RotateCcw, XCircle } from 'lucide-react';
import { RECORD_STATUS_LABELS, type RecordListItem, type RecordStatus } from '@ikaris/shared';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { StatusBadge } from '../ui/Badge.tsx';
import { CustomSelect } from '../ui/CustomSelect.tsx';
import { useToast } from '../ui/Toast.tsx';
import { ConfirmDialog } from '../ui/Dialog.tsx';
import { ReasonDialog } from './ReasonDialog.tsx';

const STATES: RecordStatus[] = ['in_review', 'approved', 'returned', 'rejected', 'draft', 'cancelled'];
const ICONS = { in_review: Clock3, approved: CheckCircle2, returned: RotateCcw, rejected: XCircle, draft: FilePenLine, cancelled: Ban };
const TONES: Record<RecordStatus, string> = {
  in_review: 'border-warning-700/20! bg-warning-50! text-warning-700!',
  approved: 'border-success-700/20! bg-success-50! text-success-700!',
  returned: 'border-brand-200! bg-brand-50! text-brand-700!',
  rejected: 'border-danger-600/20! bg-danger-50! text-danger-700!',
  draft: 'border-line! bg-surface-muted! text-ink-muted!',
  cancelled: 'border-line! bg-surface-muted! text-ink-muted!',
};
const DESCRIPTIONS: Record<RecordStatus, string> = {
  approved: 'La respuesta quedará aprobada y se cerrarán los pasos de revisión pendientes.',
  rejected: 'La respuesta quedará rechazada. El motivo se mostrará en su historial.',
  returned: 'La respuesta se devolverá para que su solicitante pueda corregirla y reenviarla.',
  draft: 'La respuesta volverá a borrador privado de su solicitante y puede dejar de aparecer en tu tabla. Se cerrará la revisión actual para que pueda editarse y enviarse otra vez.',
  in_review: 'Se iniciará una nueva revisión. Si hay pasos aplicables, comenzará por el primero; de lo contrario, quedará pendiente de revisión administrativa.',
  cancelled: 'Se cancelará la respuesta y se cerrará su revisión actual.',
};

/** Cambio administrativo explícito; la API y la BD comprueban el rol y la versión. */
export function RecordStatusSelect({ record, canManage, disabled, onChanged }: {
  record: Pick<RecordListItem, 'id' | 'folio' | 'status' | 'version' | 'deletedAt'>; canManage: boolean; disabled?: boolean; onChanged?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  // Captura la versión al elegir, para detectar cambios durante la confirmación.
  const [pending, setPending] = useState<{ status: RecordStatus; version: number } | null>(null);
  const requiresReason = pending !== null && ['returned', 'rejected', 'cancelled'].includes(pending.status);
  const mutation = useMutation({
    mutationFn: ({ status, version, comment }: { status: RecordStatus; version: number; comment: string }) =>
      api<{ id: string; status: RecordStatus; version: number }>(`/records/${record.id}/status`, { method: 'POST', body: { status, version, comment } }),
    onSuccess: (result) => {
      setPending(null);
      toast.success(`${record.folio}: ${RECORD_STATUS_LABELS[result.status]}`);
      onChanged?.();
      void qc.invalidateQueries({ queryKey: ['company'] });
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      if (error instanceof ApiError && error.status === 409) {
        setPending(null);
        void qc.invalidateQueries({ queryKey: ['company'] });
      }
    },
  });

  if (record.deletedAt) return <StatusBadge status="deleted" />;
  if (!canManage) return <StatusBadge status={record.status} />;

  return <>
    <CustomSelect
      aria-label={`Cambiar estado de ${record.folio}`}
      value={record.status}
      disabled={disabled || mutation.isPending}
      className={`h-9! min-w-40 rounded-full! px-3! text-xs! font-medium! shadow-none! ${TONES[record.status]}`}
      options={STATES.map((status) => {
        const Icon = ICONS[status];
        return { value: status, label: RECORD_STATUS_LABELS[status], icon: <Icon aria-hidden className="size-4" /> };
      })}
      onValueChange={(status) => {
        if (status !== record.status) setPending({ status: status as RecordStatus, version: record.version });
      }}
    />
    <ReasonDialog
      open={Boolean(pending) && requiresReason}
      onClose={() => { if (!mutation.isPending) setPending(null); }}
      onConfirm={(comment) => { if (pending) mutation.mutate({ ...pending, comment }); }}
      loading={mutation.isPending}
      title={`Cambiar estado · ${record.folio}`}
      description={pending ? `${DESCRIPTIONS[pending.status]} El cambio administrativo quedará registrado y se notificará al solicitante.` : undefined}
      confirmLabel={pending ? `Cambiar a ${RECORD_STATUS_LABELS[pending.status].toLowerCase()}` : 'Cambiar estado'}
      label="Motivo del cambio"
      required
      tone={pending?.status === 'rejected' || pending?.status === 'cancelled' ? 'danger' : 'primary'}
    />
    <ConfirmDialog
      open={Boolean(pending) && !requiresReason}
      onClose={() => { if (!mutation.isPending) setPending(null); }}
      onConfirm={() => { if (pending) mutation.mutate({ ...pending, comment: '' }); }}
      loading={mutation.isPending}
      title={`Cambiar estado · ${record.folio}`}
      description={pending ? `${DESCRIPTIONS[pending.status]} El cambio quedará registrado en el historial.` : ''}
      confirmLabel={pending ? `Cambiar a ${RECORD_STATUS_LABELS[pending.status].toLowerCase()}` : 'Cambiar estado'}
    />
  </>;
}
