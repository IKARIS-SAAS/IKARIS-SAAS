import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  MAINTENANCE_SYSTEMS,
  buildMaintenanceTemplate,
  collectRelations,
  formSchemaSchema,
  interventionInputSchema,
  maintenanceContractErrors,
  maintenanceQuerySchema,
  saveFleetUnitSchema,
  trackingKeys,
  uploadRequestSchema,
  uuidSchema,
  validateRecordData,
  type FleetUnit,
  type FormDetail,
  type FormSchema,
  type InterventionRow,
  type MaintenanceKpis,
  type MaintenanceQuery,
  type MaintenanceReportRow,
  type RecordData,
  type RecordDetail,
} from '@ikaris/shared';
import { AppError } from '../../lib/errors.ts';
import { relationIds, resolveRelationLabels } from '../../lib/relations.ts';
import { rpc } from '../../lib/rpc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { svc, svcRead } from '../../lib/svc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';
import { maintenanceExcel } from './excel.ts';
import { parseFailureReport, requiredDecisions, type ImportPreview } from './import.ts';
import { maintenancePdf } from './pdf.ts';

/**
 * Reporte de fallas, mantenimiento y reparaciones (taller).
 * Todo pasa por las mismas funciones de la base de datos que vuelven a
 * comprobar empresa, permisos y alcance como el usuario del token.
 */
export const maintenanceRouter = Router();
const BUCKET = 'record-files';
export const MAINTENANCE_EXPORT_MAX = 5_000;

interface InterventionList { canAdd: boolean; items: InterventionRow[] }
interface ReportPage { items: MaintenanceReportRow[]; total: number; page: number; pageSize: number }
interface RawRecord { id: string; formId: string; data: RecordData; schema: FormSchema; status: string; version: number; ownerUserId: string }

const companyOf = (req: Request) => req.company!.company.id;

function queryParams(q: MaintenanceQuery): Record<string, unknown> {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== ''));
}

// ------------------------------------------------------------------
// Catálogos
// ------------------------------------------------------------------

maintenanceRouter.get('/maintenance/systems', (_req, res) => {
  res.json(MAINTENANCE_SYSTEMS);
});

maintenanceRouter.get('/maintenance/units', async (req, res) => {
  const { includeInactive } = parseBody(z.object({ includeInactive: z.enum(['true', 'false']).optional() }), req.query);
  res.json(await rpc<FleetUnit[]>(req.auth!.db, 'list_fleet_units', { p_company_id: companyOf(req), p_include_inactive: includeInactive === 'true' }));
});

async function saveUnit(req: Request, unitId: string | null) {
  const input = parseBody(saveFleetUnitSchema, req.body);
  return rpc<string>(req.auth!.db, 'admin_save_fleet_unit', {
    p_company_id: companyOf(req), p_unit_id: unitId, p_unit_number: input.unitNumber,
    p_plates: input.plates, p_description: input.description, p_is_active: input.isActive,
  });
}
maintenanceRouter.post('/maintenance/units', requirePermission('fleet.manage', 'company'), async (req, res) => {
  res.status(201).json({ id: await saveUnit(req, null) });
});
maintenanceRouter.put('/maintenance/units/:unitId', requirePermission('fleet.manage', 'company'), async (req, res) => {
  res.json({ id: await saveUnit(req, parseBody(uuidSchema, req.params.unitId)) });
});

// ------------------------------------------------------------------
// Formulario desde la plantilla (borrador; se revisa y publica en el constructor)
// ------------------------------------------------------------------

