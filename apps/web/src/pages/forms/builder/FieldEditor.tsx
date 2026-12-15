import { ArrowDown, ArrowUp, ChevronDown, Plus, Settings2, Trash2 } from 'lucide-react';
import {
  CONDITION_OP_LABELS,
  CONDITION_OPS,
  FIELD_TYPE_LABELS,
  FIELD_TYPES,
  slugifyKey,
  type ConditionOp,
  type FieldType,
  type FormField,
  type FormListItem,
  type RelationTarget,
} from '@ikaris/shared';
import { Button } from '../../../components/ui/Button.tsx';
import { Checkbox, Field, Input, Select } from '../../../components/ui/Field.tsx';
import { StatusFieldBadge } from '../../../components/forms/StatusField.tsx';
import { FieldTypeSelect } from './FieldTypeSelect.tsx';


const NUMERIC: FieldType[] = ['number', 'currency', 'percent', 'calculated'];
const SUBFIELD_TYPES = FIELD_TYPES.filter((t) => t !== 'group' && t !== 'file');

export function newField(type: FieldType, existing: Set<string>): FormField {
  const label = FIELD_TYPE_LABELS[type];
  const base: FormField = { key: slugifyKey(label, existing), type, label, required: false, width: 'full' };
  if (type === 'select' || type === 'multiselect') base.options = [{ value: 'opcion_1', label: 'Opción 1' }, { value: 'opcion_2', label: 'Opción 2' }];
  if (type === 'status_select') {
    base.options = [{ value: 'pendiente', label: 'Pendiente', color: '#6366f1' }, { value: 'en_proceso', label: 'En proceso', color: '#0d9488' }, { value: 'terminado', label: 'Terminado', color: '#16a34a' }];
    base.defaultValue = 'pendiente';
  }
  if (type === 'relation') base.relation = { target: 'member' };
  if (type === 'calculated') base.calc = { formula: 'sum', args: [] };
  if (type === 'file') base.maxFiles = 5;
  if (type === 'group') {
    base.label = 'Partidas';
    base.key = slugifyKey('partidas', existing);
    base.fields = [
      { key: 'concepto', type: 'text', label: 'Concepto', required: true },
      { key: 'importe', type: 'currency', label: 'Importe', required: true },
    ];
  }
  return base;
}

interface Props {
  field: FormField;
  onChange: (f: FormField) => void;
  /** Campos anteriores del mismo nivel (para condiciones y cálculos). */
  siblings: FormField[];
  forms: FormListItem[];
  nested?: boolean;
}

