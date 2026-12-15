/**
 * Lectura del formato "REPORTE DE FALLAS, MANTENIMIENTO Y ACCIDENTES DE UNIDAD"
 * (Excel con hojas Reporte, Ejemplo, Catalogo e Instrucciones).
 *
 * No es un importador genérico: busca las etiquetas de ESTE formato y devuelve
 * una vista previa con las ambigüedades que la persona debe confirmar antes de
 * crear el borrador. Nunca decide por su cuenta:
 *  - la numeración de sistemas (catálogo de 26 vs. leyenda impresa),
 *  - el significado de un número en "MISMA FALLA",
 *  - si una fila sin número es continuación o un trabajo nuevo (se propone continuación).
 * La hoja "Ejemplo" contiene datos ficticios y no se importa.
 */
import ExcelJS from 'exceljs';
import { MAINTENANCE_SYSTEMS, type ImportIssue, type ImportPreview, type ImportRow, type MaintenanceSystem } from '@ikaris/shared';

export type { ImportIssue, ImportRow, ImportPreview } from '@ikaris/shared';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

function cellText(v: ExcelJS.CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim() || null;
    if ('formula' in v || 'sharedFormula' in v) {
      const r = (v as ExcelJS.CellFormulaValue).result;
      if (r === undefined || r === null || typeof r === 'object') return null;
      return String(r).trim() || null;
    }
    if ('text' in v) return String((v as ExcelJS.CellHyperlinkValue).text).trim() || null;
  }
  return null;
}

/** Celda "propia" (no la copia de una celda combinada). */
function own(ws: ExcelJS.Worksheet, row: number, col: number): ExcelJS.Cell | null {
  const c = ws.getCell(row, col);
  if (c.isMerged && c.master.address !== c.address) return null;
  return c;
}
function valueAt(ws: ExcelJS.Worksheet, row: number, col: number): ExcelJS.CellValue {
  return own(ws, row, col)?.value ?? null;
}
function textAt(ws: ExcelJS.Worksheet, row: number, col: number): string | null {
  return cellText(valueAt(ws, row, col));
}
function isFormula(v: ExcelJS.CellValue): boolean {
  return typeof v === 'object' && v !== null && ('formula' in v || 'sharedFormula' in v);
}
function numberAt(ws: ExcelJS.Worksheet, row: number, col: number): number | null {
  const v = valueAt(ws, row, col);
  const raw = typeof v === 'object' && v !== null && 'result' in v ? (v as ExcelJS.CellFormulaValue).result : v;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw.replace(/[$,\s]/g, '')))) return Number(raw.replace(/[$,\s]/g, ''));
  return null;
}
function dateAt(ws: ExcelJS.Worksheet, row: number, col: number): string | null {
  const v = valueAt(ws, row, col);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const t = cellText(v);
  const m = t?.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
}
function timeAt(ws: ExcelJS.Worksheet, row: number, col: number): string | null {
  const v = valueAt(ws, row, col);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const mins = Math.round(v * 24 * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }
  const t = cellText(v);
  return t && /^([01]?\d|2[0-3]):[0-5]\d/.test(t) ? t.slice(0, 5).padStart(5, '0') : null;
}

/** Busca la primera celda cuyo texto normalizado sea (o empiece con) la etiqueta. */
function find(ws: ExcelJS.Worksheet, label: string, opts: { exact?: boolean; fromRow?: number } = {}): { row: number; col: number } | null {
  const target = norm(label);
  for (let r = opts.fromRow ?? 1; r <= ws.rowCount; r++) {
    for (let c = 1; c <= Math.max(ws.columnCount, 8); c++) {
      const t = textAt(ws, r, c);
      if (!t) continue;
      const n = norm(t);
      if (opts.exact ? n === target : n.startsWith(target)) return { row: r, col: c };
    }
  }
  return null;
}
/** Valor a la derecha de una etiqueta (primera celda propia con contenido, sin saltar a otra etiqueta). */
function rightOf(ws: ExcelJS.Worksheet, label: string): string | null {
  const at = find(ws, label, { exact: true });
  return at ? textAt(ws, at.row, at.col + 1) : null;
}
function rightNumber(ws: ExcelJS.Worksheet, label: string): number | null {
  const at = find(ws, label, { exact: true });
  return at ? numberAt(ws, at.row, at.col + 1) : null;
}
function rightDate(ws: ExcelJS.Worksheet, label: string, kind: 'date' | 'time' = 'date'): string | null {
  const at = find(ws, label, { exact: true });
  if (!at) return null;
  return kind === 'date' ? dateAt(ws, at.row, at.col + 1) : timeAt(ws, at.row, at.col + 1);
}
const isX = (t: string | null) => Boolean(t && norm(t) === 'X');