maintenanceRouter.post('/maintenance/forms', requirePermission('forms.create'), async (req, res) => {
  const input = parseBody(z.object({
    departmentId: z.uuid({ message: 'Selecciona el departamento de Taller o Mantenimiento' }),
    name: z.string().trim().min(2).max(120).default('Reporte de fallas, mantenimiento y reparaciones'),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/, 'De 2 a 20 letras mayúsculas, números o guion bajo').default('TALLER'),
    description: z.string().trim().max(500).optional().nullable(),
  }), req.body);
  const schema = buildMaintenanceTemplate();
  parseBody(formSchemaSchema, schema);
  const contract = maintenanceContractErrors(schema);
  if (contract.length) throw new AppError('internal', 'La plantilla de taller no es válida');
  const id = await svc<string>(req, 'svc_create_maintenance_form', {
    p_company_id: companyOf(req), p_code: input.code, p_name: input.name,
    p_description: input.description ?? 'Fallas, servicios y reparaciones de unidades: qué falló, qué se hizo, quién lo hizo, cuánto costó y en qué estado está.',
    p_department_id: input.departmentId, p_schema: schema,
  });
  res.status(201).json({ id });
});

// ------------------------------------------------------------------
// Intervenciones (fallas y trabajos del mismo expediente)
// ------------------------------------------------------------------

maintenanceRouter.get('/maintenance/records/:recordId/interventions', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  res.json(await rpc<InterventionList>(req.auth!.db, 'list_record_interventions', { p_company_id: companyOf(req), p_record_id: recordId }));
});

function interventionPayload(body: unknown) {
  const input = parseBody(interventionInputSchema, body);
  return {
    ...input,
    // Con desglose el costo lo calcula el servidor (la base de datos lo vuelve a exigir).
    costAmount: input.partsAmount !== null && input.partsAmount !== undefined && input.laborAmount !== null && input.laborAmount !== undefined
      ? Math.round((input.partsAmount + input.laborAmount) * 100) / 100 : input.costAmount ?? null,
  };
}

maintenanceRouter.post('/maintenance/records/:recordId/interventions', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const payload = interventionPayload(req.body);
  res.status(201).json(await svc<InterventionRow>(req, 'svc_save_intervention', {
    p_company_id: companyOf(req), p_record_id: recordId, p_intervention_id: null, p_payload: payload, p_expected_version: null,
  }));
});

maintenanceRouter.put('/maintenance/records/:recordId/interventions/:interventionId', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const interventionId = parseBody(uuidSchema, req.params.interventionId);
  const { version } = parseBody(z.object({ version: z.number().int().positive() }), { version: (req.body as { version?: unknown })?.version });
  const payload = interventionPayload(req.body);
  res.json(await svc<InterventionRow>(req, 'svc_save_intervention', {
    p_company_id: companyOf(req), p_record_id: recordId, p_intervention_id: interventionId, p_payload: payload, p_expected_version: version,
  }));
});

maintenanceRouter.post('/maintenance/interventions/:interventionId/remove', async (req, res) => {
  const interventionId = parseBody(uuidSchema, req.params.interventionId);
  const input = parseBody(z.object({ version: z.number().int().positive(), reason: z.string().trim().min(3, 'Escribe el motivo').max(500) }), req.body);
  await svc(req, 'svc_delete_intervention', { p_company_id: companyOf(req), p_intervention_id: interventionId, p_expected_version: input.version, p_reason: input.reason });
  res.status(204).end();
});

/** Evidencias de un trabajo: mismo bucket privado y misma regla de ruta {empresa}/{registro}/… */
async function editableIntervention(req: Request, recordId: string, interventionId: string) {
  const list = await rpc<InterventionList>(req.auth!.db, 'list_record_interventions', { p_company_id: companyOf(req), p_record_id: recordId });
  const item = list.items.find((i) => i.id === interventionId);
  if (!item) throw new AppError('not_found', 'El trabajo no existe');
  if (!item.canEdit) throw new AppError('forbidden', 'No puedes adjuntar archivos a este trabajo');
  return item;
}

function safeFileName(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120) || 'archivo';
}

