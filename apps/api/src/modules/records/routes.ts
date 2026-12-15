import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { requirePermission } from '../../middleware/company.ts';
import { z } from 'zod';
import type { FormDetail, RecordDetail } from '@ikaris/shared';
import {
  RECORD_STATUSES,
  createRecordDefaults,
  collectFileIds,
  collectRelations,
  commentSchema,
  formSchemaSchema,
  registerFileSchema,
  saveRecordSchema,
  transitionSchema,
  uploadRequestSchema,
  uuidSchema,
  validateRecordData,
  type FormSchema,
  type RecordData,
} from '@ikaris/shared';
import { logger } from '../../lib/logger.ts';
import { AppError } from '../../lib/errors.ts';
import { relationIds, resolveRelationLabels } from '../../lib/relations.ts';
import { rpc } from '../../lib/rpc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { svc, svcRead } from '../../lib/svc.ts';
import { parseBody } from '../../middleware/validate.ts';
import { recordPdf } from '../exports/pdf.ts';

export const recordsRouter = Router();
const BUCKET = 'record-files';

interface RawRecord {
  id: string;
  formId: string;
  formVersionId: string;
  data: RecordData;
  schema: FormSchema;
  status: string;
  version: number;
  ownerUserId: string;
}

function invalidData(errors: Record<string, string>): never {
  const details: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(errors)) details[`data.${k}`] = [v];
  throw new AppError('invalid', 'Revisa los campos marcados', details);
}

/** Verifica relaciones (misma empresa) y archivos (pertenecen al registro). */
async function verifyReferences(req: Request, schema: FormSchema, data: RecordData, recordId: string | null) {
  const companyId = req.company!.company.id;
  const refs = collectRelations(schema, data);
  if (refs.length) {
    const missing = await svcRead<string[]>('svc_check_relations', { p_company_id: companyId, p_refs: refs });
    if (missing.length) {
      invalidData(Object.fromEntries(missing.map((k) => [k, 'El elemento seleccionado no existe o pertenece a otra empresa'])));
    }
  }
  const fileIds = collectFileIds(schema, data);
  if (fileIds.length) {
    if (!recordId) throw new AppError('invalid', 'Guarda el borrador antes de adjuntar archivos');
    const { data: files, error } = await adminClient
      .from('record_files')
      .select('id')
      .eq('company_id', companyId)
      .eq('record_id', recordId)
      .is('deleted_at', null)
      .in('id', fileIds);
    if (error) {
      logger.error({ code: error.code, message: error.message, requestId: req.requestId }, 'No se pudieron verificar los adjuntos');
      throw new AppError('internal', 'No se pudieron verificar los adjuntos. Revisa la configuración de permisos de la API');
    }
    if ((files ?? []).length !== new Set(fileIds).size) throw new AppError('invalid', 'Hay archivos que no pertenecen a este registro');
  }
}

async function loadDetail(req: Request, recordId: string): Promise<RecordDetail> {
  const companyId = req.company!.company.id;
  const detail = await rpc<Omit<RecordDetail, 'relationLabels'>>(req.auth!.db, 'get_record', {
    p_company_id: companyId,
    p_record_id: recordId,
  });
  const relationLabels = await resolveRelationLabels(companyId, relationIds(detail.formVersion.schema, [detail.data]));
  return { ...detail, relationLabels };
}

/** Nueva respuesta (borrador o envío directo). */
recordsRouter.post('/forms/:formId/records', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const input = parseBody(saveRecordSchema, req.body);
  const companyId = req.company!.company.id;
  const form = await rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: companyId, p_form_id: formId });
  if (!form.currentVersion || form.status !== 'published') throw new AppError('invalid', 'El formulario no está publicado');
  if (!form.rights.respond) throw new AppError('forbidden', 'No tienes permiso para responder este formulario');

  const schema = parseBody(formSchemaSchema, form.currentVersion.schema);
  const result = validateRecordData(schema, { ...createRecordDefaults(schema), ...input.data }, input.submit ? 'submit' : 'draft');
  if (!result.ok) invalidData(result.errors);
  await verifyReferences(req, schema, result.data, null);

  const saved = await svc<{ id: string; folio: string; status: string; version: number }>(req, 'svc_save_record', {
    p_company_id: companyId,
    p_form_id: formId,
    p_record_id: null,
    p_data: result.data,
    p_expected_version: 1,
    p_submit: input.submit,
  });
  res.status(201).json(saved);
});

recordsRouter.get('/records/:recordId', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  res.json(await loadDetail(req, recordId));
});

/**
 * Editar respuesta. Los campos que el usuario NO puede ver se conservan con
 * su valor actual (no puede borrarlos ni sobrescribirlos).
 */
