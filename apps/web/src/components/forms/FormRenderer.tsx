import { useMemo, useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { createRecordDefaults, defaultValuesForFields, evaluateCondition, validateRecordData, type FormField, type FormSchema, type RecordData } from '@ikaris/shared';
import { cn } from '../../lib/cn.ts';
import { Button } from '../ui/Button.tsx';
import { Card } from '../ui/Card.tsx';
import { Field } from '../ui/Field.tsx';
import { FieldControl } from './FieldInput.tsx';
import { FileField, type FileInfo } from './FileField.tsx';

export interface FormRendererProps {
  schema: FormSchema;
  data: RecordData;
  onChange: (data: RecordData) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
  relationLabels?: Record<string, string>;
  files?: Record<string, FileInfo>;
  onFileAdded?: (f: FileInfo) => void;
  ensureRecordId?: () => Promise<string>;
  onUploadStateChange?: (active: boolean) => void;
  /** Vista previa del constructor: no sube archivos. */
  preview?: boolean;
}

/**
 * Captura de un formulario dinámico. Usa el mismo motor que la API:
 * condiciones de visibilidad y cálculos se evalúan igual en ambos lados.
 */
export function FormRenderer(props: FormRendererProps) {
  const { schema, data: rawData, onChange } = props;
  const data = props.preview ? { ...createRecordDefaults(schema), ...rawData } : rawData;
  const latest = useRef(data); latest.current = data;
  // Cálculos y limpieza en vivo (la API los vuelve a calcular al guardar).
  const computed = useMemo(() => validateRecordData(schema, data, 'draft').data, [schema, data]);
  const set = (key: string, v: unknown) => { const next = { ...latest.current, [key]: v }; latest.current = next; onChange(next); };
  const fill = (values: Record<string, unknown>) => { const next = { ...latest.current, ...values }; latest.current = next; onChange(next); };

  return (
    <div className="space-y-5">
      {schema.sections.filter((section) => evaluateCondition(section.visibleIf, data)).map((section) => (
        <Card key={section.id} className="p-5 sm:p-6">
          <h2 className="text-lg font-semibold tracking-tight">{section.title}</h2>
          {section.description && <p className="mt-0.5 text-sm text-ink-muted">{section.description}</p>}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {section.fields.map((field) =>
              evaluateCondition(field.visibleIf, data) ? (
                <FieldBlock key={field.key} field={field} value={field.type === 'calculated' ? computed[field.key] : data[field.key]} onValue={(v) => set(field.key, v)} onFill={fill} path={field.key} computedScope={computed} {...props} />
              ) : null,
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

interface BlockProps extends FormRendererProps {
  field: FormField;
  value: unknown;
  onValue: (v: unknown) => void;
  path: string;
  computedScope: RecordData;
  onFill?: (values: Record<string, unknown>) => void;
}

function FieldBlock({ field, value, onValue, onFill, path, errors = {}, disabled, relationLabels = {}, files = {}, onFileAdded, ensureRecordId, onUploadStateChange, preview, computedScope }: BlockProps) {
  const wide = field.width !== 'half' || field.type === 'group' || field.type === 'textarea' || field.type === 'multiselect';
  const error = errors[path];

  if (field.type === 'group') {
    return (
      <div className="sm:col-span-2">
        <GroupField field={field} rows={Array.isArray(value) ? (value as RecordData[]) : []} computedRows={(computedScope[field.key] as RecordData[] | undefined) ?? []} onChange={onValue} path={path} {...{ errors, disabled, relationLabels, files, onFileAdded, ensureRecordId, onUploadStateChange, preview }} />
        {error && <p className="mt-1 text-xs font-medium text-danger-700">{error}</p>}
      </div>
    );
  }

  return (
    <Field label={field.label} required={field.required && field.type !== 'calculated'} error={error} hint={field.type === 'checkbox' ? undefined : field.help ?? (field.type === 'calculated' ? 'Se calcula automáticamente' : undefined)} className={cn(wide && 'sm:col-span-2')}>
      {({ id, describedBy, invalid }) =>
        field.type === 'file' ? (
          preview || !ensureRecordId || !onFileAdded ? (
            <p id={id} className="rounded-xl border border-dashed border-line-strong px-3 py-3 text-sm text-ink-muted">Adjuntar archivos (disponible al capturar)</p>
          ) : (
            <FileField field={field} value={value} onChange={onValue} files={files} onFileAdded={onFileAdded} ensureRecordId={ensureRecordId} onUploadStateChange={onUploadStateChange} id={id} describedBy={describedBy} disabled={disabled} />
          )
        ) : (
          <FieldControl field={field} value={value} onChange={onValue} onFill={onFill} id={id} describedBy={describedBy} invalid={invalid} disabled={disabled || field.type === 'calculated'} relationLabels={relationLabels} />
        )
      }
    </Field>
  );
}

function GroupField({ field, rows, computedRows, onChange, path, errors = {}, disabled, ...rest }: Omit<FormRendererProps, 'schema' | 'data' | 'onChange'> & { field: FormField; rows: RecordData[]; computedRows: RecordData[]; onChange: (rows: RecordData[]) => void; path: string }) {
  const max = field.maxRows ?? 500;
  const setRow = (i: number, key: string, v: unknown) => onChange(rows.map((r, idx) => (idx === i ? { ...r, [key]: v } : r)));
  return (
    <fieldset className="rounded-2xl border border-line bg-surface-muted/40 p-4">
      <legend className="px-1 text-sm font-semibold text-ink-soft">
        {field.label}
        {field.required && <span aria-hidden className="ml-0.5 text-brand-600">*</span>}
      </legend>
      {field.help && <p className="mb-3 text-xs text-ink-muted">{field.help}</p>}
      {rows.length === 0 && <p className="py-2 text-sm text-ink-muted">Sin filas. Agrega la primera.</p>}
      <ol className="space-y-3">
        {rows.map((row, i) => (
          <li key={i} className="rounded-xl border border-line bg-surface p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">Fila {i + 1}</span>
              {!disabled && (
                <Button variant="ghost" size="sm" onClick={() => onChange(rows.filter((_, idx) => idx !== i))} aria-label={`Quitar fila ${i + 1}`} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(field.fields ?? []).map((sub) => (
                <FieldBlock
                  key={sub.key}
                  {...rest}
                  schema={{ sections: [] }}
                  data={row}
                  onChange={() => undefined}
                  errors={errors}
                  disabled={disabled}
                  field={{ ...sub, width: 'half' }}
                  value={sub.type === 'calculated' ? computedRows[i]?.[sub.key] : row[sub.key]}
                  onValue={(v) => setRow(i, sub.key, v)}
                  path={`${path}.${i}.${sub.key}`}
                  computedScope={computedRows[i] ?? {}}
                />
              ))}
            </div>
          </li>
        ))}
      </ol>
      {!disabled && rows.length < max && (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => onChange([...rows, defaultValuesForFields(field.fields ?? [])])} icon={<Plus aria-hidden className="size-4" />}>
          Agregar fila
        </Button>
      )}
    </fieldset>
  );
}
