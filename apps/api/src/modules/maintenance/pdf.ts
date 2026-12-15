import PDFDocument from 'pdfkit';
import {
  EXPENSE_KEYS,
  REPORT_TYPES,
  WORKSHOP_TYPES,
  allFields,
  evaluateCondition,
  interventionCost,
  maintenanceChecklist,
  maintenanceDays,
  maintenanceTotals,
  operationalStatusLabel,
  systemById,
  systemLabel,
  type FormField,
  type InterventionRow,
  type RecordDetail,
} from '@ikaris/shared';
import { displayValue, fmtDateTime, statusLabel } from '../exports/format.ts';

const BRAND = '#3a3df0';
const INK = '#11142a';
const MUTED = '#5f6580';
const LINE = '#e5e7f0';
const SOFT = '#f4f5fb';
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const M = 36;

interface Input {
  detail: RecordDetail;
  interventions: InterventionRow[];
  companyName: string;
  today: string;
}

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/**
 * PDF del expediente, inspirado en el formato impreso: encabezado con folio,
 * datos de la unidad en rejilla, tipo de reporte con casillas, gastos, una
 * ficha por trabajo (falla, diagnóstico, solución y mano de obra), totales,
 * accidente si aplica y conformidades. Usa varias páginas cuando hace falta.
 */
