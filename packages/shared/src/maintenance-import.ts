import type { RecordData } from './forms.ts';
import type { InterventionInput } from './maintenance.ts';

/**
 * Importación de un REPORTE DE FALLOS en Excel (formato del taller).
 * El servidor lee el archivo y devuelve esta vista previa; nada se guarda hasta
 * que una persona revisa y confirma los datos ambiguos.
 */
export interface ImportIssue {
  key: string;
  level: 'decision' | 'warning' | 'info';
  message: string;
  /** Opciones posibles cuando level = 'decision'. */
  options?: { value: string; label: string }[];
  suggested?: string | null;
}

export interface ImportRow {
  /** Fila de origen en la hoja (y filas de continuación unidas). */
  sourceRow: number;
  continuationRows: number[];
  code: number | null;
  systemText: string | null;
  failure: string | null;
  solution: string | null;
  workshop: string | null;
  cost: number | null;
  candidates: { catalog: string | null; printed: string | null; byText: string | null };
  suggested: string | null;
}

export interface ImportPreview {
  sheetName: string;
  ignoredSheets: { name: string; reason: string }[];
  legendScheme: 'catalog' | 'printed' | 'unknown';
  originalFolio: string | null;
  header: {
    unitNumber: string | null;
    plates: string | null;
    km: number | null;
    reportDate: string | null;
    repairDate: string | null;
    reportTime: string | null;
    driver: string | null;
    routeClient: string | null;
    location: string | null;
    sameFailureRaw: string | null;
    reportTypes: string[];
    relayUnitNumber: string | null;
    relayReason: string | null;
    expensesPresent: boolean;
    expenses: { gasto_vf: number | null; gasto_vc: number | null; gasto_vt: number | null; gasto_gen: number | null };
    accidentDescription: string | null;
    accidentCauses: string[];
    accidentOther: string | null;
    damages: Record<'dano_vehiculo_empresa' | 'danos_terceros' | 'danos_personas' | 'autoridad' | 'seguro', { answer: 'si' | 'no' | null; detail: string | null }>;
    observations: string | null;
    reporto: string | null;
    recibio: string | null;
    choferConforme: string | null;
  };
  rows: ImportRow[];
  issues: ImportIssue[];
}

export interface ImportDraft {
  data: RecordData;
  interventions: InterventionInput[];
  /** Filas que todavía no tienen sistema: deben resolverse antes de importar. */
  unresolvedRows: number[];
}

/**
 * Convierte la vista previa + las decisiones de la persona en los datos del
 * borrador y sus trabajos. No interpreta nada que el archivo no diga:
 * - «MISMA FALLA» con un número solo se usa como kilometraje si así se decidió.
 * - Los nombres escritos en las casillas de firma se guardan como nombres, no como firmas.
 * - Un costo vacío queda pendiente (null), nunca en cero.
 * - La mano de obra del Excel no viene separada: el texto se conserva como solución.
 */
export function buildImportDraft(
  preview: ImportPreview,
  decisions: Record<string, string>,
  units: { unitId: string | null; relayUnitId: string | null },
  workshopTypes: Record<number, 'internal' | 'external'> = {},
): ImportDraft {
  const h = preview.header;
  const data: RecordData = { estado_operativo: 'reportada' };
  const notes: string[] = [];
  const put = (key: string, value: unknown) => {
    if (value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) data[key] = value;
  };
  put('unidad', units.unitId);
  put('placas', h.plates);
  put('km_actual', h.km);
  put('fecha_reporte', h.reportDate);
  put('hora_reporte', h.reportTime);
  put('chofer', h.driver);
  put('ruta_cliente', h.routeClient);
  put('ubicacion', h.location);

  const same = h.sameFailureRaw?.trim() ?? '';
  const sameNorm = same.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (sameNorm === 'SI') put('reincidencia', 'si');
  else if (sameNorm === 'NO') put('reincidencia', 'no');
  else if (same) {
    const decision = decisions.misma_falla;
    if (decision === 'km_anterior') {
      put('reincidencia', 'si');
      const km = Number(same.replace(/[,\s]/g, ''));
      if (Number.isFinite(km) && km >= 0) put('km_falla_anterior', km);
      else notes.push(`«Misma falla» en el archivo: ${same}`);
    } else {
      if (decision === 'si') put('reincidencia', 'si');
      notes.push(`«Misma falla» en el archivo: ${same} (sin interpretar)`);
    }
  }

  put('tipo_reporte', h.reportTypes);
  if (h.reportTypes.includes('relevo')) {
    put('unidad_relevo', units.relayUnitId);
    put('motivo_relevo', h.relayReason);
    if (h.relayUnitNumber && !units.relayUnitId) notes.push(`Unidad de relevo en el archivo: ${h.relayUnitNumber} (no está en el catálogo)`);
  }
  put('fecha_reparacion', h.repairDate);
  if (h.expensesPresent) for (const [k, v] of Object.entries(h.expenses)) put(k, v);

  if (h.reportTypes.includes('accidente')) {
    put('accidente_descripcion', h.accidentDescription);
    put('accidente_causa', h.accidentCauses);
    put('accidente_causa_otro', h.accidentOther);
    for (const [k, v] of Object.entries(h.damages)) {
      put(k, v.answer);
      if (v.answer === 'si') put(`${k}_detalle`, v.detail);
    }
  }

  put('reporto', h.reporto);
  put('recibio', h.recibio);
  // El nombre escrito en «chofer conforme» no prueba conformidad: se guarda solo el nombre.
  put('chofer_conforme_nombre', h.choferConforme);
  if (preview.originalFolio) notes.push(`Folio en papel: ${preview.originalFolio}`);
  const obs = [h.observations, ...notes].filter(Boolean).join('\n');
  put('observaciones', obs.slice(0, 3000));

  const interventions: InterventionInput[] = [];
  const unresolvedRows: number[] = [];
  for (const row of preview.rows) {
    const systemId = decisions[`sistema_${row.sourceRow}`] || row.suggested;
    if (!systemId) { unresolvedRows.push(row.sourceRow); continue; }
    const external = workshopTypes[row.sourceRow] === 'external' && Boolean(row.workshop);
    interventions.push({
      systemId,
      failureDescription: row.failure,
      solution: row.solution,
      laborDescription: null,
      workshopType: external ? 'external' : 'internal',
      workshopName: row.workshop,
      costAmount: row.cost,
      sourceCode: row.code === null ? null : String(row.code),
      sourceText: [row.systemText, row.continuationRows.length ? `filas ${[row.sourceRow, ...row.continuationRows].join(', ')}` : `fila ${row.sourceRow}`].filter(Boolean).join(' · ').slice(0, 500),
    });
  }
  return { data, interventions, unresolvedRows };
}
