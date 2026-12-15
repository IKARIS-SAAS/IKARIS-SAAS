/**
 * Motor de formularios dinámicos de IKARIS-SAAS.
 * Lo usan el navegador (experiencia de captura) y la API (validación y
 * cálculos reales antes de guardar). Mismo código = mismas reglas.
 */
import { z } from 'zod';

export const FIELD_TYPES = [
  'text', 'textarea', 'number', 'currency', 'percent', 'date', 'time',
  'select', 'status_select', 'multiselect', 'checkbox', 'email', 'phone', 'file', 'relation', 'group', 'calculated',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Texto corto',
  textarea: 'Texto largo',
  number: 'Número',
  currency: 'Moneda (MXN)',
  percent: 'Porcentaje',
  date: 'Fecha',
  time: 'Hora',
  select: 'Selección única',
  status_select: 'Estado personalizado',
  multiselect: 'Selección múltiple',
  checkbox: 'Casilla (sí/no)',
  email: 'Correo',
  phone: 'Teléfono',
  file: 'Archivos o imágenes',
  relation: 'Relación con otro registro',
  group: 'Grupo repetible (partidas)',
  calculated: 'Campo calculado',
};

export const CONDITION_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'filled', 'empty'] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];
export const CONDITION_OP_LABELS: Record<ConditionOp, string> = {
  eq: 'es igual a', neq: 'es distinto de', gt: 'es mayor que', gte: 'es mayor o igual a',
  lt: 'es menor que', lte: 'es menor o igual a', filled: 'tiene valor', empty: 'está vacío',
};

export const RELATION_TARGETS = ['member', 'department', 'record', 'fleet_unit'] as const;
export type RelationTarget = (typeof RELATION_TARGETS)[number];

const keySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Clave: minúsculas, números y guion bajo');

export const conditionSchema = z.object({
  field: keySchema,
  op: z.enum(CONDITION_OPS),
  value: z.union([z.string(), z.number(), z.boolean()]).optional().nullable(),
});
export type Condition = z.infer<typeof conditionSchema>;

const optionSchema = z.object({ value: z.string().min(1).max(80), label: z.string().min(1).max(120), color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Usa un color hexadecimal como #6366f1').optional() });

const baseField = z.object({
  key: keySchema,
  type: z.enum(FIELD_TYPES),
  label: z.string().trim().min(1, 'Escribe la etiqueta').max(120),
  help: z.string().max(300).optional(),
  placeholder: z.string().max(120).optional(),
  required: z.boolean().optional(),
  width: z.enum(['full', 'half']).optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional().nullable(),
  options: z.array(optionSchema).max(200).optional(),
  validation: z
    .object({
      min: z.number().optional(),
      max: z.number().optional(),
      minLength: z.number().int().min(0).optional(),
      maxLength: z.number().int().min(1).max(10000).optional(),
      /** Fechas: no puede ser anterior a la primera de estas fechas que tenga valor. */
      notBefore: z.array(keySchema).max(3).optional(),
    })
    .optional(),
  visibleIf: conditionSchema.optional().nullable(),
  sensitive: z.boolean().optional(),
  /**
   * Campo de seguimiento: se puede actualizar después del envío (por quien
   * puede editar o trabajar el registro) sin reiniciar la aprobación, igual
   * que un "Estado personalizado". Úsalo para fechas de cierre, gastos o conformidades.
   */
  tracking: z.boolean().optional(),
  relation: z
    .object({
      target: z.enum(RELATION_TARGETS),
      formId: z.string().uuid().optional(),
      /** Registros: también los enviados (en revisión, devueltos), no solo los aprobados. */
      includeSubmitted: z.boolean().optional(),
      /** Unidades: completa estos campos al elegir la unidad (p. ej. placas). */
      fill: z.object({ plates: keySchema.optional(), description: keySchema.optional() }).optional(),
    })
    .optional(),
  calc: z
    .object({ formula: z.enum(['sum', 'multiply', 'subtract']), args: z.array(z.string().max(81)).min(1).max(10) })
    .optional(),
  accept: z.enum(['any', 'image']).optional(),
  maxFiles: z.number().int().min(1).max(20).optional(),
  minRows: z.number().int().min(0).max(200).optional(),
  maxRows: z.number().int().min(1).max(500).optional(),
});

export type FormField = z.infer<typeof baseField> & { fields?: FormField[] };

export const fieldSchema: z.ZodType<FormField> = baseField.extend({
  fields: z.lazy(() => z.array(fieldSchema).max(30)).optional(),
}).superRefine((field, ctx) => {
  if (field.type !== 'status_select') return;
  if (!field.options?.length) ctx.addIssue({ code: 'custom', message: 'Agrega al menos una opción de estado' });
  if (new Set((field.options ?? []).map((option) => option.value)).size !== (field.options ?? []).length) ctx.addIssue({ code: 'custom', message: 'Las claves de las opciones no pueden repetirse' });
  if (field.defaultValue !== undefined && field.defaultValue !== null && !field.options?.some((option) => option.value === field.defaultValue)) ctx.addIssue({ code: 'custom', message: 'La respuesta predeterminada debe ser una de las opciones' });
});

export const sectionSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().trim().min(1, 'Escribe el título de la sección').max(120),
  description: z.string().max(300).optional(),
  /** Sección condicional: si no se cumple, sus campos no se muestran ni se validan. */
  visibleIf: conditionSchema.optional().nullable(),
  fields: z.array(fieldSchema).max(80),
});
export type FormSection = z.infer<typeof sectionSchema>;