recordsRouter.put('/records/:recordId', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(saveRecordSchema.required({ version: true }), req.body);
  const companyId = req.company!.company.id;

  // Confirma acceso y obtiene los campos ocultos para este usuario.
  const visible = await rpc<{ hiddenKeys: string[]; actions: string[] }>(req.auth!.db, 'get_record', {
    p_company_id: companyId,
    p_record_id: recordId,
  });
  if (!visible.actions.includes('edit')) throw new AppError('forbidden', 'No puedes editar este registro en su estado actual');

  const raw = await svcRead<RawRecord | null>('svc_record_raw', { p_company_id: companyId, p_record_id: recordId });
  if (!raw) throw new AppError('not_found', 'El registro no existe');

  const merged: RecordData = { ...input.data };
  for (const key of visible.hiddenKeys) {
    if (key in raw.data) merged[key] = raw.data[key];
    else delete merged[key];
  }
  const schema = parseBody(formSchemaSchema, raw.schema);
  // Un registro ya enviado (en revisión, aprobado…) siempre debe quedar completo.
  const mode = input.submit || !['draft', 'returned'].includes(raw.status) ? 'submit' : 'draft';
  const result = validateRecordData(schema, merged, mode);
  if (!result.ok) invalidData(result.errors);
  await verifyReferences(req, schema, result.data, recordId);

  const saved = await svc(req, 'svc_save_record', {
    p_company_id: companyId,
    p_form_id: raw.formId,
    p_record_id: recordId,
    p_data: result.data,
    p_expected_version: input.version,
    p_submit: input.submit,
  });
  res.json(saved);
});

/**
 * Edición rápida de un campo de estado (status_select).
 * Usa svc_set_record_field: cambia solo esa llave, valida que el valor sea una
 * opción del campo y NO reinicia la revisión ni anula aprobaciones.
 */
recordsRouter.patch('/records/:recordId/fields/:fieldKey', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const fieldKey = parseBody(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), req.params.fieldKey);
  const input = parseBody(z.object({ value: z.string().max(80).nullable(), version: z.number().int().positive() }), req.body);
  res.json(await svc(req, 'svc_set_record_field', {
    p_company_id: req.company!.company.id,
    p_record_id: recordId,
    p_field_key: fieldKey,
    p_value: input.value,
    p_expected_version: input.version,
  }));
});

/** Cambio administrativo de estado: requiere el permiso responses.change_status (alcance empresa). */
recordsRouter.post('/records/:recordId/status', requirePermission('responses.change_status', 'company'), async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(z.object({
    status: z.enum(RECORD_STATUSES), version: z.number().int().positive(), comment: z.string().trim().max(1000).nullable().optional(),
  }), req.body);
  if (['returned', 'rejected', 'cancelled'].includes(input.status) && !input.comment?.trim()) {
    throw new AppError('invalid', 'Escribe el motivo del cambio');
  }
  const companyId = req.company!.company.id;
  // El detalle confirma el alcance antes de leer el contenido completo para validarlo.
  await rpc(req.auth!.db, 'get_record', { p_company_id: companyId, p_record_id: recordId });
  const raw = await svcRead<RawRecord | null>('svc_record_raw', { p_company_id: companyId, p_record_id: recordId });
  if (!raw) throw new AppError('not_found', 'El registro no existe');
  if (raw.version !== input.version) throw new AppError('conflict', 'Otra persona actualizó este registro. Recarga para ver los cambios');
  if (input.status === 'approved' || input.status === 'in_review') {
    const schema = parseBody(formSchemaSchema, raw.schema);
    const validated = validateRecordData(schema, raw.data, 'submit');
    if (!validated.ok) throw new AppError('invalid', 'Completa los campos obligatorios del registro antes de aprobarlo o enviarlo a revisión',
      Object.fromEntries(Object.entries(validated.errors).map(([key, message]) => [`data.${key}`, [message]])));
    await verifyReferences(req, schema, validated.data, recordId);
  }
  // La función comprueba de nuevo el permiso, empresa, estado y versión bajo bloqueo.
  res.json(await svc(req, 'svc_admin_set_record_status', {
    p_company_id: companyId, p_record_id: recordId, p_status: input.status, p_expected_version: input.version, p_comment: input.comment || null,
  }));
});

recordsRouter.post('/records/:recordId/transition', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(transitionSchema, req.body);
  if (['reject', 'return', 'cancel'].includes(input.action) && !input.comment?.trim()) {
    throw new AppError('invalid', 'Escribe el motivo');
  }
  const result = await svc(req, 'svc_transition', {
    p_company_id: req.company!.company.id,
    p_record_id: recordId,
    p_action: input.action,
    p_expected_version: input.version,
    p_comment: input.comment ?? null,
  });
  res.json(result);
});

