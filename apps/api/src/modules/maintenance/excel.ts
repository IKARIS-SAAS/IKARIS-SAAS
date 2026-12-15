import ExcelJS from 'exceljs';
import {
  EXPENSE_KEYS,
  REPORT_TYPES,
  WORKSHOP_TYPES,
  interventionCost,
  operationalStatusLabel,
  systemById,
  systemLabel,
  type MaintenanceQuery,
  type MaintenanceReportRow,
} from '@ikaris/shared';
import { fmtDateTime, safeText, statusLabel } from '../exports/format.ts';

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3A3DF0' } };
const MONEY = '"$"#,##0.00';
const DATE = 'dd/mm/yyyy';

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: 'middle', wrapText: true };
  row.height = 30;
}
const t = (s: string | null | undefined) => (s ? safeText(s) : null);
const d = (s: string | null | undefined) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`) : null);
const typeLabel = (v: string) => REPORT_TYPES.find((r) => r.value === v)?.label ?? v;

interface Input {
  companyName: string;
  rows: MaintenanceReportRow[];
  detail: boolean;
  generatedBy: string;
  filters: MaintenanceQuery;
}

/**
 * Listado filtrado (una fila por reporte) y, en modo detalle, una hoja con
 * una fila por trabajo con su mano de obra. Los totales de reparación salen de
 * las partidas (cada una una vez) y los gastos del reporte (una vez por reporte).
 */
export async function maintenanceExcel(input: Input): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IKARIS-SAAS';
  wb.created = new Date();

  const ws = wb.addWorksheet('Reportes', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
  ws.columns = [
    { header: 'Folio', key: 'folio', width: 13 },
    { header: 'Unidad', key: 'unit', width: 9 },
    { header: 'Placas', key: 'plates', width: 12 },
    { header: 'Fecha del reporte', key: 'reportDate', width: 13, style: { numFmt: DATE } },
    { header: 'Fecha de reparación', key: 'repairDate', width: 13, style: { numFmt: DATE } },
    { header: 'Tipo de reporte', key: 'types', width: 22 },
    { header: 'Sistemas involucrados', key: 'systems', width: 32 },
    { header: 'Responsables', key: 'responsibles', width: 24 },
    { header: 'Taller', key: 'workshops', width: 24 },
    { header: 'Estado operativo', key: 'op', width: 18 },
    { header: 'Estado administrativo', key: 'status', width: 16 },
    { header: 'Días en reparación (reparación − reporte)', key: 'daysRepair', width: 16 },
    { header: 'Días abiertos (hoy − reporte)', key: 'daysOpen', width: 14 },
    { header: 'Trabajos', key: 'n', width: 9 },
    { header: 'Total reparación (trabajos con costo)', key: 'repair', width: 16, style: { numFmt: MONEY } },
    { header: 'Trabajos sin costo', key: 'pending', width: 11 },
    { header: 'Total gastos (V-F, V-C, V-T, GEN.)', key: 'expenses', width: 16, style: { numFmt: MONEY } },
    { header: 'Gastos sin capturar (de 4)', key: 'expMissing', width: 12 },
    { header: 'Total completo', key: 'complete', width: 10 },
    { header: 'Capturó', key: 'owner', width: 22 },
    { header: 'Última actualización', key: 'updated', width: 20 },
  ];
  styleHeader(ws.getRow(1));
  for (const r of input.rows) {
    ws.addRow({
      folio: r.folio,
      unit: t(r.unitNumber),
      plates: t(r.plates),
      reportDate: d(r.reportDate),
      repairDate: d(r.repairDate),
      types: r.reportTypes.map(typeLabel).join(', '),
      systems: r.systems.map(systemLabel).join(', '),
      responsibles: t(r.responsibles.join(', ')),
      workshops: t(r.workshops.join(', ')),
      op: operationalStatusLabel(r.operationalStatus),
      status: statusLabel(r.status),
      daysRepair: r.daysInRepair,
      daysOpen: r.daysOpen,
      n: r.interventions,
      repair: r.repairTotal,
      pending: r.repairPending,
      expenses: r.expensesTotal,
      expMissing: r.expensesMissing,
      complete: r.repairPending === 0 && r.expensesMissing === 0 ? 'Sí' : 'No',
      owner: t(r.ownerName),
      updated: fmtDateTime(r.updatedAt),
    });
  }
  if (input.rows.length) {
    const last = ws.rowCount;
    const total = ws.addRow({ folio: 'Totales', repair: { formula: `SUM(O2:O${last})` }, expenses: { formula: `SUM(Q2:Q${last})` }, pending: { formula: `SUM(P2:P${last})` } });
    total.font = { bold: true };
  }
  ws.autoFilter = { from: 'A1', to: { row: 1, column: ws.columnCount } };

  if (input.detail) {
    const wd = wb.addWorksheet('Trabajos y mano de obra', { views: [{ state: 'frozen', ySplit: 1 }] });
    wd.columns = [
      { header: 'Folio', key: 'folio', width: 13 },
      { header: 'Unidad', key: 'unit', width: 9 },
      { header: 'Fecha del reporte', key: 'reportDate', width: 13, style: { numFmt: DATE } },
      { header: 'Trabajo #', key: 'seq', width: 9 },
      { header: 'Sistema / tipo de trabajo', key: 'system', width: 26 },
      { header: 'No. catálogo', key: 'catalogNo', width: 9 },
      { header: 'Falla (lo que falló)', key: 'failure', width: 40 },
      { header: 'Diagnóstico', key: 'diagnosis', width: 36 },
      { header: 'Solución aplicada', key: 'solution', width: 40 },
      { header: 'Mano de obra (trabajo realizado)', key: 'labor', width: 48 },
      { header: 'Responsable', key: 'responsible', width: 22 },
      { header: 'Taller', key: 'shopType', width: 16 },
      { header: 'Proveedor / taller', key: 'shop', width: 24 },
      { header: 'Inicio', key: 'start', width: 12, style: { numFmt: DATE } },
      { header: 'Término', key: 'end', width: 12, style: { numFmt: DATE } },
      { header: 'Refacciones', key: 'parts', width: 13, style: { numFmt: MONEY } },
      { header: 'Mano de obra ($)', key: 'laborAmount', width: 13, style: { numFmt: MONEY } },
      { header: 'Costo del trabajo', key: 'cost', width: 14, style: { numFmt: MONEY } },
      { header: 'Costo pendiente', key: 'costPending', width: 10 },
      { header: 'Registró', key: 'author', width: 20 },
      { header: 'Fecha de registro', key: 'createdAt', width: 18 },
      { header: 'Código de origen (importación)', key: 'sourceCode', width: 14 },
      { header: 'Texto de origen (importación)', key: 'sourceText', width: 30 },
    ];
    styleHeader(wd.getRow(1));
    for (const r of input.rows) {
      for (const i of r.items ?? []) {
        const cost = interventionCost(i);
        const row = wd.addRow({
          folio: r.folio, unit: t(r.unitNumber), reportDate: d(r.reportDate), seq: i.seq,
          system: systemLabel(i.systemId), catalogNo: systemById(i.systemId)?.catalogNo ?? null,
          failure: t(i.failureDescription), diagnosis: t(i.diagnosis), solution: t(i.solution), labor: t(i.laborDescription),
          responsible: t(i.responsibleLabel), shopType: WORKSHOP_TYPES.find((w) => w.value === i.workshopType)?.label ?? i.workshopType,
          shop: t(i.workshopName), start: d(i.startedOn), end: d(i.finishedOn),
          parts: i.partsAmount === null ? null : Number(i.partsAmount), laborAmount: i.laborAmount === null ? null : Number(i.laborAmount),
          cost, costPending: cost === null ? 'Sí' : 'No', author: t(i.createdByName), createdAt: fmtDateTime(i.createdAt),
          sourceCode: t(i.sourceCode), sourceText: t(i.sourceText),
        });
        row.alignment = { vertical: 'top', wrapText: true };
      }
    }
    wd.autoFilter = { from: 'A1', to: { row: 1, column: wd.columnCount } };
  }

  const info = wb.addWorksheet('Información');
  info.columns = [{ width: 34 }, { width: 90 }];
  const f = input.filters;
  const lines: [string, string][] = [
    ['Empresa', input.companyName],
    ['Generado por', input.generatedBy],
    ['Fecha', fmtDateTime(new Date().toISOString())],
    ['Reportes', String(input.rows.length)],
    ['Periodo (fecha del reporte)', `${f.from ?? 'inicio'} a ${f.to ?? 'hoy'}`],
    ['Filtros', [f.unitId && 'unidad', f.systemId && `sistema ${systemLabel(f.systemId)}`, f.responsible && `responsable «${f.responsible}»`,
      f.workshop && `taller «${f.workshop}»`, f.reportType && `tipo ${typeLabel(f.reportType)}`, f.operationalStatus && `estado ${f.operationalStatus}`,
      f.status && `estado administrativo ${statusLabel(f.status)}`, f.search && `búsqueda «${f.search}»`].filter(Boolean).join(', ') || 'Ninguno'],
    ['Días en reparación', 'Fecha de reparación − fecha del reporte (misma definición que el Excel original).'],
    ['Total reparación', 'Suma de los costos capturados de cada trabajo (cada trabajo una vez). Los trabajos sin costo se cuentan aparte: el total está incompleto.'],
    ['Total gastos', `Suma de ${EXPENSE_KEYS.map((e) => e.label).join(', ')} del reporte. Vacío no es cero. Significado de las abreviaturas pendiente de confirmar.`],
    ['Alcance', 'Solo reportes que puedes ver, de formularios donde tienes derecho a exportar, de la empresa activa. Campos sensibles ocultos.'],
  ];
  for (const [k, v] of lines) {
    const row = info.addRow([k, safeText(v)]);
    row.getCell(1).font = { bold: true };
    row.alignment = { wrapText: true, vertical: 'top' };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
