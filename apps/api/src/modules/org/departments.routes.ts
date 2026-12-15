import { Router } from 'express';
import type { DepartmentRow } from '@ikaris/shared';
import { saveDepartmentSchema, uuidSchema } from '@ikaris/shared';
import { rpc } from '../../lib/rpc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

export const departmentsRouter = Router();

departmentsRouter.get('/', async (req, res) => {
  const data = await rpc<DepartmentRow[]>(req.auth!.db, 'list_departments', { p_company_id: req.company!.company.id });
  res.json(data);
});

departmentsRouter.post('/', requirePermission('org.manage', 'company'), async (req, res) => {
  const input = parseBody(saveDepartmentSchema, req.body);
  const id = await rpc<string>(req.auth!.db, 'admin_save_department', {
    p_company_id: req.company!.company.id,
    p_department_id: null,
    p_name: input.name,
    p_code: input.code,
    p_parent_id: input.parentId ?? null,
    p_is_active: input.isActive,
    p_icon: input.icon ?? null,
    p_color: input.color ?? null,
  });
  res.status(201).json({ id });
});

departmentsRouter.put('/:departmentId', requirePermission('org.manage', 'company'), async (req, res) => {
  const departmentId = parseBody(uuidSchema, req.params.departmentId);
  const input = parseBody(saveDepartmentSchema, req.body);
  await rpc(req.auth!.db, 'admin_save_department', {
    p_company_id: req.company!.company.id,
    p_department_id: departmentId,
    p_name: input.name,
    p_code: input.code,
    p_parent_id: input.parentId ?? null,
    p_is_active: input.isActive,
    p_icon: input.icon ?? null,
    p_color: input.color ?? null,
  });
  res.status(204).end();
});
