/**
 * Reporte de fallas, mantenimiento y reparaciones de unidades (taller).
 *
 * El encabezado del reporte (unidad, tipo, gastos, accidente, conformidad) es
 * una respuesta normal de un formulario dinámico de tipo "maintenance".
 * Las intervenciones (fallas y trabajos) viven en su propia tabla porque cada
 * una tiene autor, fechas y costo propios y se agregan después del envío sin
 * reiniciar la aprobación administrativa. Este archivo lo usan el navegador y
 * la API: catálogo de sistemas, plantilla, contrato mínimo, cálculos y checklist.
 */
import { z } from 'zod';
import type { FormSchema, RecordData } from './forms.ts';

// ---------------------------------------------------------------------
// Catálogo de sistemas (hoja "Catalogo" del Excel: 26 sistemas)
// ---------------------------------------------------------------------

export interface MaintenanceSystem {
  /** Identificador interno estable. Nunca cambia aunque cambie la numeración. */
  id: string;
  /** Número de la hoja "Catalogo" (1 a 26). */
  catalogNo: number;
  label: string;
  /**
   * Número impreso en la leyenda de la hoja "Reporte" (numeración alternativa
   * de 23 sistemas). null = el sistema no aparece en esa leyenda.
   */
  printedNo: number | null;
}

/** Debe coincidir con la tabla public.maintenance_systems (migración 002500). */
export const MAINTENANCE_SYSTEMS: readonly MaintenanceSystem[] = [
  { id: 'aire_acondicionado', catalogNo: 1, label: 'Aire acondicionado', printedNo: 1 },
  { id: 'termoking_preventivo', catalogNo: 2, label: 'Mant. Termoking preventivo', printedNo: null },
  { id: 'termoking_correctivo', catalogNo: 3, label: 'Mant. Termoking correctivo', printedNo: null },
  { id: 'hojalateria_pintura', catalogNo: 4, label: 'Hojalatería y pintura', printedNo: 2 },
  { id: 'llantas_nuevas', catalogNo: 5, label: 'Llantas nuevas', printedNo: 3 },
  { id: 'llantas_renovadas', catalogNo: 6, label: 'Llantas renovadas', printedNo: null },
  { id: 'rotulacion', catalogNo: 7, label: 'Rotulación', printedNo: 4 },
  { id: 'frenos', catalogNo: 8, label: 'Sistema de frenos', printedNo: 5 },
  { id: 'enfriamiento', catalogNo: 9, label: 'Sistema de enfriamiento', printedNo: 8 },
  { id: 'inyeccion', catalogNo: 10, label: 'Sistema de inyección', printedNo: 9 },
  { id: 'lubricacion', catalogNo: 11, label: 'Sistema de lubricación', printedNo: 10 },
  { id: 'electrico', catalogNo: 12, label: 'Sistema eléctrico', printedNo: 11 },
  { id: 'hidraulico', catalogNo: 13, label: 'Sistema hidráulico', printedNo: 12 },
  { id: 'mantenimiento_agencia', catalogNo: 14, label: 'Mantenimiento agencia', printedNo: 13 },
  { id: 'suspension_muelles', catalogNo: 15, label: 'Suspensión y muelles', printedNo: 14 },
  { id: 'reparacion_accidente', catalogNo: 16, label: 'Reparación por accidente', printedNo: 15 },
  { id: 'escape', catalogNo: 17, label: 'Sistema de escape', printedNo: 16 },
  { id: 'motor', catalogNo: 18, label: 'Motor', printedNo: 17 },
  { id: 'direccion', catalogNo: 19, label: 'Dirección', printedNo: 18 },
  { id: 'clutch', catalogNo: 20, label: 'Clutch', printedNo: 19 },
  { id: 'transmision', catalogNo: 21, label: 'Transmisión', printedNo: 20 },
  { id: 'traccion', catalogNo: 22, label: 'Tracción', printedNo: 21 },
  { id: 'ejes', catalogNo: 23, label: 'Ejes', printedNo: 22 },
  { id: 'tapiceria', catalogNo: 24, label: 'Tapicería', printedNo: 23 },
  { id: 'mantenimiento_llantas', catalogNo: 25, label: 'Mantenimiento de llantas', printedNo: 24 },
  { id: 'grua_arrastre', catalogNo: 26, label: 'Servicio de grúa y arrastres', printedNo: 25 },
];

