import PDFDocument from 'pdfkit';
import type { FormField, FormSchema, RecordData, RecordDetail, RecordListItem } from '@ikaris/shared';
import { allFields, evaluateCondition } from '@ikaris/shared';
import { displayValue, fmtDateTime, statusLabel } from './format.ts';

const BRAND = '#3a3df0';
const INK = '#11142a';
const MUTED = '#5f6580';
const LINE = '#e5e7f0';

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function header(doc: PDFKit.PDFDocument, companyName: string, title: string, subtitle: string) {
  const width = doc.page.width;
  doc.rect(0, 0, width, 6).fill(BRAND);
  doc.fillColor(MUTED).fontSize(9).font('Helvetica').text(companyName.toUpperCase(), 40, 24, { characterSpacing: 1 });
  doc.fillColor(INK).fontSize(18).font('Helvetica-Bold').text(title, 40, 38);
  doc.fillColor(MUTED).fontSize(10).font('Helvetica').text(subtitle, 40, doc.y + 2);
  doc.moveDown(0.8);
  doc.strokeColor(LINE).lineWidth(1).moveTo(40, doc.y).lineTo(width - 40, doc.y).stroke();
  doc.moveDown(0.8);
}

function footer(doc: PDFKit.PDFDocument, text: string) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.height - 30;
    doc.fillColor(MUTED).fontSize(8).font('Helvetica')
      .text(`${text} · Página ${i + 1} de ${range.count}`, 40, bottom, { width: doc.page.width - 80, align: 'center', lineBreak: false });
  }
}

function sectionTitle(doc: PDFKit.PDFDocument, title: string) {
  if (doc.y > doc.page.height - 120) doc.addPage();
  doc.moveDown(0.6);
  doc.fillColor(BRAND).fontSize(9).font('Helvetica-Bold').text(title.toUpperCase(), { characterSpacing: 1 });
  doc.moveDown(0.3);
}

function keyValue(doc: PDFKit.PDFDocument, label: string, value: string) {
  if (doc.y > doc.page.height - 70) doc.addPage();
  const y = doc.y;
  doc.fillColor(MUTED).fontSize(9).font('Helvetica').text(label, 40, y, { width: 170 });
  const labelBottom = doc.y;
  doc.fillColor(INK).fontSize(10).font('Helvetica').text(value || '—', 220, y, { width: doc.page.width - 260 });
  doc.y = Math.max(labelBottom, doc.y) + 4;
}

function groupTable(doc: PDFKit.PDFDocument, field: FormField, rows: RecordData[], labels: Record<string, string>, files: Record<string, string>) {
  const cols = (field.fields ?? []).slice(0, 6);
  const usable = doc.page.width - 80;
  const colW = usable / Math.max(cols.length, 1);
  const drawHeader = () => {
    const y = doc.y;
    doc.rect(40, y, usable, 18).fill('#eef0ff');
    cols.forEach((c, i) => doc.fillColor(INK).fontSize(8).font('Helvetica-Bold').text(c.label, 44 + i * colW, y + 5, { width: colW - 8, lineBreak: false, ellipsis: true }));
    doc.y = y + 20;
  };
  doc.fillColor(MUTED).fontSize(9).font('Helvetica').text(field.label, 40);
  doc.moveDown(0.2);
  drawHeader();
  for (const row of rows) {
    if (doc.y > doc.page.height - 60) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    let maxY = y;
    cols.forEach((c, i) => {
      doc.fillColor(INK).fontSize(8).font('Helvetica').text(displayValue(c, row[c.key], labels, files) || '—', 44 + i * colW, y, { width: colW - 8 });
      maxY = Math.max(maxY, doc.y);
    });
    doc.y = maxY + 3;
    doc.strokeColor(LINE).moveTo(40, doc.y).lineTo(40 + usable, doc.y).stroke();
    doc.y += 3;
  }
  doc.moveDown(0.4);
}