/** Compara un texto libre ("Inyeccion", "Electrico") con el catálogo. */
export function matchSystemText(text: string | null): MaintenanceSystem | null {
  if (!text) return null;
  const n = norm(text).replace(/^SIST(EMA)?\.? (DE )?/, '');
  if (n.length < 3) return null;
  const hits = MAINTENANCE_SYSTEMS.filter((s) => {
    const l = norm(s.label).replace(/^SIST(EMA)?\.? (DE )?/, '');
    return l === n || l.startsWith(n) || n.startsWith(l);
  });
  return hits.length === 1 ? hits[0]! : null;
}

/** Detecta qué numeración usa la leyenda impresa de la hoja (catálogo o alternativa). */
function detectLegend(ws: ExcelJS.Worksheet): 'catalog' | 'printed' | 'unknown' {
  for (let r = 1; r <= ws.rowCount; r++) {
    for (let c = 1; c <= 8; c++) {
      const t = textAt(ws, r, c);
      const m = t?.match(/^(\d{1,2})\.\s*(.+)$/);
      if (!m) continue;
      const sys = matchSystemText(m[2]!);
      if (sys?.id === 'enfriamiento') return Number(m[1]) === sys.catalogNo ? 'catalog' : Number(m[1]) === sys.printedNo ? 'printed' : 'unknown';
    }
  }
  return 'unknown';
}

const IGNORED: Record<string, string> = {
  EJEMPLO: 'Contiene datos ficticios de ejemplo; no se importan como registros reales',
  CATALOGO: 'Catálogo de sistemas (ya está en la plataforma)',
  INSTRUCCIONES: 'Instrucciones de llenado',
};