/** Acciones masivas: se procesan una por una; cada una se valida por separado. */
recordsRouter.post('/records/bulk', async (req, res) => {
  const input = parseBody(
    z.object({
      action: z.enum(['approve', 'delete']),
      items: z.array(z.object({ id: z.uuid(), version: z.number().int().positive() })).min(1).max(100),
      comment: z.string().trim().max(1000).nullable().optional(),
    }),
    req.body,
  );
  const results: { id: string; ok: boolean; message?: string }[] = [];
  for (const item of input.items) {
    try {
      await svc(req, 'svc_transition', {
        p_company_id: req.company!.company.id,
        p_record_id: item.id,
        p_action: input.action,
        p_expected_version: item.version,
        p_comment: input.comment ?? null,
      });
      results.push({ id: item.id, ok: true });
    } catch (err) {
      results.push({ id: item.id, ok: false, message: err instanceof AppError ? err.message : 'Error inesperado' });
    }
  }
  res.json({ results, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
});

recordsRouter.post('/records/:recordId/comments', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const { body } = parseBody(commentSchema, req.body);
  const id = await svc<string>(req, 'svc_add_comment', { p_company_id: req.company!.company.id, p_record_id: recordId, p_body: body });
  res.status(201).json({ id });
});

// ---------------------------- Archivos ----------------------------

function safeFileName(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .slice(-120) || 'archivo'
  );
}

/** Paso 1: autoriza y entrega una URL firmada para subir directo a Storage. */
recordsRouter.post('/records/:recordId/files/upload-url', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(uploadRequestSchema, req.body);
  const companyId = req.company!.company.id;
  const detail = await rpc<{ actions: string[]; formVersion: { schema: FormSchema } }>(req.auth!.db, 'get_record', {
    p_company_id: companyId,
    p_record_id: recordId,
  });
  if (!detail.actions.includes('edit')) throw new AppError('forbidden', 'No puedes adjuntar archivos a este registro');
  const field = detail.formVersion.schema.sections.flatMap((s) => s.fields).find((f) => f.key === input.fieldKey);
  if (!field || field.type !== 'file') throw new AppError('invalid', 'El campo no admite archivos');
  if (field.accept === 'image' && !input.mimeType.startsWith('image/')) throw new AppError('invalid', 'Este campo solo admite imágenes');

  const path = `${companyId}/${recordId}/${randomUUID()}-${safeFileName(input.fileName)}`;
  const { data, error } = await adminClient.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new AppError('internal', 'No se pudo preparar la carga del archivo');
  res.json({ path: data.path, token: data.token, signedUrl: data.signedUrl });
});

/** Paso 2: confirma que el archivo existe en Storage y lo registra. */
recordsRouter.post('/records/:recordId/files', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const input = parseBody(registerFileSchema, req.body);
  const companyId = req.company!.company.id;
  if (!input.path.startsWith(`${companyId}/${recordId}/`)) throw new AppError('invalid', 'Ruta de archivo no válida');

  const { data: info, error } = await adminClient.storage.from(BUCKET).info(input.path);
  if (error || !info) throw new AppError('invalid', 'El archivo no se subió correctamente. Intenta de nuevo');
  const meta = info as unknown as { size?: number; contentType?: string };
  const size = meta.size ?? input.size;
  if (size > 25 * 1024 * 1024) {
    await adminClient.storage.from(BUCKET).remove([input.path]);
    throw new AppError('invalid', 'El archivo supera 25 MB');
  }

  const id = await svc<string>(req, 'svc_register_file', {
    p_company_id: companyId,
    p_record_id: recordId,
    p_field_key: input.fieldKey,
    p_storage_path: input.path,
    p_file_name: input.fileName,
    p_mime_type: meta.contentType ?? input.mimeType,
    p_size: size,
  });
  res.status(201).json({ id });
});

/** URL privada: 60 s para descargar; 10 min sin forzar descarga para la vista previa. */
recordsRouter.get('/files/:fileId/url', async (req, res) => {
  const fileId = parseBody(uuidSchema, req.params.fileId);
  const { mode } = parseBody(z.object({ mode: z.enum(['download', 'preview']).optional() }), req.query);
  const file = await svc<{ path: string; fileName: string }>(req, 'svc_file_for_download', {
    p_company_id: req.company!.company.id,
    p_file_id: fileId,
  });
  const { data, error } = await adminClient.storage.from(BUCKET).createSignedUrl(file.path, mode === 'preview' ? 600 : 60, mode === 'preview' ? undefined : { download: file.fileName });
  if (error || !data) throw new AppError('internal', 'No se pudo generar el enlace de descarga');
  res.json({ url: data.signedUrl });
});

recordsRouter.delete('/files/:fileId', async (req, res) => {
  const fileId = parseBody(uuidSchema, req.params.fileId);
  await svc(req, 'svc_remove_file', { p_company_id: req.company!.company.id, p_file_id: fileId });
  res.status(204).end();
});

/** Ficha PDF de una respuesta (respeta campos ocultos del usuario). */
recordsRouter.get('/records/:recordId/pdf', async (req, res) => {
  const recordId = parseBody(uuidSchema, req.params.recordId);
  const detail = await loadDetail(req, recordId);
  if (!detail.actions.includes('export')) throw new AppError('forbidden', 'No tienes permiso para exportar este registro');
  const pdf = await recordPdf(detail, req.company!.company.name);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${detail.folio}.pdf"`);
  res.send(pdf);
});
