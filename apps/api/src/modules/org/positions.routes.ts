import { Router } from 'express';
import type { PositionRow } from '@ikaris/shared';
import { savePositionSchema, uuidSchema } from '@ikaris/shared';
import { rpc } from '../../lib/rpc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

/** Puestos de la empresa activa. Leer: org.view o users.view; escribir: org.manage. La BD lo vuelve a comprobar. */
export const positionsRouter = Router();

positionsRouter.get('/', async (req, res) => {
  res.json(await rpc<PositionRow[]>(req.auth!.db, 'list_positions', { p_company_id: req.company!.company.id }));
});

positionsRouter.post('/', requirePermission('org.manage', 'company'), async (req, res) => {
  const input = parseBody(savePositionSchema, req.body);
  const id = await rpc<string>(req.auth!.db, 'admin_save_position', {
    p_company_id: req.company!.company.id,
    p_position_id: null,
    p_name: input.name,
    p_department_id: input.departmentId ?? null,
    p_is_active: input.isActive,
  });
  res.status(201).json({ id });
});

positionsRouter.put('/:positionId', requirePermission('org.manage', 'company'), async (req, res) => {
  const positionId = parseBody(uuidSchema, req.params.positionId);
  const input = parseBody(savePositionSchema, req.body);
  await rpc(req.auth!.db, 'admin_save_position', {
    p_company_id: req.company!.company.id,
    p_position_id: positionId,
    p_name: input.name,
    p_department_id: input.departmentId ?? null,
    p_is_active: input.isActive,
  });
  res.status(204).end();
});