maintenanceRouter.post('/maintenance/records/:recordId/interventions/:interventionId/files/upload-url', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const interventionId = parseBody(uuidSchema, req.params.interventionId);
  const input = parseBody(uploadRequestSchema.omit({ fieldKey: true }), req.body);
  await editableIntervention(req, recordId, interventionId);
  const path = `${companyOf(req)}/${recordId}/${randomUUID()}-${safeFileName(input.fileName)}`;
  const { data, error } = await adminClient.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new AppError('internal', 'No se pudo preparar la carga del archivo');
  res.json({ path: data.path, token: data.token, signedUrl: data.signedUrl });
});

maintenanceRouter.post('/maintenance/records/:recordId/interventions/:interventionId/files', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const interventionId = parseBody(uuidSchema, req.params.interventionId);
  const input = parseBody(uploadRequestSchema.omit({ fieldKey: true }).extend({ path: z.string().min(10).max(400) }), req.body);
  const companyId = companyOf(req);
  if (!input.path.startsWith(`${companyId}/${recordId}/`)) throw new AppError('invalid', 'Ruta de archivo no válida');
  const { data: info, error } = await adminClient.storage.from(BUCKET).info(input.path);
  if (error || !info) throw new AppError('invalid', 'El archivo no se subió correctamente. Intenta de nuevo');
  const meta = info as unknown as { size?: number; contentType?: string };
  const size = meta.size ?? input.size;
  if (size > 25 * 1024 * 1024) {
    await adminClient.storage.from(BUCKET).remove([input.path]);
    throw new AppError('invalid', 'El archivo supera 25 MB');
  }
  const id = await svc<string>(req, 'svc_register_intervention_file', {
    p_company_id: companyId, p_intervention_id: interventionId, p_storage_path: input.path,
    p_file_name: input.fileName, p_mime_type: meta.contentType ?? input.mimeType, p_size: size,
  });
  res.status(201).json({ id });
});

// ------------------------------------------------------------------
// Seguimiento: estado operativo, fechas de cierre, gastos y conformidad
// (no reinicia la aprobación; se valida con el mismo motor que la captura)
// ------------------------------------------------------------------

maintenanceRouter.patch('/maintenance/records/:recordId/tracking', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(z.object({ values: z.record(z.string(), z.unknown()), version: z.number().int().positive() }), req.body);
  const companyId = companyOf(req);
  const visible = await rpc<{ hiddenKeys: string[] }>(req.auth!.db, 'get_record', { p_company_id: companyId, p_record_id: recordId });
  const raw = await svcRead<RawRecord | null>('svc_record_raw', { p_company_id: companyId, p_record_id: recordId });
  if (!raw) throw new AppError('not_found', 'El registro no existe');
  const schema = parseBody(formSchemaSchema, raw.schema);
  const allowed = new Set(trackingKeys(schema).filter((k) => !visible.hiddenKeys.includes(k)));
  const invalidKeys = Object.keys(input.values).filter((k) => !allowed.has(k));
  if (invalidKeys.length) throw new AppError('invalid', `No es un campo de seguimiento: ${invalidKeys.join(', ')}`);

  const merged = { ...raw.data, ...input.values };
  const mode = ['draft', 'returned'].includes(raw.status) ? 'draft' : 'submit';
  const result = validateRecordData(schema, merged, mode);
  const relevant = Object.entries(result.errors).filter(([k]) => allowed.has(k.split('.')[0]!));
  if (relevant.length) {
    throw new AppError('invalid', 'Revisa los campos marcados', Object.fromEntries(relevant.map(([k, v]) => [`data.${k}`, [v]])));
  }
  // Se envían los campos de seguimiento y los calculados que dependen de ellos (p. ej. total de gastos).
  const calculated = schema.sections.flatMap((s) => s.fields).filter((f) => f.type === 'calculated').map((f) => f.key);
  const values: RecordData = {};
  for (const key of [...Object.keys(input.values), ...calculated]) {
    const next = result.data[key] ?? null;
    if (JSON.stringify(next) !== JSON.stringify(raw.data[key] ?? null)) values[key] = next;
  }
  res.json(await svc(req, 'svc_set_tracking_fields', { p_company_id: companyId, p_record_id: recordId, p_values: values, p_expected_version: input.version }));
});

