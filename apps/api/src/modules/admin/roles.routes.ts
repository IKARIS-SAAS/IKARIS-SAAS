import { Router } from 'express';
import type { PermissionRow, RoleRow } from '@ikaris/shared';
import { saveRoleSchema, uuidSchema } from '@ikaris/shared';
import { rpc } from '../../lib/rpc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

export const rolesRouter = Router();

rolesRouter.get('/', async (req, res) => {
  const roles = await rpc<RoleRow[]>(req.auth!.db, 'admin_list_roles', { p_company_id: req.company!.company.id });
  res.json(roles);
});

rolesRouter.get('/permissions', async (req, res) => {
  const permissions = await rpc<PermissionRow[]>(req.auth!.db, 'list_permissions');
  res.json(permissions);
});

rolesRouter.post('/', requirePermission('roles.manage', 'company'), async (req, res) => {
  const input = parseBody(saveRoleSchema, req.body);
  const id = await rpc<string>(req.auth!.db, 'admin_save_role', {
    p_company_id: req.company!.company.id,
    p_role_id: null,
    p_key: input.key,
    p_name: input.name,
    p_description: input.description ?? null,
    p_permissions: input.permissions,
  });
  res.status(201).json({ id });
});

rolesRouter.put('/:roleId', requirePermission('roles.manage', 'company'), async (req, res) => {
  const roleId = parseBody(uuidSchema, req.params.roleId);
  const input = parseBody(saveRoleSchema, req.body);
  await rpc(req.auth!.db, 'admin_save_role', {
    p_company_id: req.company!.company.id,
    p_role_id: roleId,
    p_key: input.key,
    p_name: input.name,
    p_description: input.description ?? null,
    p_permissions: input.permissions,
  });
  res.status(204).end();
});
