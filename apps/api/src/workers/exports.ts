import type { FormDetail } from '@ikaris/shared';
import { logger } from '../lib/logger.ts';
import { svcRead } from '../lib/svc.ts';
import { adminClient } from '../lib/supabase.ts';
import { buildExcel } from '../modules/exports/excel.ts';
import { collectRows, exportBaseName, personName, prepareExport, publishedSchema, type RecordPage } from '../modules/exports/generate.ts';
import { createLoop } from './loop.ts';
import { kickPush } from './push.ts';

/** Debe coincidir con BACKGROUND_XLSX_MAX de las rutas. */
const MAX_ROWS = 50_000;

interface ClaimedJob {
  id: string;
  companyId: string;
  userId: string;
  formId: string;
  format: 'xlsx';
  params: Record<string, unknown>;
  description: string[];
}

/**
 * Procesa un trabajo de exportación:
 * lee con los permisos de quien lo pidió (svc_*_as), genera el Excel,
 * lo sube al bucket privado "exports" bajo {empresa}/{trabajo}.xlsx y avisa.
 */
async function processJob(job: ClaimedJob): Promise<void> {
  try {
    const form = await svcRead<FormDetail>('svc_get_form_as', { p_actor: job.userId, p_company_id: job.companyId, p_form_id: job.formId });
    const schema = publishedSchema(form);
    const collected = await collectRows(
      (p) => svcRead<RecordPage>('svc_list_records_as', { p_actor: job.userId, p_company_id: job.companyId, p_form_id: job.formId, p_params: p }),
      job.params,
      MAX_ROWS,
    );
    const prepared = await prepareExport(job.companyId, schema, collected);
    const { data: company } = await adminClient.from('companies').select('name').eq('id', job.companyId).maybeSingle();
    const buffer = await buildExcel({
      companyName: (company?.name as string | undefined) ?? '',
      formName: form.name,
      schema: prepared.visibleSchema,
      rows: collected.rows,
      labels: prepared.labels,
      fileNames: prepared.fileNames,
      generatedBy: await personName(job.userId, 'Usuario'),
      filtersDescription: job.description,
      hiddenFieldCount: prepared.hiddenFieldCount,
    });
    const path = `${job.companyId}/${job.id}.xlsx`;
    const upload = await adminClient.storage.from('exports').upload(path, buffer, {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      upsert: true,
    });
    if (upload.error) throw new Error(`No se pudo guardar el archivo: ${upload.error.message}`);
    await svcRead('svc_finish_export_job', {
      p_job_id: job.id,
      p_ok: true,
      p_file_path: path,
      p_file_name: `${exportBaseName(form.code)}.xlsx`,
      p_rows: collected.rows.length,
      p_error: null,
    });
  } catch (err) {
    logger.error({ err, jobId: job.id, worker: 'exports' }, 'Falló una exportación en segundo plano');
    const message = err instanceof Error && 'code' in err ? err.message : 'Ocurrió un error al generar el archivo';
    await svcRead('svc_finish_export_job', { p_job_id: job.id, p_ok: false, p_file_path: null, p_file_name: null, p_rows: null, p_error: message.slice(0, 300) });
  }
  kickPush();
}

async function expireOld(): Promise<void> {
  const paths = await svcRead<string[]>('svc_expire_export_jobs', {});
  if (paths.length) {
    const { error } = await adminClient.storage.from('exports').remove(paths);
    if (error) logger.warn({ worker: 'exports', count: paths.length }, 'No se pudieron borrar exportaciones caducadas');
  }
}

let lastExpire = 0;

export const exportsLoop = createLoop('exports', 60_000, async () => {
  if (Date.now() - lastExpire > 60 * 60_000) {
    lastExpire = Date.now();
    await expireOld();
  }
  const job = await svcRead<ClaimedJob | null>('svc_claim_export_job', {});
  if (!job) return false;
  await processJob(job);
  return true;
});

export function kickExportWorker(): void {
  exportsLoop.kick();
}
