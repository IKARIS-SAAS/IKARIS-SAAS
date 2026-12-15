import { Router } from 'express';
import { z } from 'zod';
import type { FormDetail, FormListItem, RecordListResponse, SavedView } from '@ikaris/shared';
import {
  allFields,
  formAccessRulesSchema,
  formSchemaSchema,
  maintenanceContractErrors,
  recordQuerySchema,
  saveFormDraftSchema,
  uuidSchema,
  workflowSchema,
  type FormSchema,
  type Workflow,
} from '@ikaris/shared';
import { AppError } from '../../lib/errors.ts';
import { relationIds, resolveRelationLabels } from '../../lib/relations.ts';
import { rpc } from '../../lib/rpc.ts';
import { svc } from '../../lib/svc.ts';
import { parseBody } from '../../middleware/validate.ts';

export const formsRouter = Router();

/** Comprueba que el flujo solo use campos existentes del formulario. */
function assertWorkflowMatchesSchema(schema: FormSchema, workflow: Workflow) {
  const keys = new Set(allFields(schema).map((f) => f.key));
  for (const step of workflow.steps) {
    if (step.condition && !keys.has(step.condition.field)) {
      throw new AppError('invalid', `El paso «${step.name}» usa un campo que no existe: ${step.condition.field}`);
    }
  }
  for (const f of allFields(schema)) {
    if (f.visibleIf && !keys.has(f.visibleIf.field)) {
      throw new AppError('invalid', `«${f.label}» depende de un campo que no existe: ${f.visibleIf.field}`);
    }
  }
}

export function buildRecordParams(q: Partial<z.infer<typeof recordQuerySchema>>) {
  return {
    page: q.page ?? 1,
    pageSize: q.pageSize ?? 20,
    search: q.search ?? null,
    status: q.status ?? null,
    owner: q.owner ?? null,
    from: q.from ?? null,
    to: q.to ?? null,
    mine: q.mine ?? false,
    deleted: q.deleted ?? false,
    sort: q.sort ? { field: q.sort, dir: q.dir ?? 'desc' } : undefined,
    filters: q.filters ?? [],
  };
}

formsRouter.get('/', async (req, res) => {
  res.json(await rpc<FormListItem[]>(req.auth!.db, 'list_forms', { p_company_id: req.company!.company.id }));
});

formsRouter.get('/theme/departments', async (req, res) => {
  res.json(await rpc(req.auth!.db, 'form_theme_departments', { p_company_id: req.company!.company.id }));
});

formsRouter.get('/:formId', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  res.json(await rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: req.company!.company.id, p_form_id: formId }));
});

/** Crear formulario (borrador). Se permite guardar incompleto; se valida completo al publicar. */
formsRouter.post('/', async (req, res) => {
  const input = parseBody(saveFormDraftSchema, req.body);
  const id = await svc<string>(req, 'svc_save_form', {
    p_company_id: req.company!.company.id,
    p_form_id: null,
    p_code: input.code,
    p_name: input.name,
    p_description: input.description ?? null,
    p_category: input.category ?? null,
    p_department_id: input.departmentId ?? null,
    p_schema: input.schema,
    p_workflow: input.workflow,
  });
  res.status(201).json({ id });
});

formsRouter.put('/:formId', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const input = parseBody(saveFormDraftSchema, req.body);
  await svc(req, 'svc_save_form', {
    p_company_id: req.company!.company.id,
    p_form_id: formId,
    p_code: input.code,
    p_name: input.name,
    p_description: input.description ?? null,
    p_category: input.category ?? null,
    p_department_id: input.departmentId ?? null,
    p_schema: input.schema,
    p_workflow: input.workflow,
  });
  res.status(204).end();
});

/** Publicar: valida el borrador completo y crea una versión inmutable. */
formsRouter.post('/:formId/publish', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const form = await rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: req.company!.company.id, p_form_id: formId });
  if (!form.draft) throw new AppError('forbidden', 'No tienes permiso para publicar este formulario');
  const schema = parseBody(formSchemaSchema, form.draft.schema);
  const workflow = parseBody(workflowSchema, form.draft.workflow);
  assertWorkflowMatchesSchema(schema, workflow);
  // Formulario de taller: los reportes, indicadores y exportaciones dependen de ciertos campos.
  if (form.kind === 'maintenance') {
    const contract = maintenanceContractErrors(schema);
    if (contract.length) throw new AppError('invalid', contract[0]!, { schema: contract });
  }
  const version = await svc<number>(req, 'svc_publish_form', { p_company_id: req.company!.company.id, p_form_id: formId });
  res.json({ version });
});

formsRouter.patch('/:formId/status', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const { status } = parseBody(z.object({ status: z.enum(['published', 'archived']) }), req.body);
  await svc(req, 'svc_set_form_status', { p_company_id: req.company!.company.id, p_form_id: formId, p_status: status });
  res.status(204).end();
});

/** Eliminar: solo formularios que nunca se publicaron y sin respuestas (los publicados se archivan). */
formsRouter.delete('/:formId', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  await svc(req, 'svc_delete_form', { p_company_id: req.company!.company.id, p_form_id: formId });
  res.status(204).end();
});

formsRouter.post('/:formId/duplicate', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const input = parseBody(saveFormDraftSchema.pick({ code: true, name: true }), req.body);
  const id = await svc<string>(req, 'svc_duplicate_form', {
    p_company_id: req.company!.company.id,
    p_form_id: formId,
    p_code: input.code,
    p_name: input.name,
  });
  res.status(201).json({ id });
});

formsRouter.put('/:formId/access', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const { rules } = parseBody(formAccessRulesSchema, req.body);
  await svc(req, 'svc_set_form_access', { p_company_id: req.company!.company.id, p_form_id: formId, p_rules: rules });
  res.status(204).end();
});

/** Tabla de respuestas (paginación, filtros y orden en el servidor). */
formsRouter.get('/:formId/records', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const q = parseBody(recordQuerySchema, req.query);
  const companyId = req.company!.company.id;
  const [list, form] = await Promise.all([
    rpc<Omit<RecordListResponse, 'relationLabels'>>(req.auth!.db, 'list_records', {
      p_company_id: companyId,
      p_form_id: formId,
      p_params: buildRecordParams(q),
    }),
    rpc<FormDetail>(req.auth!.db, 'get_form', { p_company_id: companyId, p_form_id: formId }),
  ]);
  const schema = form.currentVersion?.schema;
  const relationLabels = schema ? await resolveRelationLabels(companyId, relationIds(schema, list.items.map((i) => i.data))) : {};
  res.json({ ...list, relationLabels });
});

formsRouter.get('/:formId/views', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  res.json(await rpc<SavedView[]>(req.auth!.db, 'list_saved_views', { p_company_id: req.company!.company.id, p_form_id: formId }));
});

formsRouter.post('/:formId/views', async (req, res) => {
  const formId = parseBody(uuidSchema, req.params.formId);
  const input = parseBody(z.object({ name: z.string().trim().min(1).max(60), config: z.record(z.string(), z.unknown()) }), req.body);
  const id = await rpc<string>(req.auth!.db, 'save_saved_view', {
    p_company_id: req.company!.company.id,
    p_form_id: formId,
    p_name: input.name,
    p_config: input.config,
  });
  res.status(201).json({ id });
});

formsRouter.delete('/views/:viewId', async (req, res) => {
  const viewId = parseBody(uuidSchema, req.params.viewId);
  await rpc(req.auth!.db, 'delete_saved_view', { p_view_id: viewId });
  res.status(204).end();
});