export async function maintenancePdf({ detail, interventions, companyName, today }: Input): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: M, bufferPages: true, info: { Title: `Reporte de taller ${detail.folio}`, Author: 'IKARIS-SAAS' } });
  const W = doc.page.width - M * 2;
  const data = detail.data;
  const fields = allFields(detail.formVersion.schema);
  const field = (key: string): FormField | undefined => fields.find((f) => f.key === key);
  const show = (key: string) => {
    const f = field(key);
    return f ? displayValue(f, data[key], detail.relationLabels, Object.fromEntries(detail.files.map((x) => [x.id, x.fileName]))) : '';
  };
  const ensure = (h: number) => { if (doc.y + h > doc.page.height - 50) doc.addPage(); };

  // Encabezado
  doc.rect(0, 0, doc.page.width, 6).fill(BRAND);
  doc.fillColor(MUTED).fontSize(8).font('Helvetica').text(companyName.toUpperCase(), M, 20, { characterSpacing: 1 });
  doc.fillColor(INK).fontSize(15).font('Helvetica-Bold').text('REPORTE DE FALLAS, MANTENIMIENTO Y ACCIDENTES DE UNIDAD', M, 32, { width: W - 120 });
  doc.roundedRect(M + W - 110, 20, 110, 40, 6).lineWidth(1).strokeColor(BRAND).stroke();
  doc.fillColor(MUTED).fontSize(7).font('Helvetica').text('FOLIO', M + W - 104, 25);
  doc.fillColor(INK).fontSize(13).font('Helvetica-Bold').text(detail.folio, M + W - 104, 36, { width: 98 });
  doc.y = Math.max(doc.y, 66);
  doc.fillColor(MUTED).fontSize(8.5).font('Helvetica')
    .text(`Estado de la reparación: ${operationalStatusLabel(data.estado_operativo)} · Estado administrativo: ${statusLabel(detail.status)} · Capturó: ${detail.owner.name} · Generado ${fmtDateTime(new Date().toISOString())}`, M, doc.y + 4, { width: W });
  doc.moveDown(0.6);

  const title = (text: string) => {
    ensure(40);
    doc.moveDown(0.5);
    const y = doc.y;
    doc.rect(M, y, W, 16).fill('#eef0ff');
    doc.fillColor(BRAND).fontSize(8.5).font('Helvetica-Bold').text(text.toUpperCase(), M + 6, y + 4, { characterSpacing: 0.8 });
    doc.y = y + 20;
  };
  /** Rejilla de 4 columnas (etiqueta arriba, valor abajo) como en el formato. */
  const grid = (items: [string, string][], cols = 4) => {
    const cw = W / cols;
    for (let i = 0; i < items.length; i += cols) {
      const slice = items.slice(i, i + cols);
      const heights = slice.map(([, v]) => doc.font('Helvetica').fontSize(9).heightOfString(v || '—', { width: cw - 10 }));
      const h = Math.max(...heights) + 18;
      ensure(h + 2);
      const y = doc.y;
      slice.forEach(([label, value], j) => {
        doc.rect(M + j * cw, y, cw, h).lineWidth(0.5).strokeColor(LINE).stroke();
        doc.fillColor(MUTED).fontSize(6.8).font('Helvetica-Bold').text(label.toUpperCase(), M + j * cw + 5, y + 3, { width: cw - 10 });
        doc.fillColor(INK).fontSize(9).font('Helvetica').text(value || '—', M + j * cw + 5, y + 12, { width: cw - 10 });
      });
      doc.y = y + h;
    }
  };
  const para = (label: string, value: string | null | undefined) => {
    if (!value) return;
    const h = doc.font('Helvetica').fontSize(9).heightOfString(value, { width: W - 120 });
    ensure(h + 6);
    const y = doc.y;
    doc.fillColor(MUTED).fontSize(8).font('Helvetica-Bold').text(label, M + 6, y, { width: 104 });
    doc.fillColor(INK).fontSize(9).font('Helvetica').text(value, M + 116, y, { width: W - 122 });
    doc.y = Math.max(doc.y, y + 10) + 4;
  };

  // A. Unidad
  const days = maintenanceDays(data, today);
  title('Datos de la unidad');
  grid([
    ['No. unidad', show('unidad')], ['Placas', show('placas')], ['Km actual', show('km_actual')], ['Misma falla', [show('reincidencia'), show('reporte_anterior'), data.km_falla_anterior ? `km ${show('km_falla_anterior')}` : ''].filter(Boolean).join(' · ')],
    ['Fecha reporte', show('fecha_reporte')], ['Hora reporte', show('hora_reporte')], ['Ingreso a taller', show('fecha_ingreso_taller')], ['Fecha reparación', show('fecha_reparacion')],
    ['Días en reparación', days.daysInRepair === null ? (days.daysOpen === null ? '' : `Abierto: ${days.daysOpen} días`) : String(days.daysInRepair)],
    ['Días en taller', days.daysInShop === null ? '' : String(days.daysInShop)], ['Chofer / usuario', show('chofer')], ['Ruta / cliente', show('ruta_cliente')],
  ]);
  grid([['Ubicación', show('ubicacion')]], 1);

  // B. Tipo
  title('Tipo de reporte');
  ensure(24);
  const types = Array.isArray(data.tipo_reporte) ? (data.tipo_reporte as string[]) : [];
  const y0 = doc.y;
  REPORT_TYPES.forEach((tp, i) => {
    const x = M + i * (W / 4);
    doc.rect(x + 4, y0 + 2, 10, 10).lineWidth(0.8).strokeColor(INK).stroke();
    if (types.includes(tp.value)) doc.fillColor(INK).fontSize(9).font('Helvetica-Bold').text('X', x + 6, y0 + 3);
    doc.fillColor(INK).fontSize(9).font('Helvetica').text(tp.label, x + 20, y0 + 3, { width: W / 4 - 24 });
  });
  doc.y = y0 + 18;
  if (types.includes('relevo')) grid([['Unidad de relevo', show('unidad_relevo')], ['Motivo del relevo', show('motivo_relevo')]], 2);

  // C. Fallas y trabajos
  title(`Fallas y trabajos realizados (${interventions.length})`);
  if (!interventions.length) doc.fillColor(MUTED).fontSize(9).font('Helvetica').text('Sin trabajos registrados.', M + 6);
  for (const i of interventions) {
    ensure(70);
    const y = doc.y + 2;
    const cost = interventionCost(i);
    doc.rect(M, y, W, 18).fill(SOFT);
    doc.fillColor(INK).fontSize(9.5).font('Helvetica-Bold')
      .text(`#${i.seq} · ${systemLabel(i.systemId)}${systemById(i.systemId) ? ` (catálogo ${systemById(i.systemId)!.catalogNo})` : ''}`, M + 6, y + 5, { width: W - 150, lineBreak: false, ellipsis: true });
    doc.fillColor(cost === null ? '#b45309' : INK).fontSize(9.5).font('Helvetica-Bold')
      .text(cost === null ? 'Costo pendiente' : money.format(cost), M + W - 144, y + 5, { width: 138, align: 'right' });
    doc.y = y + 22;
    para('Falla', i.failureDescription);
    para('Diagnóstico', i.diagnosis);
    para('Solución aplicada', i.solution);
    para('Mano de obra', i.laborDescription ?? 'Sin describir');
    const shop = `${WORKSHOP_TYPES.find((w) => w.value === i.workshopType)?.label ?? ''}${i.workshopName ? ` · ${i.workshopName}` : ''}`;
    para('Responsable y taller', [i.responsibleName, shop].filter(Boolean).join(' · '));
    if (i.startedOn || i.finishedOn) para('Fechas', `${i.startedOn ?? '—'} a ${i.finishedOn ?? '—'}`);
    if (i.partsAmount !== null && i.laborAmount !== null) para('Desglose', `Refacciones ${money.format(Number(i.partsAmount))} + mano de obra ${money.format(Number(i.laborAmount))}`);
    para('Registró', `${i.createdByName} · ${fmtDateTime(i.createdAt)}${i.files.length ? ` · ${i.files.length} evidencia(s)` : ''}`);
    if (i.sourceCode || i.sourceText) para('Origen (Excel)', `Código ${i.sourceCode ?? '—'} · ${i.sourceText ?? ''}`);
    doc.moveDown(0.3);
  }

  // D. Gastos y totales
  const totals = maintenanceTotals(data, interventions);
  title('Gastos y totales');
  grid([
    ...EXPENSE_KEYS.map((e) => [e.label, data[e.key] === undefined || data[e.key] === null ? 'Sin capturar' : money.format(Number(data[e.key]))] as [string, string]),
    ['Total gastos', `${money.format(totals.expensesTotal)}${totals.expensesMissing ? ` (faltan ${totals.expensesMissing})` : ''}`],
    ['Total reparación', `${money.format(totals.repairTotal)}${totals.repairPending ? ` (${totals.repairPending} sin costo)` : ''}`],
    ['Reparación + gastos', money.format(totals.grandTotal)],
    ['Total completo', totals.complete ? 'Sí' : 'No: hay importes pendientes'],
  ]);

  // E. Accidente
  if (types.includes('accidente') && evaluateCondition(detail.formVersion.schema.sections.find((s) => s.id === 'sec_accidente')?.visibleIf, data)) {
    title('Reporte de accidente');
    para('Cómo ocurrió', show('accidente_descripcion'));
    para('Causado por', [show('accidente_causa'), show('accidente_causa_otro')].filter(Boolean).join(' · '));
    for (const [k, label] of [['dano_vehiculo_empresa', 'Daños a vehículo de la empresa'], ['danos_terceros', 'Daños materiales a terceros'], ['danos_personas', 'Daños a personas'], ['autoridad', 'Tomó conocimiento la autoridad'], ['seguro', 'Intervino el seguro']] as const) {
      para(label, [show(k), show(`${k}_detalle`)].filter(Boolean).join(' · ') || 'Sin contestar');
    }
  }

  // F. Observaciones y conformidad
  title('Observaciones y conformidad');
  para('Observaciones', show('observaciones') || 'Sin observaciones');
  grid([
    ['Reportó', show('reporto')], ['Recibió', show('recibio')], ['Fecha de recepción', show('fecha_recepcion')], ['Chofer conforme', [show('chofer_conforme'), show('chofer_conforme_nombre')].filter(Boolean).join(' · ')],
  ]);
  ensure(26);
  doc.fillColor(MUTED).fontSize(7.5).font('Helvetica-Oblique')
    .text('Los nombres son una constancia de quién reportó, recibió y dio conformidad. No constituyen una firma electrónica certificada.', M, doc.y + 4, { width: W });

  const pending = maintenanceChecklist(data, interventions).missing;
  if (pending.length) {
    title('Pendiente para terminar');
    for (const p of pending) { ensure(14); doc.fillColor(INK).fontSize(9).font('Helvetica').text(`•  ${p.label}`, M + 6); }
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fillColor(MUTED).fontSize(7.5).font('Helvetica')
      .text(`${detail.folio} · ${companyName} · IKARIS · Página ${i + 1} de ${range.count}`, M, doc.page.height - 28, { width: W, align: 'center', lineBreak: false });
  }
  return toBuffer(doc);
}
