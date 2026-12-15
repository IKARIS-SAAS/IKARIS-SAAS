import type { FormField, RecordData } from '@ikaris/shared';
import { RECORD_STATUS_LABELS, type RecordStatus } from '@ikaris/shared';

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const number = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 4 });
const dateTime = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
const dateOnly = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });

export const statusLabel = (s: string) => RECORD_STATUS_LABELS[s as RecordStatus] ?? s;
export const fmtDateTime = (iso: string | null | undefined) => (iso ? dateTime.format(new Date(iso)) : '');

/** Texto legible de un valor (para PDF y celdas de texto). */
export function displayValue(field: FormField, value: unknown, labels: Record<string, string>, fileNames: Record<string, string>): string {
  if (value === undefined || value === null || value === '') return '';
  switch (field.type) {
    case 'currency':
      return typeof value === 'number' ? money.format(value) : String(value);
    case 'percent':
      return typeof value === 'number' ? `${number.format(value)} %` : String(value);
    case 'number':
    case 'calculated':
      return typeof value === 'number' ? number.format(value) : String(value);
    case 'checkbox':
      return value ? 'Sí' : 'No';
    case 'date':
      return dateOnly.format(new Date(`${String(value)}T00:00:00Z`));
    case 'status_select':
    case 'select':
      return field.options?.find((o) => o.value === value)?.label ?? String(value);
    case 'multiselect':
      return (value as string[]).map((v) => field.options?.find((o) => o.value === v)?.label ?? v).join('; ');
    case 'relation':
      return labels[String(value)] ?? 'Elemento no disponible';
    case 'file':
      return (value as string[]).map((id) => fileNames[id] ?? 'archivo').join('; ');
    case 'group':
      return `${(value as RecordData[]).length} fila(s)`;
    default:
      return String(value);
  }
}

/**
 * Evita la inyección de fórmulas al abrir en Excel u hojas de cálculo:
 * un texto que empieza con = + - @ tabulador o retorno se antepone con apóstrofo.
 */
export function safeText(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
}
