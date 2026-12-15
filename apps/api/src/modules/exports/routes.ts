import { Router } from 'express';
import type { ExportJob, FormDetail } from '@ikaris/shared';
import { exportSchema, uuidSchema } from '@ikaris/shared';
import { AppError } from '../../lib/errors.ts';
import { rpc } from '../../lib/rpc.ts';
import { svc } from '../../lib/svc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { parseBody } from '../../middleware/validate.ts';
import { kickExportWorker } from '../../workers/exports.ts';
import { buildRecordParams } from '../forms/routes.ts';
import { buildExcel } from './excel.ts';
import {
  collectRows,
  describeFilters,
  exportBaseName,
  personName,
  prepareExport,
  publishedSchema,
  type PageReader,
  type RecordPage,
} from './generate.ts';
import { listPdf } from './pdf.ts';

export const exportsRouter = Router();

/** Hasta aquí Excel se genera al momento; arriba pasa a segundo plano. */
export const SYNC_XLSX_MAX = 5_000;
/** Máximo absoluto de una exportación en segundo plano (plan gratuito). */
export const BACKGROUND_XLSX_MAX = 50_000;
/** PDF siempre es al momento y con este máximo. */
export const PDF_MAX_ROWS = 2_000;
/** El enlace de descarga caduca rápido; se pide uno nuevo cada vez. */
const SIGNED_URL_SECONDS = 60;

/**
 * Exportación de respuestas a Excel o PDF.
 * - Usa la misma función list_records que la tabla: mismos permisos,
 *   alcance y campos sensibles ocultos.
 * - Requiere el derecho "exportar" del formulario.
 * - Excel con más de SYNC_XLSX_MAX registros: responde 202 con el trabajo
 *   creado; el archivo se genera en segundo plano y se avisa al terminar.
 */
exportsRouter.post('/forms/:formId/export', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const input = parseBody(exportSchema, req.body);
  const companyId = req.company!.company.id;
  const db = req.auth!.db;

  const form = await rpc<FormDetail>(db, 'get_form', { p_company_id: companyId, p_form_id: formId });
  if (!form.rights.export) throw new AppError('forbidden', 'No tienes permiso para exportar este formulario');
  const schema = publishedSchema(form);

  if (input.scope === 'selected' && !input.ids?.length) throw new AppError('invalid', 'Selecciona al menos un registro');
  const base = input.scope === 'all' ? buildRecordParams({}) : buildRecordParams(input.query ?? {});
  const params: Record<string, unknown> = { ...base };
  if (input.scope === 'selected') params.ids = input.ids;
  const filtersDescription = describeFilters(input.scope, base, input.ids?.length ?? 0);

  const read: PageReader = (p) => rpc<RecordPage>(db, 'list_records', { p_company_id: companyId, p_form_id: formId, p_params: p });

  if (input.format === 'xlsx') {
    const probe = await read({ ...params, page: 1, pageSize: 1 });
    if (probe.total > BACKGROUND_XLSX_MAX) {
      throw new AppError(
        'invalid',
        `La exportación tiene ${probe.total.toLocaleString('es-MX')} registros. El máximo es ${BACKGROUND_XLSX_MAX.toLocaleString('es-MX')}; aplica filtros para reducirla`,
      );
    }
    if (probe.total > SYNC_XLSX_MAX) {
      // La función vuelve a comprobar el derecho de exportar y limita trabajos activos.
      const jobId = await svc<string>(req, 'svc_create_export_job', {
        p_company_id: companyId,
        p_form_id: formId,
        p_format: 'xlsx',
        p_params: params,
        p_description: filtersDescription,
      });
      kickExportWorker();
      res.status(202).json({ jobId, total: probe.total });
      return;
    }
  }

  const collected = await collectRows(read, params, input.format === 'pdf' ? PDF_MAX_ROWS : SYNC_XLSX_MAX);
  const prepared = await prepareExport(companyId, schema, collected);
  const generatedBy = await personName(req.auth!.userId, req.auth!.email);
  const baseName = exportBaseName(form.code);

  if (input.format === 'xlsx') {
    const buffer = await buildExcel({
      companyName: req.company!.company.name,
      formName: form.name,
      schema: prepared.visibleSchema,
      rows: collected.rows,
      labels: prepared.labels,
      fileNames: prepared.fileNames,
      generatedBy,
      filtersDescription,
      hiddenFieldCount: prepared.hiddenFieldCount,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
    res.send(buffer);
    return;
  }
  const buffer = await listPdf({
    companyName: req.company!.company.name,
    formName: form.name,
    schema: prepared.visibleSchema,
    rows: collected.rows,
    labels: prepared.labels,
    filtersDescription,
    generatedBy,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
  res.send(buffer);
});

/** Mis exportaciones en segundo plano (solo las propias, en la empresa activa). */
exportsRouter.get('/exports', async (req, res) => {
  res.json(await rpc<ExportJob[]>(req.auth!.db, 'list_my_export_jobs', { p_company_id: req.company!.company.id }));
});

/**
 * Enlace temporal de descarga. La base de datos confirma que el trabajo es
 * de quien lo pide, de esta empresa y que no caducó; el enlace dura 60 s.
 */
exportsRouter.post('/exports/:jobId/download', async (req, res) => {
  const jobId = parseBody(uuidSchema, req.params.jobId);
  const file = await svc<{ path: string; fileName: string }>(req, 'svc_export_file', {
    p_company_id: req.company!.company.id,
    p_job_id: jobId,
  });
  const { data, error } = await adminClient.storage.from('exports').createSignedUrl(file.path, SIGNED_URL_SECONDS, { download: file.fileName });
  if (error || !data) throw new AppError('internal', 'No se pudo preparar la descarga. Intenta de nuevo');
  res.json({ url: data.signedUrl, fileName: file.fileName });
});