/** Panel de propiedades de un campo. */
export function FieldEditor({ field, onChange, siblings, forms, nested }: Props) {
  const set = (patch: Partial<FormField>) => onChange({ ...field, ...patch });
  const numericArgs = [
    ...siblings.filter((f) => f.key !== field.key && NUMERIC.includes(f.type)).map((f) => ({ value: f.key, label: f.label })),
    ...(nested
      ? []
      : siblings
          .filter((f) => f.type === 'group')
          .flatMap((g) => (g.fields ?? []).filter((s) => NUMERIC.includes(s.type)).map((s) => ({ value: `${g.key}.${s.key}`, label: `Suma de ${g.label} › ${s.label}` })))),
  ];
  const condFields = siblings.filter((f) => f.key !== field.key && !['group', 'file', 'calculated'].includes(f.type));
  const condField = condFields.find((f) => f.key === field.visibleIf?.field);

  return (
    <div className="space-y-5">
      <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_240px]">
        <Field label={nested ? 'Nombre de la columna' : 'Pregunta'} required>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              data-question-title
              value={field.label}
              maxLength={120}
              placeholder="Escribe tu pregunta"
              className="font-medium"
              onChange={(e) => set({ label: e.target.value })}
            />
          )}
        </Field>
        <Field label="Tipo de respuesta">
          {({ id, describedBy, invalid }) => (
            <FieldTypeSelect
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={field.type}
              types={nested ? SUBFIELD_TYPES : FIELD_TYPES}
              onValueChange={(type) => onChange({
                ...newField(type, new Set()),
                key: field.key,
                label: field.label,
                required: type === 'calculated' ? false : field.required,
                help: field.help,
                width: field.width,
                sensitive: field.sensitive,
                visibleIf: field.visibleIf,
                ...(['select', 'multiselect', 'status_select'].includes(type) && field.options?.length
                  ? { options: field.options, ...(type === 'status_select' ? { defaultValue: field.options.some((option) => option.value === field.defaultValue) ? field.defaultValue : field.options[0]!.value } : {}) } : {}),
              })}
            />
          )}
        </Field>
      </div>
      {field.type === 'status_select' && <StatusOptionsEditor field={field} onChange={onChange} />}
      {(field.type === 'select' || field.type === 'multiselect') && <OptionsEditor field={field} onChange={onChange} />}

      {field.type === 'relation' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Relacionar con">
            {(p) => (
              <Select {...p} value={field.relation?.target ?? 'member'} onChange={(e) => set({ relation: { target: e.target.value as RelationTarget } })}>
                <option value="member">Persona de la empresa</option>
                <option value="department">Departamento</option>
                <option value="record">Respuesta aprobada de otro formulario</option>
                <option value="fleet_unit">Unidad del catálogo de taller</option>
              </Select>
            )}
          </Field>
          {field.relation?.target === 'record' && (
            <Field label="Formulario" required>
              {(p) => (
                <Select {...p} value={field.relation?.formId ?? ''} onChange={(e) => set({ relation: { ...field.relation, target: 'record', formId: e.target.value || undefined } })}>
                  <option value="">Selecciona…</option>
                  {forms.filter((f) => f.status === 'published').map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
      )}

      {field.type === 'calculated' && (
        <div className="space-y-3">
          <Field label="Operación">
            {(p) => (
              <Select {...p} value={field.calc?.formula ?? 'sum'} onChange={(e) => set({ calc: { formula: e.target.value as 'sum' | 'multiply' | 'subtract', args: field.calc?.args ?? [] } })}>
                <option value="sum">Suma</option>
                <option value="multiply">Multiplicación</option>
                <option value="subtract">Resta (el primero menos los demás)</option>
              </Select>
            )}
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-ink-soft">Campos que intervienen (en orden)</legend>
            {numericArgs.length === 0 && <p className="text-sm text-ink-muted">Agrega antes campos numéricos o de moneda.</p>}
            {numericArgs.map((a) => (
              <Checkbox
                key={a.value}
                label={a.label}
                checked={field.calc?.args.includes(a.value) ?? false}
                onChange={(e) => {
                  const args = field.calc?.args ?? [];
                  set({ calc: { formula: field.calc?.formula ?? 'sum', args: e.target.checked ? [...args, a.value] : args.filter((x) => x !== a.value) } });
                }}
              />
            ))}
          </fieldset>
        </div>
      )}

      {field.type === 'file' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tipo de archivo">
            {(p) => (
              <Select {...p} value={field.accept ?? 'any'} onChange={(e) => set({ accept: e.target.value as 'any' | 'image' })}>
                <option value="any">Documentos e imágenes</option>
                <option value="image">Solo imágenes</option>
              </Select>
            )}
          </Field>
          <Field label="Máximo de archivos">
            {(p) => <Input {...p} type="number" min={1} max={20} value={field.maxFiles ?? 5} onChange={(e) => set({ maxFiles: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })} />}
          </Field>
        </div>
      )}

      {field.type === 'group' && <GroupEditor field={field} onChange={onChange} forms={forms} />}


      <details className="group/advanced rounded-xl border border-line bg-surface-muted/30">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-ink-soft [&::-webkit-details-marker]:hidden">
          <Settings2 aria-hidden className="size-4 text-ink-muted" />
          Configuración avanzada
          <ChevronDown aria-hidden className="ml-auto size-4 transition-transform group-open/advanced:rotate-180 motion-reduce:transition-none" />
        </summary>
        <div className="space-y-4 border-t border-line p-4">
          <Field label="Clave interna" hint="Identificador técnico. Evita cambiarlo después de publicar.">
            {(p) => <Input {...p} value={field.key} maxLength={40} onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} />}
          </Field>
      {field.type !== 'group' && (
        <Field label={field.type === 'checkbox' ? 'Texto junto a la casilla' : 'Ayuda'}>
          {(p) => <Input {...p} value={field.help ?? ''} maxLength={300} onChange={(e) => set({ help: e.target.value || undefined })} />}
        </Field>
      )}
      {['text', 'textarea', 'number', 'currency', 'email', 'phone'].includes(field.type) && (
        <Field label="Texto de ejemplo (placeholder)">
          {(p) => <Input {...p} value={field.placeholder ?? ''} maxLength={120} onChange={(e) => set({ placeholder: e.target.value || undefined })} />}
        </Field>
      )}

      <div className="grid gap-3 rounded-xl bg-surface-muted/60 p-3">
        {!nested && field.type !== 'group' && (
          <Checkbox label="Media anchura" description="Dos campos por renglón en pantallas grandes" checked={field.width === 'half'} onChange={(e) => set({ width: e.target.checked ? 'half' : 'full' })} />
        )}
        {!nested && (
          <Checkbox label="Dato sensible" description="Solo lo ven quienes tengan «Ver sensibles» en Accesos. Se omite en exportaciones para los demás." checked={Boolean(field.sensitive)} onChange={(e) => set({ sensitive: e.target.checked })} />
        )}
      </div>

      {['number', 'currency', 'percent'].includes(field.type) && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Valor mínimo">
            {(p) => <Input {...p} type="number" value={field.validation?.min ?? ''} onChange={(e) => set({ validation: { ...field.validation, min: e.target.value === '' ? undefined : Number(e.target.value) } })} />}
          </Field>
          <Field label="Valor máximo">
            {(p) => <Input {...p} type="number" value={field.validation?.max ?? ''} onChange={(e) => set({ validation: { ...field.validation, max: e.target.value === '' ? undefined : Number(e.target.value) } })} />}
          </Field>
        </div>
      )}
      {(field.type === 'text' || field.type === 'textarea') && (
        <Field label="Máximo de caracteres">
          {(p) => <Input {...p} type="number" min={1} max={10000} value={field.validation?.maxLength ?? ''} onChange={(e) => set({ validation: { ...field.validation, maxLength: e.target.value === '' ? undefined : Number(e.target.value) } })} />}
        </Field>
      )}

      {!nested && (
        <fieldset className="space-y-3 rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-medium text-ink-soft">Mostrar solo si…</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select aria-label="Campo de la condición" value={field.visibleIf?.field ?? ''} onChange={(e) => set({ visibleIf: e.target.value ? { field: e.target.value, op: 'eq', value: '' } : null })}>
              <option value="">Siempre visible</option>
              {condFields.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </Select>
            {field.visibleIf && (
              <>
                <Select aria-label="Operador" value={field.visibleIf.op} onChange={(e) => set({ visibleIf: { ...field.visibleIf!, op: e.target.value as ConditionOp } })}>
                  {CONDITION_OPS.map((op) => (
                    <option key={op} value={op}>{CONDITION_OP_LABELS[op]}</option>
                  ))}
                </Select>
                {!['filled', 'empty'].includes(field.visibleIf.op) &&
                  (condField?.options ? (
                    <Select aria-label="Valor" value={String(field.visibleIf.value ?? '')} onChange={(e) => set({ visibleIf: { ...field.visibleIf!, value: e.target.value } })}>
                      <option value="">Selecciona…</option>
                      {condField.options.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </Select>
                  ) : condField?.type === 'checkbox' ? (
                    <Select aria-label="Valor" value={String(field.visibleIf.value ?? '')} onChange={(e) => set({ visibleIf: { ...field.visibleIf!, value: e.target.value } })}>
                      <option value="true">Marcada</option>
                      <option value="false">Sin marcar</option>
                    </Select>
                  ) : (
                    <Input aria-label="Valor" value={String(field.visibleIf.value ?? '')} onChange={(e) => set({ visibleIf: { ...field.visibleIf!, value: e.target.value } })} />
                  ))}
              </>
            )}
          </div>
        </fieldset>
      )}

        </div>
      </details>

      {field.type !== 'calculated' && (
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          <span className="text-sm font-medium text-ink-soft">Obligatorio</span>
          <button
            type="button"
            role="switch"
            aria-label={`Respuesta obligatoria: ${field.label || 'Pregunta sin título'}`}
            aria-checked={Boolean(field.required)}
            onClick={() => set({ required: !field.required })}
            className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:ring-4 focus-visible:ring-brand-100 ${field.required ? 'bg-brand-600' : 'bg-line-strong'}`}
          >
            <span aria-hidden className={`size-5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${field.required ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>
      )}
    </div>
  );
}

const STATUS_COLORS = [
  ['#6366f1', 'Morado'], ['#2563eb', 'Azul'], ['#0d9488', 'Aqua'], ['#16a34a', 'Verde'],
  ['#d97706', 'Naranja'], ['#dc2626', 'Rojo'], ['#db2777', 'Rosa'], ['#64748b', 'Gris'],
] as const;
function StatusOptionsEditor({ field, onChange }: { field: FormField; onChange: (field: FormField) => void }) {
  const options = field.options ?? [];
  const update = (next: typeof options) => onChange({ ...field, options: next, defaultValue: next.some((option) => option.value === field.defaultValue) ? field.defaultValue : null });
  return <fieldset className="space-y-4 rounded-xl border border-brand-100 bg-brand-50/20 p-4">
    <legend className="px-1 text-sm font-semibold text-ink-soft">Estados y colores</legend>
    <p className="text-xs leading-relaxed text-ink-muted">Define tus propias opciones. Este campo es independiente de la aprobación de la respuesta.</p>
    {options.map((option, index) => <div key={option.value} className="space-y-3 rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        <Input aria-label={`Texto del estado ${index + 1}`} value={option.label} maxLength={120} onChange={(event) => update(options.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} />
        <Button variant="ghost" size="icon" aria-label={`Quitar estado ${option.label}`} disabled={options.length <= 1} onClick={() => update(options.filter((_, i) => i !== index))}><Trash2 aria-hidden className="size-4 text-danger-600" /></Button>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Color del estado ${index + 1}`}>
        {STATUS_COLORS.map(([color, name]) => <button key={color} type="button" aria-label={`Estado ${index + 1}: ${name}`} aria-pressed={option.color === color} onClick={() => update(options.map((item, i) => i === index ? { ...item, color } : item))} className="flex size-7 items-center justify-center rounded-full border-2 border-transparent ring-offset-2 aria-pressed:border-white aria-pressed:ring-2 aria-pressed:ring-brand-400" style={{ backgroundColor: color }} />)}
        <Input aria-label={`Color hexadecimal del estado ${index + 1}`} className="h-9! w-28! font-mono text-xs!" value={option.color ?? '#6366f1'} maxLength={7} onChange={(event) => update(options.map((item, i) => i === index ? { ...item, color: event.target.value } : item))} />
        <StatusFieldBadge field={field} value={option.value} />
      </div>
    </div>)}
    <Button variant="secondary" size="sm" disabled={options.length >= 200} icon={<Plus aria-hidden className="size-4" />} onClick={() => update([...options, { value: slugifyKey(`estado ${options.length + 1}`, new Set(options.map((item) => item.value))), label: `Estado ${options.length + 1}`, color: '#6366f1' }])}>Agregar estado</Button>
    <Field label="Respuesta predeterminada" hint="Se aplica al crear una respuesta nueva. No modifica registros existentes.">
      {(props) => <Select {...props} value={String(field.defaultValue ?? '')} onChange={(event) => onChange({ ...field, defaultValue: event.target.value || null })}>
        <option value="">Sin valor predeterminado</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>}
    </Field>
  </fieldset>;
}

function OptionsEditor({ field, onChange }: { field: FormField; onChange: (f: FormField) => void }) {
  const options = field.options ?? [];
  const setOptions = (o: typeof options) => onChange({ ...field, options: o });
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-ink-soft">Opciones</legend>
      {options.map((o, i) => (
        <div key={o.value} className="flex items-center gap-2">
          <Input aria-label={`Opción ${i + 1}`} value={o.label} maxLength={120} onChange={(e) => setOptions(options.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))} />
          <Button variant="ghost" size="icon" aria-label={`Quitar opción ${o.label}`} disabled={options.length <= 1} onClick={() => setOptions(options.filter((_, idx) => idx !== i))}>
            <Trash2 aria-hidden className="size-4" />
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        size="sm"
        icon={<Plus aria-hidden className="size-4" />}
        onClick={() => setOptions([...options, { value: slugifyKey(`opcion ${options.length + 1}`, new Set(options.map((o) => o.value))), label: `Opción ${options.length + 1}` }])}
      >
        Agregar opción
      </Button>
    </fieldset>
  );
}

function GroupEditor({ field, onChange, forms }: { field: FormField; onChange: (f: FormField) => void; forms: FormListItem[] }) {
  const subs = field.fields ?? [];
  const setSubs = (fields: FormField[]) => onChange({ ...field, fields });
  const move = (i: number, d: number) => {
    const next = [...subs];
    const [item] = next.splice(i, 1);
    next.splice(i + d, 0, item!);
    setSubs(next);
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mínimo de filas">
          {(p) => <Input {...p} type="number" min={0} max={200} value={field.minRows ?? ''} onChange={(e) => onChange({ ...field, minRows: e.target.value === '' ? undefined : Number(e.target.value) })} />}
        </Field>
        <Field label="Máximo de filas">
          {(p) => <Input {...p} type="number" min={1} max={500} value={field.maxRows ?? ''} onChange={(e) => onChange({ ...field, maxRows: e.target.value === '' ? undefined : Number(e.target.value) })} />}
        </Field>
      </div>
      <p className="text-sm font-medium text-ink-soft">Columnas de cada fila</p>
      {subs.map((s, i) => (
        <details key={`column-${i}`} className="rounded-xl border border-line bg-surface">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm">
            <span className="flex-1 font-medium">{s.label}</span>
            <span className="text-xs text-ink-muted">{FIELD_TYPE_LABELS[s.type]}</span>
            <Button variant="ghost" size="sm" aria-label="Subir columna" disabled={i === 0} onClick={(e) => { e.preventDefault(); move(i, -1); }} icon={<ArrowUp aria-hidden className="size-4" />} />
            <Button variant="ghost" size="sm" aria-label="Bajar columna" disabled={i === subs.length - 1} onClick={(e) => { e.preventDefault(); move(i, 1); }} icon={<ArrowDown aria-hidden className="size-4" />} />
            <Button variant="ghost" size="sm" aria-label={`Quitar columna ${s.label}`} onClick={(e) => { e.preventDefault(); setSubs(subs.filter((_, idx) => idx !== i)); }} icon={<Trash2 aria-hidden className="size-4 text-danger-600" />} />
          </summary>
          <div className="border-t border-line p-3">
            <FieldEditor nested field={s} siblings={subs} forms={forms} onChange={(f) => setSubs(subs.map((x, idx) => (idx === i ? f : x)))} />
          </div>
        </details>
      ))}
      <Button
        variant="secondary"
        size="sm"
        icon={<Plus aria-hidden className="size-4" />}
        onClick={() => setSubs([...subs, { ...newField('text', new Set(subs.map((s) => s.key))), required: false, key: slugifyKey('columna', new Set(subs.map((s) => s.key))), label: 'Nueva columna' }])}
      >
        Agregar columna
      </Button>
    </div>
  );
}