export async function parseFailureReport(buffer: Buffer): Promise<ImportPreview> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new Error('El archivo no es un Excel válido (.xlsx)');
  }
  const ignoredSheets: ImportPreview['ignoredSheets'] = [];
  let ws: ExcelJS.Worksheet | undefined;
  for (const sheet of wb.worksheets) {
    const reason = IGNORED[norm(sheet.name)];
    if (reason) { ignoredSheets.push({ name: sheet.name, reason }); continue; }
    if (!ws && find(sheet, 'DATOS DE LA UNIDAD')) ws = sheet;
    else ignoredSheets.push({ name: sheet.name, reason: 'No tiene el formato del reporte' });
  }
  if (!ws) throw new Error('No se encontró la hoja «Reporte» con el formato de reporte de fallas');

  const issues: ImportIssue[] = [];
  const legendScheme = detectLegend(ws);

  // Folio impreso: debajo de la etiqueta FOLIO (no se usa: la plataforma asigna el suyo)
  const folioAt = find(ws, 'FOLIO', { exact: true });
  const originalFolio = folioAt ? textAt(ws, folioAt.row + 1, folioAt.col) : null;
  if (originalFolio) issues.push({ key: 'folio', level: 'info', message: `El folio del Excel (${originalFolio}) se guarda como referencia; la plataforma asigna un folio nuevo.` });

  const unitRaw = rightOf(ws, 'No. UNIDAD');
  const platesRaw = rightOf(ws, 'PLACAS');
  if (platesRaw && /^\d+$/.test(platesRaw)) {
    issues.push({ key: 'placas', level: 'warning', message: `Las placas «${platesRaw}» solo tienen números. Verifica que sean correctas.` });
  }
  const sameFailureRaw = rightOf(ws, 'MISMA FALLA');
  if (sameFailureRaw && !['SI', 'NO'].includes(norm(sameFailureRaw))) {
    issues.push({
      key: 'misma_falla', level: 'decision',
      message: `«MISMA FALLA» contiene «${sameFailureRaw}», que no es Sí/No. Podría ser el kilometraje de una falla anterior.`,
      options: [
        { value: 'km_anterior', label: `Es reincidencia: guardar ${sameFailureRaw} como kilometraje de la falla anterior` },
        { value: 'si', label: 'Es reincidencia, pero el número no es un kilometraje (se guarda en observaciones)' },
        { value: 'desconocido', label: 'No se sabe: dejar la reincidencia sin contestar (se guarda en observaciones)' },
      ],
      suggested: null,
    });
  }

  // Tipo de reporte: X a la derecha de cada opción (pueden coexistir varias)
  const types: string[] = [];
  for (const [label, value] of [['AUXILIO DE RUTA', 'auxilio_ruta'], ['REPORTE DE ACCIDENTE', 'accidente'], ['REPORTE DE FALLO', 'fallo'], ['UNIDAD DE RELEVO', 'relevo']] as const) {
    const at = find(ws, label, { exact: true });
    if (at && isX(textAt(ws, at.row, at.col + 1))) types.push(value);
  }
  if (types.length === 0) issues.push({ key: 'tipo', level: 'warning', message: 'No hay ningún tipo de reporte marcado con X. Elige al menos uno antes de enviar.' });

  // Gastos
  const expensesPresent = Boolean(find(ws, 'GASTOS', { exact: true }));
  const expenses = {
    gasto_vf: expensesPresent ? rightNumber(ws, 'V-F') : null,
    gasto_vc: expensesPresent ? rightNumber(ws, 'V-C') : null,
    gasto_vt: expensesPresent ? rightNumber(ws, 'V-T') : null,
    gasto_gen: expensesPresent ? rightNumber(ws, 'GEN.') : null,
  };
  if (!expensesPresent) issues.push({ key: 'gastos', level: 'info', message: 'Este formato no trae la sección GASTOS: V-F, V-C, V-T y GEN. quedan sin capturar (no en cero).' });
  issues.push({ key: 'abreviaturas', level: 'info', message: 'Las abreviaturas V-F, V-C, V-T y GEN. se conservan tal cual; su significado está pendiente de confirmar.' });

  // Tabla de fallas
  const rows: ImportRow[] = [];
  const head = find(ws, 'SISTEMA #', { exact: true });
  const totalAt = find(ws, 'TOTAL REPARACION', { exact: true, fromRow: head?.row ?? 1 });
  if (head) {
    const end = totalAt ? totalAt.row - 1 : Math.min(ws.rowCount, head.row + 20);
    for (let r = head.row + 1; r <= end; r++) {
      const codeCell = valueAt(ws, r, 1);
      const code = numberAt(ws, r, 1);
      const bVal = valueAt(ws, r, 2);
      const systemText = isFormula(bVal) ? cellText(bVal) : textAt(ws, r, 2);
      const failure = textAt(ws, r, 3);
      const solution = textAt(ws, r, 5);
      const workshop = textAt(ws, r, 7);
      const cost = numberAt(ws, r, 8);
      const hasCode = code !== null || (cellText(codeCell) !== null);
      if (!hasCode && !systemText && !failure && !solution && !workshop && cost === null) continue;
      const prev = rows[rows.length - 1];
      if (!hasCode && !systemText && prev && cost === null && !workshop) {
        // Fila sin número ni sistema: continuación del texto de la fila anterior (no es un trabajo nuevo).
        if (failure) prev.failure = prev.failure ? `${prev.failure} ${failure}` : failure;
        if (solution) prev.solution = prev.solution ? `${prev.solution}\n${solution}` : solution;
        prev.continuationRows.push(r);
        issues.push({
          key: `continuacion_${r}`, level: 'warning',
          message: `La fila ${r} no tiene número de sistema: se unió como continuación de la fila ${prev.sourceRow} (no es un trabajo nuevo). ${solution ? `La solución «${solution}» quedó como otra línea de la misma solución.` : ''}`.trim(),
        });
        continue;
      }
      const catalog = code !== null ? MAINTENANCE_SYSTEMS.find((s) => s.catalogNo === code)?.id ?? null : null;
      const printed = code !== null ? MAINTENANCE_SYSTEMS.find((s) => s.printedNo === code)?.id ?? null : null;
      const byText = matchSystemText(systemText)?.id ?? null;
      // Si la columna SISTEMA es la fórmula del Catalogo, la numeración es la del catálogo.
      const suggested = isFormula(bVal) && catalog ? catalog : byText ?? (legendScheme === 'printed' ? printed : legendScheme === 'catalog' ? catalog : null);
      const row: ImportRow = { sourceRow: r, continuationRows: [], code, systemText, failure, solution, workshop, cost, candidates: { catalog, printed, byText }, suggested };
      rows.push(row);
      const distinct = [...new Set([catalog, printed, byText].filter(Boolean))] as string[];
      if (distinct.length > 1 || !suggested) {
        const label = (id: string) => MAINTENANCE_SYSTEMS.find((s) => s.id === id)!.label;
        issues.push({
          key: `sistema_${r}`, level: 'decision',
          message: `Fila ${r}: número ${code ?? '—'}${systemText ? ` con el texto «${systemText}»` : ''}. ` +
            `En el Catalogo el ${code} es «${catalog ? label(catalog) : 'sin sistema'}»; en la leyenda impresa es «${printed ? label(printed) : 'sin sistema'}».`,
          options: MAINTENANCE_SYSTEMS.map((s) => ({ value: s.id, label: `${s.label} (catálogo ${s.catalogNo})` })),
          suggested,
        });
      }
      if (cost === null) issues.push({ key: `costo_${r}`, level: 'info', message: `Fila ${r}: sin costo. Quedará como pendiente de capturar (no en cero).` });
      if (workshop) issues.push({ key: `taller_${r}`, level: 'info', message: `Fila ${r}: taller «${workshop}». Revisa si es taller interno o proveedor externo.` });
    }
  }
  if (rows.length) issues.push({ key: 'mano_obra', level: 'info', message: 'El formato no separa la mano de obra: «SOLUCIÓN DE FALLO» se guarda como solución. Describe la mano de obra de cada trabajo después de importar.' });

  // Accidente
  const accAt = find(ws, 'DESCRIBIR COMO FUE EL ACCIDENTE');
  const causeAt = find(ws, 'CAUSADO POR', { fromRow: accAt?.row ?? 1 });
  let accidentDescription: string | null = null;
  if (accAt) {
    const parts: string[] = [];
    const inline = textAt(ws, accAt.row, accAt.col + 1);
    if (inline) parts.push(inline);
    for (let r = accAt.row + 1; r < (causeAt?.row ?? accAt.row + 4); r++) for (let c = 1; c <= 8; c++) { const t = textAt(ws, r, c); if (t) parts.push(t); }
    accidentDescription = parts.join(' ') || null;
  }
  const accidentCauses: string[] = [];
  let accidentOther: string | null = null;
  if (causeAt) {
    for (const [label, value] of [['COLISION', 'colision'], ['VOLCADURA', 'volcadura']] as const) {
      const at = find(ws, label, { exact: true, fromRow: causeAt.row });
      if (at && at.row === causeAt.row && isX(textAt(ws, at.row, at.col + 1))) accidentCauses.push(value);
    }
    const other = find(ws, 'OTRO:', { exact: true, fromRow: causeAt.row });
    const otherText = other && other.row === causeAt.row ? textAt(ws, other.row, other.col + 1) : null;
    if (otherText) { accidentCauses.push('otro'); accidentOther = otherText; }
  }
  const damageLabels = {
    dano_vehiculo_empresa: 'DANOS A VEHICULO PROPIEDAD DE LA EMPRESA',
    danos_terceros: 'DANOS MATERIALES A TERCEROS',
    danos_personas: 'DANOS A PERSONAS',
    autoridad: 'TOMO CONOCIMIENTO LA AUTORIDAD',
    seguro: 'INTERVINO EL SEGURO DE LA COMPANIA',
  } as const;
  const damages = {} as ImportPreview['header']['damages'];
  const siCol = find(ws, 'SI', { exact: true, fromRow: causeAt?.row ?? 1 });
  for (const [key, label] of Object.entries(damageLabels) as [keyof typeof damageLabels, string][]) {
    const at = find(ws, label, { exact: true });
    let answer: 'si' | 'no' | null = null;
    let detail: string | null = null;
    if (at && siCol) {
      const si = isX(textAt(ws, at.row, siCol.col));
      const no = isX(textAt(ws, at.row, siCol.col + 1));
      answer = si && !no ? 'si' : no && !si ? 'no' : null;
      if (si && no) issues.push({ key: `dano_${key}`, level: 'warning', message: `«${label}» tiene marcados Sí y No; queda sin contestar.` });
      detail = textAt(ws, at.row, siCol.col + 2);
    }
    damages[key] = { answer, detail };
  }
  if (types.includes('accidente') && !accidentDescription) issues.push({ key: 'accidente', level: 'warning', message: 'Está marcado como accidente pero no describe cómo ocurrió.' });

  // Observaciones y firmas
  const obsAt = find(ws, 'OBSERVACIONES', { exact: true });
  const signAt = find(ws, 'REPORTO', { exact: true, fromRow: obsAt?.row ?? 1 });
  let observations: string | null = null;
  let reporto: string | null = null;
  let recibio: string | null = null;
  let choferConforme: string | null = null;
  if (signAt) {
    const recCol = find(ws, 'RECIBIO', { exact: true, fromRow: signAt.row });
    const chCol = find(ws, 'CHOFER CONFORME', { exact: true, fromRow: signAt.row });
    // Los nombres se escriben arriba de la etiqueta (en la línea de firma)
    reporto = textAt(ws, signAt.row - 1, signAt.col);
    recibio = recCol ? textAt(ws, signAt.row - 1, recCol.col) : null;
    choferConforme = chCol ? textAt(ws, signAt.row - 1, chCol.col) : null;
    if (reporto || recibio || choferConforme) {
      issues.push({ key: 'firmas', level: 'info', message: 'Los nombres escritos en «Nombre y firma» se importan como nombres, no como firmas. La conformidad del chofer queda pendiente hasta confirmarla.' });
    }
  }
  if (obsAt) {
    const parts: string[] = [];
    for (let r = obsAt.row + 1; r < (signAt ? signAt.row - 1 : obsAt.row + 5); r++) for (let c = 1; c <= 8; c++) { const t = textAt(ws, r, c); if (t) parts.push(t); }
    observations = parts.join(' ') || null;
  }

  const relayUnit = rightOf(ws, 'UNIDAD RELEVO No.');
  const relayReason = rightOf(ws, 'MOTIVO DEL RELEVO');
  if ((relayUnit || relayReason) && !types.includes('relevo')) {
    issues.push({ key: 'relevo', level: 'warning', message: 'Hay datos de relevo, pero «Unidad de relevo» no está marcada.' });
  }

  return {
    sheetName: ws.name,
    ignoredSheets,
    legendScheme,
    originalFolio,
    header: {
      unitNumber: unitRaw,
      plates: platesRaw,
      km: rightNumber(ws, 'KM ACTUAL'),
      reportDate: rightDate(ws, 'FECHA REPORTE'),
      repairDate: rightDate(ws, 'FECHA REPARACION'),
      reportTime: rightDate(ws, 'HORA REPORTE', 'time'),
      driver: rightOf(ws, 'CHOFER / USUARIO'),
      routeClient: rightOf(ws, 'RUTA / CLIENTE'),
      location: rightOf(ws, 'UBICACION'),
      sameFailureRaw,
      reportTypes: types,
      relayUnitNumber: relayUnit,
      relayReason,
      expensesPresent,
      expenses,
      accidentDescription,
      accidentCauses,
      accidentOther,
      damages,
      observations,
      reporto,
      recibio,
      choferConforme,
    },
    rows,
    issues,
  };
}

/** Claves de decisión que la persona debe contestar antes de confirmar. */
export function requiredDecisions(preview: ImportPreview): string[] {
  return preview.issues.filter((i) => i.level === 'decision').map((i) => i.key);
}
