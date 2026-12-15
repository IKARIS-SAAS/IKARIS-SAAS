import ExcelJS from 'exceljs';
import type { FormField, FormSchema, RecordData, RecordListItem } from '@ikaris/shared';
import { allFields } from '@ikaris/shared';
import { displayValue, fmtDateTime, safeText, statusLabel } from './format.ts';

interface ExcelInput {
  companyName: string;
  formName: string;
  schema: FormSchema;
  rows: RecordListItem[];
  labels: Record<string, string>;
  fileNames: Record<string, string>;
  generatedBy: string;
  filtersDescription: string[];
  hiddenFieldCount: number;
}

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3A3DF0' } };

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: 'middle' };
  row.height = 22;
}

/** Valor con el tipo correcto para la celda (número, fecha, texto seguro). */
function cellValue(field: FormField, value: unknown, labels: Record<string, string>, fileNames: Record<string, string>): ExcelJS.CellValue {
  if (value === undefined || value === null || value === '') return null;
  if (['number', 'currency', 'percent', 'calculated'].includes(field.type) && typeof value === 'number') return value;
  if (field.type === 'date' && typeof value === 'string') return new Date(`${value}T00:00:00Z`);
  if (field.type === 'checkbox') return value ? 'Sí' : 'No';
  return safeText(displayValue(field, value, labels, fileNames));
}

function numFmt(field: FormField): string | undefined {
  if (field.type === 'currency') return '"$"#,##0.00';
  if (field.type === 'percent') return '0.00" %"';
  if (field.type === 'date') return 'dd/mm/yyyy';
  if (field.type === 'number' || field.type === 'calculated') return '#,##0.####';
  return undefined;
}

export async function buildExcel(input: ExcelInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IKARIS-SAAS';
  wb.created = new Date();

  const fields = allFields(input.schema);
  const flatFields = fields.filter((f) => f.type !== 'group');
  const groupFields = fields.filter((f) => f.type === 'group');

  // Hoja principal: una fila por respuesta
  const ws = wb.addWorksheet('Respuestas', { views: [{ state: 'frozen', ySplit: 1 }] });
  const base = [
    { header: 'Folio', key: '_folio', width: 14 },
    { header: 'Estado', key: '_status', width: 14 },
    { header: 'Solicitante', key: '_owner', width: 24 },
    { header: 'Departamento', key: '_dept', width: 20 },
    { header: 'Creado', key: '_created', width: 18 },
    { header: 'Enviado', key: '_submitted', width: 18 },
    { header: 'Resuelto', key: '_decided', width: 18 },
    { header: 'Paso actual', key: '_step', width: 18 },
    { header: 'Responsables', key: '_assignees', width: 26 },
  ];
  ws.columns = [
    ...base,
    ...flatFields.map((f) => ({ header: f.label, key: f.key, width: Math.min(Math.max(f.label.length + 4, 14), 40) })),
    ...groupFields.map((f) => ({ header: `${f.label} (filas)`, key: f.key, width: 14 })),
  ];
  styleHeader(ws.getRow(1));
  for (const f of flatFields) {
    const fmt = numFmt(f);
    if (fmt) ws.getColumn(f.key).numFmt = fmt;
  }
  for (const k of ['_created', '_submitted', '_decided']) ws.getColumn(k).numFmt = 'dd/mm/yyyy hh:mm';

  for (const r of input.rows) {
    const values: Record<string, ExcelJS.CellValue> = {
      _folio: r.folio,
      _status: statusLabel(r.status),
      _owner: safeText(r.ownerName ?? ''),
      _dept: safeText(r.departmentName ?? ''),
      _created: new Date(r.createdAt),
      _submitted: r.submittedAt ? new Date(r.submittedAt) : null,
      _decided: r.decidedAt ? new Date(r.decidedAt) : null,
      _step: r.currentStepName ?? '',
      _assignees: safeText(r.assignees ?? ''),
    };
    for (const f of flatFields) values[f.key] = cellValue(f, r.data[f.key], input.labels, input.fileNames);
    for (const f of groupFields) values[f.key] = Array.isArray(r.data[f.key]) ? (r.data[f.key] as unknown[]).length : 0;
    ws.addRow(values);
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };

  // Grupos repetibles: una hoja por grupo, una fila por partida, ligada por folio
  for (const g of groupFields) {
    const sub = (g.fields ?? []);
    const gs = wb.addWorksheet(g.label.slice(0, 28).replace(/[\\/*?:[\]]/g, ' '), { views: [{ state: 'frozen', ySplit: 1 }] });
    gs.columns = [
      { header: 'Folio', key: '_folio', width: 14 },
      { header: 'Fila', key: '_row', width: 8 },
      ...sub.map((f) => ({ header: f.label, key: f.key, width: Math.min(Math.max(f.label.length + 4, 12), 40) })),
    ];
    styleHeader(gs.getRow(1));
    for (const f of sub) {
      const fmt = numFmt(f);
      if (fmt) gs.getColumn(f.key).numFmt = fmt;
    }
    for (const r of input.rows) {
      const rows = Array.isArray(r.data[g.key]) ? (r.data[g.key] as RecordData[]) : [];
      rows.forEach((row, i) => {
        const values: Record<string, ExcelJS.CellValue> = { _folio: r.folio, _row: i + 1 };
        for (const f of sub) values[f.key] = cellValue(f, row[f.key], input.labels, input.fileNames);
        gs.addRow(values);
      });
    }
  }

  // Información del reporte
  const info = wb.addWorksheet('Información');
  info.columns = [{ width: 26 }, { width: 70 }];
  const lines: [string, string][] = [
    ['Empresa', input.companyName],
    ['Formulario', input.formName],
    ['Generado', fmtDateTime(new Date().toISOString())],
    ['Generado por', input.generatedBy],
    ['Registros incluidos', String(input.rows.length)],
    ...input.filtersDescription.map((d, i): [string, string] => [i === 0 ? 'Filtros' : '', d]),
  ];
  if (input.hiddenFieldCount > 0) lines.push(['Nota', `${input.hiddenFieldCount} campo(s) sensibles se omitieron por tus permisos.`]);
  for (const [k, v] of lines) info.addRow([k, safeText(v)]).getCell(1).font = { bold: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
