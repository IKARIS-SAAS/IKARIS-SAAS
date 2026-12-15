import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { FormField } from '@ikaris/shared';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { api } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { displayValue } from '../../lib/records.ts';
import { Checkbox, Input, Select } from '../ui/Field.tsx';
import { DateTimePicker } from '../ui/DateTimePicker.tsx';
import { StatusFieldSelect } from './StatusField.tsx';
import { Textarea } from '../ui/Textarea.tsx';

export interface ControlProps {
  field: FormField;
  value: unknown;
  onChange: (v: unknown) => void;
  id: string;
  describedBy?: string;
  invalid: boolean;
  disabled?: boolean;
  relationLabels: Record<string, string>;
  /** Autocompletar otros campos al elegir una relación (p. ej. placas de la unidad). */
  onFill?: (values: Record<string, unknown>) => void;
}

/** Control de captura para un campo simple (todo excepto archivos y grupos). */
export function FieldControl({ field, value, onChange, id, describedBy, invalid, disabled, relationLabels, onFill }: ControlProps) {
  const common = { id, 'aria-describedby': describedBy, invalid, disabled, required: field.required };
  const str = value === undefined || value === null ? '' : String(value);

  switch (field.type) {
    case 'textarea':
      return <Textarea {...common} value={str} placeholder={field.placeholder} maxLength={field.validation?.maxLength ?? 5000} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
    case 'currency':
    case 'percent':
      return (
        <div className="relative">
          {field.type === 'currency' && <span aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-muted">$</span>}
          <Input
            {...common}
            type="number"
            inputMode="decimal"
            step={field.type === 'number' ? 'any' : '0.01'}
            min={field.validation?.min ?? (field.type === 'percent' ? 0 : undefined)}
            max={field.validation?.max ?? (field.type === 'percent' ? 100 : undefined)}
            className={cn(field.type === 'currency' && 'pl-7', field.type === 'percent' && 'pr-9')}
            value={str}
            placeholder={field.placeholder}
            onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          />
          {field.type === 'percent' && <span aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-muted">%</span>}
        </div>
      );
    case 'date':
      return <DateTimePicker {...common} kind="date" value={str} onValueChange={(next) => onChange(next || null)} />;
    case 'time':
      return <DateTimePicker {...common} kind="time" value={str} onValueChange={(next) => onChange(next || null)} />;
    case 'email':
      return <Input {...common} type="email" autoComplete="email" value={str} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case 'phone':
      return <Input {...common} type="tel" autoComplete="tel" value={str} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case 'status_select':
      return <StatusFieldSelect {...common} field={field} value={value} onValueChange={onChange} />;
    case 'select':
      return (
        <Select {...common} value={str} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Selecciona…</option>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      );
    case 'multiselect': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset id={id} aria-describedby={describedBy} className="grid gap-2 rounded-xl border border-line-strong p-3 sm:grid-cols-2" disabled={disabled}>
          <legend className="sr-only">{field.label}</legend>
          {field.options?.map((o) => (
            <Checkbox
              key={o.value}
              label={o.label}
              checked={selected.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...selected, o.value] : selected.filter((v) => v !== o.value))}
            />
          ))}
        </fieldset>
      );
    }
    case 'checkbox':
      return <Checkbox id={id} aria-describedby={describedBy} disabled={disabled} label={field.help ?? 'Sí'} checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case 'calculated':
      return (
        <output id={id} aria-describedby={describedBy} className="flex h-11 items-center rounded-xl border border-dashed border-brand-200 bg-brand-50/60 px-3.5 font-semibold text-brand-800">
          {displayValue(field, value)}
        </output>
      );
    case 'relation':
      return <RelationControl {...{ field, value, onChange, id, describedBy, invalid, disabled, relationLabels, onFill }} />;
    default:
      return <Input {...common} type="text" value={str} placeholder={field.placeholder} maxLength={field.validation?.maxLength ?? 300} onChange={(e) => onChange(e.target.value)} />;
  }
}

interface RelationOption { id: string; label: string; meta?: Record<string, string | null> }

/** Selector de relación: busca en el servidor (solo elementos de la empresa activa). */
function RelationControl({ field, value, onChange, id, describedBy, invalid, disabled, relationLabels, onFill }: ControlProps) {
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search, 300);
  const target = field.relation?.target ?? 'member';
  const options = useQuery({
    queryKey: useCompanyKey('relations', target, field.relation?.formId ?? '', field.relation?.includeSubmitted ? 'all' : 'approved', debounced),
    queryFn: () => api<RelationOption[]>('/relations', { query: { target, formId: field.relation?.formId, search: debounced, includeSubmitted: field.relation?.includeSubmitted ? 'true' : undefined } }),
    enabled: !disabled,
    staleTime: 60_000,
  });
  const current = typeof value === 'string' ? value : '';
  const [currentLabel, setCurrentLabel] = useState(relationLabels[current]);
  useEffect(() => {
    if (relationLabels[current]) setCurrentLabel(relationLabels[current]);
  }, [current, relationLabels]);
  const list = options.data ?? [];
  const hasCurrent = current && !list.some((o) => o.id === current);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
        <Input
          type="search"
          aria-label={`Buscar en ${field.label}`}
          placeholder="Buscar…"
          className="h-10 pl-9"
          value={search}
          disabled={disabled}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <Select
        id={id}
        aria-describedby={describedBy}
        invalid={invalid}
        disabled={disabled}
        value={current}
        onChange={(e) => {
          const opt = list.find((o) => o.id === e.target.value);
          setCurrentLabel(opt?.label);
          onChange(e.target.value || null);
          const fill = field.relation?.fill;
          if (fill && onFill) {
            // Solo se sobrescribe al elegir una opción; al limpiar la selección se conservan los datos capturados.
            const values: Record<string, unknown> = {};
            for (const [metaKey, targetKey] of Object.entries(fill)) {
              const v = opt?.meta?.[metaKey];
              if (targetKey && v !== undefined && v !== null && v !== '') values[targetKey] = v;
            }
            if (Object.keys(values).length) onFill(values);
          }
        }}
      >
        <option value="">{options.isLoading ? 'Cargando…' : list.length ? 'Selecciona…' : 'Sin resultados'}</option>
        {hasCurrent && <option value={current}>{currentLabel ?? 'Selección actual'}</option>}
        {list.map((o) => (
          <option key={o.id} value={o.id}>{o.label}</option>
        ))}
      </Select>
    </div>
  );
}