export const MAINTENANCE_SYSTEM_IDS = MAINTENANCE_SYSTEMS.map((s) => s.id) as [string, ...string[]];
export function systemById(id: string | null | undefined): MaintenanceSystem | undefined {
  return MAINTENANCE_SYSTEMS.find((s) => s.id === id);
}
export function systemLabel(id: string | null | undefined): string {
  return systemById(id)?.label ?? (id ? id : 'Sin sistema');
}

// ---------------------------------------------------------------------
// Opciones del formato
// ---------------------------------------------------------------------

export const REPORT_TYPES = [
  { value: 'auxilio_ruta', label: 'Auxilio de ruta' },
  { value: 'accidente', label: 'Accidente' },
  { value: 'fallo', label: 'Fallo' },
  { value: 'relevo', label: 'Unidad de relevo' },
] as const;
export type ReportType = (typeof REPORT_TYPES)[number]['value'];

/** Estado operativo de la reparación (separado del estado de aprobación). */
export const OPERATIONAL_STATUSES = [
  { value: 'reportada', label: 'Reportada', color: '#64748b' },
  { value: 'en_diagnostico', label: 'En diagnóstico', color: '#2563eb' },
  { value: 'en_reparacion', label: 'En reparación', color: '#7c3aed' },
  { value: 'esperando_refacciones', label: 'Esperando refacciones', color: '#d97706' },
  { value: 'terminada', label: 'Terminada', color: '#16a34a' },
  { value: 'cancelada', label: 'Cancelada', color: '#475569' },
] as const;
export type OperationalStatus = (typeof OPERATIONAL_STATUSES)[number]['value'];
export const OPEN_OPERATIONAL_STATUSES: OperationalStatus[] = ['reportada', 'en_diagnostico', 'en_reparacion', 'esperando_refacciones'];
/** "Unidad en reparación": ya está en manos del taller. */
export const IN_SHOP_OPERATIONAL_STATUSES: OperationalStatus[] = ['en_diagnostico', 'en_reparacion', 'esperando_refacciones'];
export function operationalStatusLabel(v: unknown): string {
  return OPERATIONAL_STATUSES.find((s) => s.value === v)?.label ?? 'Sin estado';
}

/** Claves de seguimiento: se actualizan después del envío sin reiniciar la aprobación. */
export function trackingKeys(schema: FormSchema): string[] {
  return schema.sections.flatMap((s) => s.fields).filter((f) => f.tracking || f.type === 'status_select').map((f) => f.key);
}

/** Gastos del formato. Las abreviaturas se conservan tal cual: su significado está pendiente de confirmar. */
export const EXPENSE_KEYS = [
  { key: 'gasto_vf', label: 'V-F' },
  { key: 'gasto_vc', label: 'V-C' },
  { key: 'gasto_vt', label: 'V-T' },
  { key: 'gasto_gen', label: 'GEN.' },
] as const;

export const WORKSHOP_TYPES = [
  { value: 'internal', label: 'Taller interno' },
  { value: 'external', label: 'Proveedor externo' },
] as const;

// ---------------------------------------------------------------------
// Plantilla del formulario (se crea como borrador y se puede ajustar)
// ---------------------------------------------------------------------

/** Se reemplaza por el id real del formulario al crearlo (reporte anterior = mismo formulario). */
export const SELF_FORM_PLACEHOLDER = '00000000-0000-4000-8000-000000000000';

const yesNo = [
  { value: 'si', label: 'Sí' },
  { value: 'no', label: 'No' },
];

function damage(key: string, label: string, detailLabel = 'Detalle') {
  return [
    { key, type: 'select' as const, label, options: yesNo, width: 'half' as const },
    { key: `${key}_detalle`, type: 'text' as const, label: `${detailLabel}`, width: 'half' as const, visibleIf: { field: key, op: 'eq' as const, value: 'si' } },
  ];
}