/** Ficha profesional de una respuesta. */
export async function recordPdf(r: RecordDetail, companyName: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, bufferPages: true, info: { Title: `${r.folio} · ${r.form.name}`, Author: companyName } });
  header(doc, companyName, r.form.name, `Folio ${r.folio} · ${statusLabel(r.status)} · Versión ${r.formVersion.version} del formulario`);

  const fileNames = Object.fromEntries(r.files.map((f) => [f.id, f.fileName]));
  sectionTitle(doc, 'Resumen');
  keyValue(doc, 'Estado', statusLabel(r.status));
  keyValue(doc, 'Solicitante', `${r.owner.name} (${r.owner.email})`);
  keyValue(doc, 'Departamento', r.department?.name ?? '');
  keyValue(doc, 'Creado', `${fmtDateTime(r.createdAt)}${r.createdBy ? ` por ${r.createdBy}` : ''}`);
  keyValue(doc, 'Última modificación', `${fmtDateTime(r.updatedAt)}${r.updatedBy ? ` por ${r.updatedBy}` : ''}`);
  if (r.submittedAt) keyValue(doc, 'Enviado', fmtDateTime(r.submittedAt));
  if (r.decidedAt) keyValue(doc, 'Resuelto', fmtDateTime(r.decidedAt));
  const current = r.steps.find((s) => s.state === 'current');
  if (current) keyValue(doc, 'Atiende', `${current.name}: ${(current.assignees ?? []).join(', ') || current.approverLabel}`);

  for (const section of r.formVersion.schema.sections) {
    const visible = section.fields.filter((f) => evaluateCondition(f.visibleIf, r.data));
    if (!visible.length) continue;
    sectionTitle(doc, section.title);
    for (const f of visible) {
      if (f.type === 'group') {
        const rows = Array.isArray(r.data[f.key]) ? (r.data[f.key] as RecordData[]) : [];
        if (rows.length) groupTable(doc, f, rows, r.relationLabels, fileNames);
        else keyValue(doc, f.label, 'Sin filas');
      } else {
        keyValue(doc, f.label, displayValue(f, r.data[f.key], r.relationLabels, fileNames));
      }
    }
  }

  if (r.steps.length) {
    sectionTitle(doc, 'Aprobaciones');
    const stateText: Record<string, string> = { approved: 'Aprobado', rejected: 'Rechazado', returned: 'Devuelto', current: 'En espera', pending: 'Pendiente' };
    for (const s of r.steps) {
      const detail = [stateText[s.state] ?? s.state, s.decidedBy ? `por ${s.decidedBy}` : '', s.decidedAt ? fmtDateTime(s.decidedAt) : '', s.comment ? `· «${s.comment}»` : '']
        .filter(Boolean).join(' ');
      keyValue(doc, `${s.name} (${s.approverLabel})`, detail);
    }
  }

  if (r.files.length) {
    sectionTitle(doc, 'Documentos adjuntos');
    for (const f of r.files) keyValue(doc, f.fileName, `${(f.sizeBytes / 1024).toFixed(0)} KB · ${fmtDateTime(f.createdAt)}`);
  }

  if (r.hiddenKeys.length) {
    doc.moveDown(0.5);
    doc.fillColor(MUTED).fontSize(8).text(`${r.hiddenKeys.length} campo(s) sensibles se omitieron por los permisos de quien generó esta ficha.`);
  }
  footer(doc, `IKARIS-SAAS · ${r.folio} · Generado ${fmtDateTime(new Date().toISOString())}`);
  return toBuffer(doc);
}

/** Reporte PDF de varias respuestas (tabla resumida). */
export async function listPdf(input: {
  companyName: string;
  formName: string;
  schema: FormSchema;
  rows: RecordListItem[];
  labels: Record<string, string>;
  filtersDescription: string[];
  generatedBy: string;
}): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 40, bufferPages: true, info: { Title: input.formName } });
  header(doc, input.companyName, `Reporte: ${input.formName}`, `${input.rows.length} registro(s) · Generado ${fmtDateTime(new Date().toISOString())} por ${input.generatedBy}`);
  for (const f of input.filtersDescription) doc.fillColor(MUTED).fontSize(9).text(f);
  doc.moveDown(0.5);

  const fields = allFields(input.schema).filter((f) => !['group', 'file', 'textarea'].includes(f.type)).slice(0, 5);
  const cols = [
    { label: 'Folio', w: 70, get: (r: RecordListItem) => r.folio },
    { label: 'Estado', w: 70, get: (r: RecordListItem) => statusLabel(r.status) },
    { label: 'Solicitante', w: 110, get: (r: RecordListItem) => r.ownerName },
    { label: 'Enviado', w: 90, get: (r: RecordListItem) => fmtDateTime(r.submittedAt) },
    ...fields.map((f) => ({ label: f.label, w: 0, get: (r: RecordListItem) => displayValue(f, r.data[f.key], input.labels, {}) })),
  ];
  const usable = doc.page.width - 80;
  const fixed = cols.reduce((a, c) => a + c.w, 0);
  const flexW = fields.length ? (usable - fixed) / fields.length : 0;
  const widths = cols.map((c) => c.w || flexW);

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(40, y, usable, 18).fill('#eef0ff');
    let x = 44;
    cols.forEach((c, i) => {
      doc.fillColor(INK).fontSize(8).font('Helvetica-Bold').text(c.label, x, y + 5, { width: widths[i]! - 8, lineBreak: false, ellipsis: true });
      x += widths[i]!;
    });
    doc.y = y + 21;
  };
  drawHeader();
  for (const r of input.rows) {
    if (doc.y > doc.page.height - 60) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    let x = 44;
    cols.forEach((c, i) => {
      doc.fillColor(INK).fontSize(8).font('Helvetica').text(c.get(r) || '—', x, y, { width: widths[i]! - 8, lineBreak: false, ellipsis: true });
      x += widths[i]!;
    });
    doc.y = y + 14;
    doc.strokeColor(LINE).moveTo(40, doc.y).lineTo(40 + usable, doc.y).stroke();
    doc.y += 3;
  }
  footer(doc, `IKARIS-SAAS · ${input.companyName}`);
  return toBuffer(doc);
}
