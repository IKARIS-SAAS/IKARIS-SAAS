import type { CSSProperties, ComponentProps } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormField, RecordListItem } from '@ikaris/shared';
import { CustomSelect } from '../ui/CustomSelect.tsx';
import { useToast } from '../ui/Toast.tsx';
import { api, errorMessage } from '../../lib/api.ts';

export function statusFieldStyle(raw?: string): CSSProperties {
  const color = /^#[0-9a-f]{6}$/i.test(raw ?? '') ? raw! : '#6366f1';
  const rgb = [1, 3, 5].map((index) => Math.round(parseInt(color.slice(index, index + 2), 16) * 0.42));
  return { backgroundColor: `${color}18`, borderColor: `${color}50`, color: `rgb(${rgb.join(',')})` };
}
export function StatusFieldBadge({ field, value }: { field: FormField; value: unknown }) {
  const option = field.options?.find((item) => item.value === value);
  if (!option) return <span className="text-xs text-ink-muted">{value === undefined || value === null || value === '' ? 'Sin selección' : String(value)}</span>;
  return <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold" style={statusFieldStyle(option.color)}>
    <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: option.color || '#6366f1' }} />
    <span className="truncate">{option.label}</span>
  </span>;
}
interface Props extends Pick<ComponentProps<typeof CustomSelect>, 'id' | 'aria-label' | 'aria-describedby' | 'disabled' | 'invalid' | 'required' | 'className'> {
  field: FormField; value: unknown; onValueChange: (value: string | null) => void;
}
export function StatusFieldSelect({ field, value, onValueChange, invalid, className = '', ...props }: Props) {
  const selected = field.options?.find((option) => option.value === value);
  return <CustomSelect {...props} invalid={invalid} className={`rounded-full! font-medium! shadow-none! ${className}`}
    style={{ ...statusFieldStyle(selected?.color), ...(invalid ? { borderColor: '#d92d20' } : {}) }}
    value={value === null || value === undefined || value === '' ? 'none' : `value:${String(value)}`}
    onValueChange={(next) => onValueChange(next === 'none' ? null : next.slice(6))}
    options={[
      { value: 'none', label: props.required ? 'Selecciona un estado' : 'Sin selección', disabled: props.required },
      ...(field.options ?? []).map((option) => ({ value: `value:${option.value}`, label: option.label,
        icon: <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: option.color || '#6366f1' }} /> })),
    ]} />;
}

/** Guardado parcial real: la API mezcla y valida el registro completo en el servidor. */
export function EditableStatusCell({ field, record, canEdit, disabled, currentVersionId }: {
  field: FormField; record: RecordListItem; canEdit: boolean; disabled?: boolean; currentVersionId?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (value: string | null) => api(`/records/${record.id}/fields/${encodeURIComponent(field.key)}`, { method: 'PATCH', body: { value, version: record.version } }),
    onSuccess: () => { toast.success('Respuesta actualizada'); void qc.invalidateQueries({ queryKey: ['company'] }); },
    onError: (error) => { toast.error(errorMessage(error)); void qc.invalidateQueries({ queryKey: ['company'] }); },
  });
  if (!canEdit || (currentVersionId && record.formVersionId !== currentVersionId)) return <span title={canEdit ? 'Respuesta de una versión anterior: usa el lápiz para editar sus opciones originales.' : undefined}><StatusFieldBadge field={field} value={record.data[field.key]} /></span>;
  return <StatusFieldSelect field={field} value={record.data[field.key]} onValueChange={(next) => save.mutate(next)}
    disabled={disabled || save.isPending} required={field.required} aria-label={`${field.label} de ${record.folio}`} className="h-9! min-w-40 text-xs!" />;
}