export const formSchemaSchema = z
  .object({ sections: z.array(sectionSchema).min(1, 'Agrega al menos una sección').max(20) })
  .superRefine((schema, ctx) => {
    const keys = new Set<string>();
    for (const section of schema.sections) {
      for (const f of section.fields) {
        if (keys.has(f.key)) ctx.addIssue({ code: 'custom', message: `La clave "${f.key}" está repetida` });
        keys.add(f.key);
        if ((f.type === 'select' || f.type === 'multiselect') && !f.options?.length) {
          ctx.addIssue({ code: 'custom', message: `"${f.label}" necesita al menos una opción` });
        }
        if (f.type === 'group' && !f.fields?.length) {
          ctx.addIssue({ code: 'custom', message: `El grupo "${f.label}" necesita al menos un campo` });
        }
        if (f.type === 'calculated' && !f.calc) {
          ctx.addIssue({ code: 'custom', message: `"${f.label}" necesita una fórmula` });
        }
        if (f.type === 'relation' && !f.relation) {
          ctx.addIssue({ code: 'custom', message: `"${f.label}" necesita indicar con qué se relaciona` });
        }
        if (f.type === 'relation' && f.relation?.target === 'record' && !f.relation.formId) {
          ctx.addIssue({ code: 'custom', message: `"${f.label}" necesita el formulario relacionado` });
        }
      }
    }
  });
export type FormSchema = z.infer<typeof formSchemaSchema>;

export const approverSchema = z.object({
  type: z.enum(['role', 'member', 'role_in_department']),
  id: z.string().uuid({ message: 'Selecciona quién aprueba' }),
});

export const workflowStepSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1, 'Escribe el nombre del paso').max(80),
  approver: approverSchema,
  condition: z
    .object({
      field: keySchema,
      op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']),
      value: z.union([z.string(), z.number()]),
    })
    .optional()
    .nullable(),
  dueHours: z.number().int().min(1).max(2160).optional().nullable(),
});
export type WorkflowStep = z.infer<typeof workflowStepSchema>;

export const workflowSchema = z.object({ steps: z.array(workflowStepSchema).max(10) });
export type Workflow = z.infer<typeof workflowSchema>;

export const APPROVER_TYPE_LABELS = {
  role: 'Cualquier persona con el rol',
  member: 'Una persona específica',
  role_in_department: 'Persona con el rol en el departamento del solicitante',
} as const;

// ---------------------------------------------------------------------
// Evaluación
// ---------------------------------------------------------------------

export type RecordData = Record<string, unknown>;