export function buildMaintenanceTemplate(): FormSchema {
  return {
    sections: [
      {
        id: 'sec_unidad',
        title: 'Identificación y datos de la unidad',
        description: 'El folio y la empresa se asignan solos. Al elegir la unidad se completan las placas.',
        fields: [
          { key: 'unidad', type: 'relation', label: 'Número de unidad', required: true, width: 'half', relation: { target: 'fleet_unit', fill: { plates: 'placas' } } },
          { key: 'placas', type: 'text', label: 'Placas', width: 'half', validation: { maxLength: 20 } },
          { key: 'km_actual', type: 'number', label: 'Kilometraje actual', required: true, width: 'half', validation: { min: 0, max: 5000000 } },
          { key: 'fecha_reporte', type: 'date', label: 'Fecha del reporte', required: true, width: 'half' },
          { key: 'hora_reporte', type: 'time', label: 'Hora del reporte', width: 'half' },
          { key: 'chofer', type: 'text', label: 'Chofer o usuario de la unidad', width: 'half', validation: { maxLength: 120 } },
          { key: 'ruta_cliente', type: 'text', label: 'Ruta o cliente', width: 'half', validation: { maxLength: 120 } },
          { key: 'ubicacion', type: 'text', label: 'Ubicación', width: 'half', validation: { maxLength: 200 } },
          { key: 'reincidencia', type: 'select', label: '¿Es la misma falla que antes? (reincidencia)', width: 'half', options: yesNo },
          { key: 'reporte_anterior', type: 'relation', label: 'Reporte anterior', width: 'half', help: 'Folio del reporte donde se atendió la falla anterior.', relation: { target: 'record', formId: SELF_FORM_PLACEHOLDER, includeSubmitted: true }, visibleIf: { field: 'reincidencia', op: 'eq', value: 'si' } },
          { key: 'km_falla_anterior', type: 'number', label: 'Kilometraje de la falla anterior', width: 'half', help: 'Opcional. Si el formato en papel traía un número en «Misma falla», normalmente va aquí.', validation: { min: 0, max: 5000000 }, visibleIf: { field: 'reincidencia', op: 'eq', value: 'si' } },
        ],
      },
      {
        id: 'sec_tipo',
        title: 'Tipo de reporte',
        description: 'Marca todas las que apliquen (por ejemplo, un fallo que requirió unidad de relevo).',
        fields: [
          { key: 'tipo_reporte', type: 'multiselect', label: 'Tipo de reporte', required: true, options: REPORT_TYPES.map((t) => ({ ...t })) },
          { key: 'unidad_relevo', type: 'relation', label: 'Unidad de relevo', required: true, width: 'half', relation: { target: 'fleet_unit' }, visibleIf: { field: 'tipo_reporte', op: 'eq', value: 'relevo' } },
          { key: 'motivo_relevo', type: 'textarea', label: 'Motivo del relevo', required: true, visibleIf: { field: 'tipo_reporte', op: 'eq', value: 'relevo' }, validation: { maxLength: 1000 } },
        ],
      },
      {
        id: 'sec_seguimiento',
        title: 'Seguimiento del taller',
        description: 'Las fallas y trabajos se registran como intervenciones debajo del formulario.',
        fields: [
          { key: 'estado_operativo', type: 'status_select', label: 'Estado de la reparación', width: 'half', defaultValue: 'reportada', options: OPERATIONAL_STATUSES.map((s) => ({ ...s })) },
          { key: 'fecha_ingreso_taller', tracking: true, type: 'date', label: 'Fecha de ingreso al taller', width: 'half', help: 'Opcional. Permite medir la estancia real en taller.', validation: { notBefore: ['fecha_reporte'] } },
          { key: 'fecha_reparacion', tracking: true, type: 'date', label: 'Fecha de reparación', width: 'half', help: 'Días en reparación = fecha de reparación − fecha del reporte (igual que el Excel).', validation: { notBefore: ['fecha_ingreso_taller', 'fecha_reporte'] } },
        ],
      },
      {
        id: 'sec_gastos',
        title: 'Gastos',
        description: 'Abreviaturas del formato original. Deja vacío lo que aún no se conoce: vacío no es cero.',
        fields: [
          ...EXPENSE_KEYS.map((e) => ({ key: e.key, tracking: true, type: 'currency' as const, label: e.label, width: 'half' as const, validation: { min: 0 } })),
          { key: 'total_gastos', type: 'calculated', label: 'Total de gastos capturados', width: 'half', calc: { formula: 'sum', args: EXPENSE_KEYS.map((e) => e.key) } },
        ],
      },
      {
        id: 'sec_accidente',
        title: 'Reporte de accidente',
        description: 'Solo aplica cuando el tipo de reporte incluye «Accidente».',
        visibleIf: { field: 'tipo_reporte', op: 'eq', value: 'accidente' },
        fields: [
          { key: 'accidente_descripcion', type: 'textarea', label: 'Describe cómo ocurrió el accidente', required: true, validation: { maxLength: 3000 } },
          { key: 'accidente_causa', type: 'multiselect', label: 'Causado por', options: [{ value: 'colision', label: 'Colisión' }, { value: 'volcadura', label: 'Volcadura' }, { value: 'otro', label: 'Otro' }] },
          { key: 'accidente_causa_otro', type: 'text', label: 'Otra causa', visibleIf: { field: 'accidente_causa', op: 'eq', value: 'otro' } },
          ...damage('dano_vehiculo_empresa', 'Daños a vehículo propiedad de la empresa'),
          ...damage('danos_terceros', 'Daños materiales a terceros'),
          ...damage('danos_personas', 'Daños a personas'),
          ...damage('autoridad', 'Tomó conocimiento la autoridad', 'Detalle / No. de reporte'),
          ...damage('seguro', 'Intervino el seguro de la compañía', 'Detalle / No. de siniestro'),
          { key: 'accidente_evidencias', type: 'file', label: 'Evidencias del accidente', maxFiles: 10 },
        ],
      },
      {
        id: 'sec_conformidad',
        title: 'Observaciones y conformidad',
        fields: [
          { key: 'observaciones', tracking: true, type: 'textarea', label: 'Observaciones generales', validation: { maxLength: 3000 } },
          { key: 'reporto', type: 'text', label: 'Reportó (nombre)', width: 'half' },
          { key: 'recibio', tracking: true, type: 'text', label: 'Recibió (nombre)', width: 'half' },
          { key: 'fecha_recepcion', tracking: true, type: 'date', label: 'Fecha de recepción', width: 'half', validation: { notBefore: ['fecha_reporte'] } },
          { key: 'chofer_conforme', tracking: true, type: 'select', label: 'Chofer conforme', width: 'half', options: [...yesNo, { value: 'pendiente', label: 'Pendiente' }] },
          { key: 'chofer_conforme_nombre', tracking: true, type: 'text', label: 'Nombre del chofer que da conformidad', width: 'half' },
          { key: 'fecha_conformidad', tracking: true, type: 'date', label: 'Fecha de conformidad', width: 'half', validation: { notBefore: ['fecha_reporte'] } },
          { key: 'constancia_conformidad', type: 'file', label: 'Constancia de conformidad (foto del formato firmado)', maxFiles: 3, help: 'Es una constancia del documento firmado en papel. No es una firma electrónica certificada.' },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------
// Contrato mínimo: lo que los reportes y exportaciones necesitan encontrar
// ---------------------------------------------------------------------

const CONTRACT: { key: string; type: string; target?: string; options?: readonly string[] }[] = [
  { key: 'unidad', type: 'relation', target: 'fleet_unit' },
  { key: 'fecha_reporte', type: 'date' },
  { key: 'tipo_reporte', type: 'multiselect', options: REPORT_TYPES.map((t) => t.value) },
  { key: 'estado_operativo', type: 'status_select', options: OPERATIONAL_STATUSES.map((s) => s.value) },
  { key: 'fecha_reparacion', type: 'date' },
  ...EXPENSE_KEYS.map((e) => ({ key: e.key, type: 'currency' })),
];

/** Errores si un formulario de taller perdió campos que usan los reportes (se revisa al publicar). */
export function maintenanceContractErrors(schema: FormSchema): string[] {
  const fields = schema.sections.flatMap((s) => s.fields);
  const errors: string[] = [];
  for (const c of CONTRACT) {
    const f = fields.find((x) => x.key === c.key);
    if (!f) { errors.push(`Falta el campo con clave «${c.key}», que usan los reportes de taller`); continue; }
    if (f.type !== c.type) errors.push(`El campo «${c.key}» debe ser de tipo ${c.type}`);
    if (c.target && f.relation?.target !== c.target) errors.push(`El campo «${c.key}» debe relacionarse con el catálogo de unidades`);
    if (c.options) for (const o of c.options) if (!f.options?.some((x) => x.value === o)) errors.push(`El campo «${c.key}» debe conservar la opción «${o}»`);
  }
  return errors;
}

// ---------------------------------------------------------------------
// Intervenciones
// ---------------------------------------------------------------------

const money = z.union([z.number(), z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Importe no válido').transform(Number)])
  .refine((n) => Number.isFinite(n) && n >= 0, 'El importe no puede ser negativo')
  .refine((n) => n <= 99_999_999, 'Importe demasiado grande');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida');
const text = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres`).optional().nullable().transform((v) => (v ? v : null));

export const interventionInputSchema = z.object({
  systemId: z.enum(MAINTENANCE_SYSTEM_IDS, { message: 'Selecciona el sistema o tipo de trabajo' }),
  failureDescription: text(3000),
  diagnosis: text(3000),
  solution: text(3000),
  /** MANO DE OBRA: descripción del trabajo realizado (no es un importe). */
  laborDescription: text(5000),
  responsibleMemberId: z.uuid().optional().nullable(),
  responsibleName: text(120),
  workshopType: z.enum(['internal', 'external']).default('internal'),
  workshopName: text(160),
  startedOn: isoDate.optional().nullable(),
  finishedOn: isoDate.optional().nullable(),
  /** null = costo pendiente de capturar (no es cero). */
  costAmount: money.optional().nullable(),
  partsAmount: money.optional().nullable(),
  laborAmount: money.optional().nullable(),
  sourceCode: text(40),
  sourceText: text(500),
}).superRefine((v, ctx) => {
  if (v.startedOn && v.finishedOn && v.finishedOn < v.startedOn) {
    ctx.addIssue({ code: 'custom', path: ['finishedOn'], message: 'La fecha de término no puede ser anterior a la de inicio' });
  }
  const hasParts = v.partsAmount !== undefined && v.partsAmount !== null;
  const hasLabor = v.laborAmount !== undefined && v.laborAmount !== null;
  if (hasParts !== hasLabor) {
    ctx.addIssue({ code: 'custom', path: [hasParts ? 'laborAmount' : 'partsAmount'], message: 'Si desglosas el costo, captura refacciones y mano de obra' });
  }
  if (!v.failureDescription && !v.solution && !v.laborDescription && !v.diagnosis) {
    ctx.addIssue({ code: 'custom', path: ['failureDescription'], message: 'Describe la falla o el trabajo realizado' });
  }
  if (v.workshopType === 'external' && !v.workshopName) {
    ctx.addIssue({ code: 'custom', path: ['workshopName'], message: 'Escribe el nombre del proveedor externo' });
  }
});
export type InterventionInput = z.input<typeof interventionInputSchema>;
export type InterventionClean = z.output<typeof interventionInputSchema>;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Costo de una partida. Si hay desglose, el costo es refacciones + mano de obra
 * (lo que se capture como total se ignora): así nunca se suma dos veces.
 */
export function interventionCost(v: { costAmount?: number | null; partsAmount?: number | null; laborAmount?: number | null }): number | null {
  if (v.partsAmount !== undefined && v.partsAmount !== null && v.laborAmount !== undefined && v.laborAmount !== null) {
    return round2(Number(v.partsAmount) + Number(v.laborAmount));
  }
  return v.costAmount === undefined || v.costAmount === null ? null : round2(Number(v.costAmount));
}

export interface InterventionRow {
  id: string;
  seq: number;
  systemId: string;
  failureDescription: string | null;
  diagnosis: string | null;
  solution: string | null;
  laborDescription: string | null;
  responsibleMemberId: string | null;
  responsibleName: string | null;
  workshopType: 'internal' | 'external';
  workshopName: string | null;
  startedOn: string | null;
  finishedOn: string | null;
  costAmount: number | null;
  partsAmount: number | null;
  laborAmount: number | null;
  sourceCode: string | null;
  sourceText: string | null;
  version: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedByName: string | null;
  updatedAt: string;
  canEdit: boolean;
  files: { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }[];
}

export interface MaintenanceTotals {
  /** Suma de partidas con costo capturado. */
  repairTotal: number;
  /** Partidas sin costo capturado (el total está incompleto si es > 0). */
  repairPending: number;
  interventions: number;
  expensesTotal: number;
  /** Gastos del formato sin capturar (de 4). */
  expensesMissing: number;
  /** Reparación + gastos; solo es definitivo si no hay pendientes. */
  grandTotal: number;
  complete: boolean;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Totales sin duplicar: cada partida cuenta una vez; los gastos son del reporte, no de las partidas. */
export function maintenanceTotals(data: RecordData, interventions: { costAmount: number | null; partsAmount?: number | null; laborAmount?: number | null }[]): MaintenanceTotals {
  let repairTotal = 0;
  let repairPending = 0;
  for (const i of interventions) {
    const c = interventionCost(i);
    if (c === null) repairPending += 1;
    else repairTotal += c;
  }
  let expensesTotal = 0;
  let expensesMissing = 0;
  for (const e of EXPENSE_KEYS) {
    const n = num(data[e.key]);
    if (n === null) expensesMissing += 1;
    else expensesTotal += n;
  }
  repairTotal = round2(repairTotal);
  expensesTotal = round2(expensesTotal);
  return {
    repairTotal, repairPending, interventions: interventions.length, expensesTotal, expensesMissing,
    grandTotal: round2(repairTotal + expensesTotal), complete: repairPending === 0 && expensesMissing === 0,
  };
}

function daysBetween(a: unknown, b: unknown): number | null {
  if (typeof a !== 'string' || typeof b !== 'string') return null;
  const da = Date.parse(`${a}T00:00:00Z`);
  const db = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(da) || Number.isNaN(db)) return null;
  return Math.round((db - da) / 86_400_000);
}

/**
 * Días. "Días en reparación" conserva la definición del Excel:
 * fecha de reparación − fecha del reporte. "Días en taller" usa la fecha de ingreso.
 * "Días abiertos" solo aplica mientras no haya fecha de reparación.
 */
export function maintenanceDays(data: RecordData, today: string) {
  return {
    daysInRepair: daysBetween(data.fecha_reporte, data.fecha_reparacion),
    daysInShop: daysBetween(data.fecha_ingreso_taller, data.fecha_reparacion),
    daysOpen: data.fecha_reparacion ? null : daysBetween(data.fecha_reporte, today),
  };
}

/** Qué falta para dar el reporte por terminado. */
export function maintenanceChecklist(data: RecordData, interventions: InterventionRow[] | { laborDescription: string | null; solution: string | null; costAmount: number | null; partsAmount?: number | null; laborAmount?: number | null }[]) {
  const items: { key: string; label: string; done: boolean }[] = [
    { key: 'unidad', label: 'Unidad, kilometraje y fecha del reporte', done: Boolean(data.unidad && num(data.km_actual) !== null && data.fecha_reporte) },
    { key: 'intervenciones', label: 'Al menos una falla o trabajo registrado', done: interventions.length > 0 },
    { key: 'mano_obra', label: 'Mano de obra descrita en cada trabajo', done: interventions.length > 0 && interventions.every((i) => Boolean(i.laborDescription)) },
    { key: 'solucion', label: 'Solución aplicada en cada trabajo', done: interventions.length > 0 && interventions.every((i) => Boolean(i.solution)) },
    { key: 'costos', label: 'Costo capturado en cada trabajo', done: interventions.length > 0 && interventions.every((i) => interventionCost(i) !== null) },
    { key: 'gastos', label: 'Gastos V-F, V-C, V-T y GEN. capturados', done: EXPENSE_KEYS.every((e) => num(data[e.key]) !== null) },
    { key: 'fecha_reparacion', label: 'Fecha de reparación', done: Boolean(data.fecha_reparacion) },
    { key: 'estado', label: 'Estado de la reparación «Terminada»', done: data.estado_operativo === 'terminada' },
    { key: 'conformidad', label: 'Conformidad del chofer', done: data.chofer_conforme === 'si' },
  ];
  return { items, missing: items.filter((i) => !i.done) };
}

// ---------------------------------------------------------------------
// Consulta para Operaciones y Dirección
// ---------------------------------------------------------------------

export const maintenanceQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  formId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  systemId: z.enum(MAINTENANCE_SYSTEM_IDS).optional(),
  responsible: z.string().trim().max(120).optional(),
  workshop: z.string().trim().max(120).optional(),
  reportType: z.enum(['auxilio_ruta', 'accidente', 'fallo', 'relevo']).optional(),
  operationalStatus: z.enum(['reportada', 'en_diagnostico', 'en_reparacion', 'esperando_refacciones', 'terminada', 'cancelada', 'abiertos']).optional(),
  status: z.enum(['draft', 'in_review', 'returned', 'approved', 'rejected', 'cancelled']).optional(),
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['fecha_reporte', 'updated_at', 'folio', 'total']).default('fecha_reporte'),
  dir: z.enum(['asc', 'desc']).default('desc'),
}).refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'La fecha final no puede ser anterior a la inicial', path: ['to'] });
export type MaintenanceQuery = z.infer<typeof maintenanceQuerySchema>;

export interface MaintenanceReportRow {
  id: string;
  folio: string;
  formId: string;
  formName: string;
  status: 'draft' | 'in_review' | 'returned' | 'approved' | 'rejected' | 'cancelled';
  operationalStatus: string | null;
  unitId: string | null;
  unitNumber: string | null;
  plates: string | null;
  reportDate: string | null;
  repairDate: string | null;
  reportTypes: string[];
  systems: string[];
  responsibles: string[];
  workshops: string[];
  interventions: number;
  repairTotal: number;
  repairPending: number;
  expensesTotal: number | null;
  expensesMissing: number;
  daysInRepair: number | null;
  daysOpen: number | null;
  ownerName: string;
  updatedAt: string;
  version: number;
  /** Solo en exportación de detalle. */
  items?: (Omit<InterventionRow, 'canEdit' | 'files' | 'version' | 'createdBy' | 'updatedByName' | 'updatedAt' | 'responsibleMemberId'> & { responsibleLabel: string | null })[];
  data?: RecordData;
}

export interface MaintenanceKpis {
  period: { from: string | null; to: string | null };
  openReports: number;
  unitsInShop: number;
  repairCost: number;
  repairPending: number;
  expensesTotal: number;
  avgRepairDays: number | null;
  avgRepairSample: number;
  recurring: { unitId: string; unitNumber: string; systemId: string; reports: number }[];
  reincidenceFlagged: number;
}

export interface FleetUnit {
  id: string;
  unitNumber: string;
  plates: string | null;
  description: string | null;
  isActive: boolean;
}

export const saveFleetUnitSchema = z.object({
  unitNumber: z.string().trim().min(1, 'Escribe el número de unidad').max(20),
  plates: z.string().trim().max(20).optional().nullable().transform((v) => (v ? v.toUpperCase() : null)),
  description: z.string().trim().max(160).optional().nullable().transform((v) => (v ? v : null)),
  isActive: z.boolean().default(true),
});
