import type { FormField, RecordData } from '@ikaris/shared';

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const num = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 4 });
const num2 = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });

export const formatMoney = (n: number) => money.format(n);

/**
 * Texto legible de un valor capturado. Las relaciones y archivos se
 * muestran con etiquetas que entrega la API (nunca ids crudos).
 */
export function displayValue(field: FormField, value: unknown, labels: Record<string, string> = {}, fileNames: Record<string, string> = {}): string {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return '—';
  switch (field.type) {
    case 'currency':
      return typeof value === 'number' ? money.format(value) : String(value);
    case 'percent':
      return typeof value === 'number' ? `${num.format(value)} %` : String(value);
    case 'number':
      return typeof value === 'number' ? num.format(value) : String(value);
    case 'calculated':
      return typeof value === 'number' ? num2.format(value) : String(value);
    case 'date':
      return typeof value === 'string' ? dateFmt.format(new Date(`${value}T00:00:00Z`)) : String(value);
    case 'checkbox':
      return value ? 'Sí' : 'No';
    case 'status_select':
    case 'select':
      return field.options?.find((o) => o.value === value)?.label ?? String(value);
    case 'multiselect':
      return (value as string[]).map((v) => field.options?.find((o) => o.value === v)?.label ?? v).join(', ');
    case 'relation':
      return labels[String(value)] ?? 'Elemento no disponible';
    case 'file':
      return (value as string[]).map((id) => fileNames[id] ?? 'Archivo').join(', ');
    case 'group':
      return `${(value as RecordData[]).length} fila(s)`;
    default:
      return String(value);
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Errores de la API "data.campo" → "campo" para mostrarlos junto al campo. */
export function fieldErrorsFromApi(details?: Record<string, string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(details ?? {})) if (k.startsWith('data.') && v[0]) out[k.slice(5)] = v[0];
  return out;
}

export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}