export function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function evaluateCondition(cond: Condition | null | undefined, data: RecordData): boolean {
  if (!cond) return true;
  const actual = data[cond.field];
  switch (cond.op) {
    case 'filled':
      return !isEmpty(actual);
    case 'empty':
      return isEmpty(actual);
    case 'eq':
      return Array.isArray(actual) ? actual.map(String).includes(String(cond.value)) : String(actual ?? '') === String(cond.value ?? '');
    case 'neq':
      return Array.isArray(actual) ? !actual.map(String).includes(String(cond.value)) : String(actual ?? '') !== String(cond.value ?? '');
    default: {
      const a = toNumber(actual);
      const b = toNumber(cond.value);
      if (a === null || b === null) return false;
      return cond.op === 'gt' ? a > b : cond.op === 'gte' ? a >= b : cond.op === 'lt' ? a < b : a <= b;
    }
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Calcula un campo calculado. args: claves del mismo nivel o "grupo.columna" (suma de la columna). */
function computeCalc(field: FormField, scope: RecordData, root: RecordData): number | null {
  if (!field.calc) return null;
  const values = field.calc.args.map((arg) => {
    if (arg.includes('.')) {
      const [group, col] = arg.split('.') as [string, string];
      const rows = (root[group] ?? scope[group]) as RecordData[] | undefined;
      if (!Array.isArray(rows)) return 0;
      return rows.reduce((acc, r) => acc + (toNumber(r?.[col]) ?? 0), 0);
    }
    return toNumber(scope[arg]) ?? 0;
  });
  let result: number;
  if (field.calc.formula === 'sum') result = values.reduce((a, b) => a + b, 0);
  else if (field.calc.formula === 'multiply') result = values.reduce((a, b) => a * b, 1);
  else result = values.slice(1).reduce((a, b) => a - b, values[0] ?? 0);
  return round2(result);
}

export function allFields(schema: FormSchema): FormField[] {
  return schema.sections.flatMap((s) => s.fields);
}

/** Campos de las secciones visibles con los datos dados (las secciones sin condición siempre lo son). */
export function visibleSectionFields(schema: FormSchema, data: RecordData): FormField[] {
  return schema.sections.filter((s) => evaluateCondition(s.visibleIf, data)).flatMap((s) => s.fields);
}

/** Solo al iniciar una respuesta o partida nueva: nunca sobrescribe una edición. */
export function defaultValuesForFields(fields: FormField[]): RecordData {
  return Object.fromEntries(fields.filter((field) => field.type !== 'calculated' && field.defaultValue !== undefined && field.defaultValue !== null)
    .map((field) => [field.key, field.defaultValue]));
}
export function createRecordDefaults(schema: FormSchema): RecordData {
  return defaultValuesForFields(allFields(schema));
}

export interface ValidationResult {
  ok: boolean;
  /** clave -> mensaje. Para grupos: "partidas.0.importe" */
  errors: Record<string, string>;
  /** datos limpios: solo campos conocidos y visibles, tipos normalizados, cálculos aplicados */
  data: RecordData;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+()\d\s-]{7,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateField(
  field: FormField,
  raw: unknown,
  scope: RecordData,
  root: RecordData,
  path: string,
  mode: 'draft' | 'submit',
  errors: Record<string, string>,
): unknown {
  const required = mode === 'submit' && field.required;
  const v = field.validation ?? {};
  const fail = (msg: string) => {
    errors[path] = msg;
  };

  if (field.type === 'calculated') return computeCalc(field, scope, root);

  if (field.type === 'group') {
    const rows = Array.isArray(raw) ? (raw as RecordData[]) : [];
    const clean: RecordData[] = [];
    rows.slice(0, field.maxRows ?? 500).forEach((row, i) => {
      const cleanRow: RecordData = {};
      for (const sub of field.fields ?? []) {
        if (sub.type === 'calculated') continue;
        const val = validateField(sub, row?.[sub.key], row ?? {}, root, `${path}.${i}.${sub.key}`, mode, errors);
        if (!isEmpty(val)) cleanRow[sub.key] = val;
      }
      for (const sub of field.fields ?? []) {
        if (sub.type === 'calculated') cleanRow[sub.key] = computeCalc(sub, cleanRow, root);
      }
      clean.push(cleanRow);
    });
    const min = field.minRows ?? (field.required ? 1 : 0);
    if (mode === 'submit' && clean.length < min) fail(min === 1 ? 'Agrega al menos una fila' : `Agrega al menos ${min} filas`);
    return clean;
  }

  if (isEmpty(raw)) {
    if (required) fail('Este campo es obligatorio');
    return field.type === 'multiselect' || field.type === 'file' ? [] : field.type === 'checkbox' ? false : null;
  }

  switch (field.type) {
    case 'text':
    case 'textarea': {
      const s = String(raw).trim();
      const maxLength = v.maxLength ?? (field.type === 'text' ? 300 : 5000);
      if (s.length > maxLength) fail(`Máximo ${maxLength} caracteres`);
      if (v.minLength && s.length < v.minLength) fail(`Mínimo ${v.minLength} caracteres`);
      return s;
    }
    case 'email': {
      const s = String(raw).trim().toLowerCase();
      if (!EMAIL_RE.test(s) || s.length > 254) fail('Escribe un correo válido');
      return s;
    }
    case 'phone': {
      const s = String(raw).trim();
      if (!PHONE_RE.test(s)) fail('Escribe un teléfono válido (7 a 20 dígitos)');
      return s;
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const n = toNumber(raw);
      if (n === null) {
        fail('Escribe un número válido');
        return null;
      }
      const min = v.min ?? (field.type === 'percent' ? 0 : undefined);
      const max = v.max ?? (field.type === 'percent' ? 100 : undefined);
      if (min !== undefined && n < min) fail(`El valor mínimo es ${min}`);
      if (max !== undefined && n > max) fail(`El valor máximo es ${max}`);
      return field.type === 'number' ? n : round2(n);
    }
    case 'date': {
      const s = String(raw);
      if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) fail('Escribe una fecha válida');
      return s;
    }
    case 'time': {
      const s = String(raw);
      if (!TIME_RE.test(s)) fail('Escribe una hora válida (HH:MM)');
      return s;
    }
    case 'checkbox':
      return raw === true || raw === 'true';
    case 'status_select':
    case 'select': {
      const s = String(raw);
      if (!field.options?.some((o) => o.value === s)) fail('Selecciona una opción válida');
      return s;
    }
    case 'multiselect': {
      const arr = (Array.isArray(raw) ? raw : [raw]).map(String);
      const valid = arr.filter((s) => field.options?.some((o) => o.value === s));
      if (valid.length !== arr.length) fail('Hay opciones no válidas');
      return [...new Set(valid)];
    }
    case 'relation': {
      const s = String(raw);
      if (!UUID_RE.test(s)) fail('Selecciona un elemento válido');
      return s;
    }
    case 'file': {
      const arr = (Array.isArray(raw) ? raw : [raw]).map(String).filter((s) => UUID_RE.test(s));
      if (arr.length > (field.maxFiles ?? 10)) fail(`Máximo ${field.maxFiles ?? 10} archivos`);
      if (required && arr.length === 0) fail('Adjunta al menos un archivo');
      return arr;
    }
    default:
      return null;
  }
}

/**
 * Valida y normaliza los datos de una respuesta contra la versión del formulario.
 * - Descarta claves desconocidas y campos ocultos por condición.
 * - mode "draft": no exige obligatorios (borrador); "submit": los exige.
 */
export function validateRecordData(schema: FormSchema, input: RecordData, mode: 'draft' | 'submit'): ValidationResult {
  const errors: Record<string, string> = {};
  const data: RecordData = {};
  // Primera pasada sin calculados (para que las condiciones vean los valores capturados)
  const source: RecordData = { ...input };
  const fields = visibleSectionFields(schema, source);
  for (const field of fields) {
    if (field.type === 'calculated') continue;
    if (!evaluateCondition(field.visibleIf, source)) continue;
    const value = validateField(field, input[field.key], input, source, field.key, mode, errors);
    if (!isEmpty(value) || field.type === 'checkbox') data[field.key] = value;
  }
  for (const field of fields) {
    if (field.type !== 'calculated') continue;
    if (!evaluateCondition(field.visibleIf, data)) continue;
    data[field.key] = computeCalc(field, data, data);
  }
  // Fechas relacionadas: la fecha final no puede ser anterior a la inicial.
  for (const field of fields) {
    const before = field.validation?.notBefore;
    if (field.type !== 'date' || !before?.length || typeof data[field.key] !== 'string' || errors[field.key]) continue;
    const refKey = before.find((k) => typeof data[k] === 'string' && DATE_RE.test(data[k] as string));
    if (refKey && (data[field.key] as string) < (data[refKey] as string)) {
      const ref = fields.find((f) => f.key === refKey);
      errors[field.key] = `No puede ser anterior a «${ref?.label ?? refKey}»`;
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, data };
}

/** Claves de archivos referenciados (para verificar que pertenezcan al registro). */
export function collectFileIds(schema: FormSchema, data: RecordData): string[] {
  const ids: string[] = [];
  for (const f of allFields(schema)) {
    if (f.type === 'file' && Array.isArray(data[f.key])) ids.push(...(data[f.key] as string[]));
  }
  return ids;
}

/** Relaciones referenciadas (para verificar que existan en la misma empresa). */
export function collectRelations(schema: FormSchema, data: RecordData): { key: string; target: RelationTarget; formId?: string; id: string }[] {
  const out: { key: string; target: RelationTarget; formId?: string; id: string }[] = [];
  const visit = (fields: FormField[], scope: RecordData) => {
    for (const f of fields) {
      if (f.type === 'relation' && f.relation && typeof scope[f.key] === 'string') {
        out.push({ key: f.key, target: f.relation.target, formId: f.relation.formId, id: scope[f.key] as string });
      }
      if (f.type === 'group' && Array.isArray(scope[f.key])) {
        for (const row of scope[f.key] as RecordData[]) visit(f.fields ?? [], row);
      }
    }
  };
  visit(allFields(schema), data);
  return out;
}

export function slugifyKey(label: string, existing: Set<string>): string {
  const base =
    label
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^[^a-z]+/, '')
      .slice(0, 32) || 'campo';
  let key = base;
  let i = 2;
  while (existing.has(key)) key = `${base}_${i++}`;
  return key;
}

export const RECORD_STATUSES = ['draft', 'in_review', 'returned', 'approved', 'rejected', 'cancelled'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export const RECORD_STATUS_LABELS: Record<RecordStatus, string> = {
  draft: 'Borrador',
  in_review: 'En revisión',
  returned: 'Devuelta',
  approved: 'Aprobada',
  rejected: 'Rechazada',
  cancelled: 'Cancelada',
};