// ------------------------------------------------------------------
// Consulta, indicadores y exportaciones (Operaciones y Dirección)
// ------------------------------------------------------------------

maintenanceRouter.get('/maintenance/reports', requirePermission('maintenance.view'), async (req, res) => {
  const q = parseBody(maintenanceQuerySchema, req.query);
  res.json(await rpc<ReportPage>(req.auth!.db, 'list_maintenance_reports', { p_company_id: companyOf(req), p_params: queryParams(q) }));
});

maintenanceRouter.get('/maintenance/kpis', requirePermission('maintenance.view'), async (req, res) => {
  const q = parseBody(maintenanceQuerySchema, req.query);
  res.json(await rpc<MaintenanceKpis>(req.auth!.db, 'maintenance_kpis', { p_company_id: companyOf(req), p_params: queryParams(q) }));
});

maintenanceRouter.get('/maintenance/export', requirePermission('maintenance.view'), requirePermission('responses.export'), async (req, res) => {
  const { mode, ...rest } = parseBody(z.object({ mode: z.enum(['list', 'detail']).default('list') }).passthrough(), req.query) as { mode: 'list' | 'detail' } & Record<string, unknown>;
  const q = parseBody(maintenanceQuerySchema, rest);
  const params = { ...queryParams(q), page: 1, pageSize: MAINTENANCE_EXPORT_MAX, export: true };
  const page = await rpc<ReportPage>(req.auth!.db, 'list_maintenance_reports', { p_company_id: companyOf(req), p_params: params });
  if (page.total > MAINTENANCE_EXPORT_MAX) {
    throw new AppError('invalid', `La exportación tiene ${page.total.toLocaleString('es-MX')} reportes. El máximo es ${MAINTENANCE_EXPORT_MAX.toLocaleString('es-MX')}; aplica filtros`);
  }
  const { data: me } = await adminClient.from('profiles').select('full_name, email').eq('id', req.auth!.userId).maybeSingle();
  const buffer = await maintenanceExcel({
    companyName: req.company!.company.name,
    rows: page.items,
    detail: mode === 'detail',
    generatedBy: (me?.full_name as string) || (me?.email as string) || 'Usuario',
    filters: q,
  });
  const name = `taller-${mode === 'detail' ? 'detalle' : 'reportes'}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(buffer);
});

/** PDF individual del expediente (respeta campos ocultos y el derecho de exportar). */
maintenanceRouter.get('/maintenance/records/:recordId/pdf', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const companyId = companyOf(req);
  const detail = await rpc<Omit<RecordDetail, 'relationLabels'>>(req.auth!.db, 'get_record', { p_company_id: companyId, p_record_id: recordId });
  if (!detail.actions.includes('export')) throw new AppError('forbidden', 'No tienes permiso para exportar este registro');
  const form = await rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: companyId, p_form_id: detail.form.id });
  if (form.kind !== 'maintenance') throw new AppError('invalid', 'El registro no es un reporte de taller');
  const interventions = await rpc<InterventionList>(req.auth!.db, 'list_record_interventions', { p_company_id: companyId, p_record_id: recordId });
  const relationLabels = await resolveRelationLabels(companyId, relationIds(detail.formVersion.schema, [detail.data]));
  const pdf = await maintenancePdf({ detail: { ...detail, relationLabels }, interventions: interventions.items, companyName: req.company!.company.name, today: new Date().toISOString().slice(0, 10) });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${detail.folio}-taller.pdf"`);
  res.send(pdf);
});

// ------------------------------------------------------------------
// Importar un reporte existente (vista previa → confirmación de ambigüedades)
// ------------------------------------------------------------------

const importFileSchema = z.object({
  fileName: z.string().trim().min(1).max(200).regex(/\.xlsx$/i, 'Solo archivos .xlsx'),
  contentBase64: z.string().min(10).max(1_400_000, 'El archivo es demasiado grande (máx. 1 MB)'),
});

async function readPreview(input: z.infer<typeof importFileSchema>): Promise<ImportPreview> {
  try {
    return await parseFailureReport(Buffer.from(input.contentBase64, 'base64'));
  } catch (err) {
    throw new AppError('invalid', err instanceof Error ? err.message : 'No se pudo leer el archivo');
  }
}

maintenanceRouter.post('/maintenance/import/preview', requirePermission('responses.create'), async (req, res) => {
  const input = parseBody(importFileSchema, req.body);
  const preview = await readPreview(input);
  const units = await rpc<FleetUnit[]>(req.auth!.db, 'list_fleet_units', { p_company_id: companyOf(req), p_include_inactive: false });
  const match = (n: string | null) => (n ? units.find((u) => u.unitNumber.trim().toUpperCase() === n.trim().toUpperCase()) ?? null : null);
  res.json({ ...preview, unitMatch: match(preview.header.unitNumber), relayUnitMatch: match(preview.header.relayUnitNumber) });
});

const confirmSchema = importFileSchema.extend({
  formId: z.uuid(),
  data: z.record(z.string(), z.unknown()),
  interventions: z.array(interventionInputSchema).max(50),
  decisions: z.array(z.object({ key: z.string().max(60), value: z.string().max(80), label: z.string().max(300).optional() })).max(100),
});

maintenanceRouter.post('/maintenance/import/confirm', requirePermission('responses.create'), async (req, res) => {
  const input = parseBody(confirmSchema, req.body);
  const companyId = companyOf(req);
  // Se vuelve a leer el archivo: cada ambigüedad debe tener una decisión explícita.
  const preview = await readPreview(input);
  const decided = new Set(input.decisions.filter((d) => d.value).map((d) => d.key));
  const missing = requiredDecisions(preview).filter((k) => !decided.has(k));
  if (missing.length) throw new AppError('invalid', 'Confirma los datos ambiguos antes de importar', { decisions: missing });

  const form = await rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: companyId, p_form_id: input.formId });
  if (form.kind !== 'maintenance' || !form.currentVersion || form.status !== 'published') throw new AppError('invalid', 'Elige un formulario de taller publicado');
  if (!form.rights.respond) throw new AppError('forbidden', 'No tienes permiso para responder este formulario');
  const schema = parseBody(formSchemaSchema, form.currentVersion.schema);
  const result = validateRecordData(schema, input.data, 'draft');
  if (!result.ok) {
    throw new AppError('invalid', 'Revisa los campos marcados', Object.fromEntries(Object.entries(result.errors).map(([k, v]) => [`data.${k}`, [v]])));
  }
  const refs = collectRelations(schema, result.data);
  if (refs.length) {
    const bad = await svcRead<string[]>('svc_check_relations', { p_company_id: companyId, p_refs: refs });
    if (bad.length) throw new AppError('invalid', 'Hay unidades o reportes que no existen en esta empresa', { data: bad });
  }
  const saved = await svc<{ id: string; folio: string; version: number }>(req, 'svc_save_record', {
    p_company_id: companyId, p_form_id: input.formId, p_record_id: null, p_data: result.data, p_expected_version: 1, p_submit: false,
  });
  for (const item of input.interventions) {
    await svc(req, 'svc_save_intervention', {
      p_company_id: companyId, p_record_id: saved.id, p_intervention_id: null, p_payload: interventionPayload(item), p_expected_version: null,
    });
  }
  await svc(req, 'svc_mark_imported', { p_company_id: companyId, p_record_id: saved.id, p_file_name: input.fileName, p_notes: input.decisions });
  res.status(201).json(saved);
});
