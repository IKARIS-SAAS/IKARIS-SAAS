import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { MemberRow, Paginated } from '@ikaris/shared';
import {
  buildUsername,
  can,
  createLoginMemberSchema,
  resetLoginSchema,
  suggestUsernameSchema,
  setMemberRolesSchema,
  setMemberStatusSchema,
  updateMemberOrgSchema,
  uuidSchema,
} from '@ikaris/shared';
import { decryptPassword, encryptPassword } from '../../lib/credential-cipher.ts';
import { AppError } from '../../lib/errors.ts';
import { rpc } from '../../lib/rpc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

export const membersRouter = Router();

const listQuery = z.object({
  search: z.string().max(100).optional(),
  status: z.enum(['invited', 'active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

membersRouter.get('/', requirePermission('users.view'), async (req, res) => {
  const q = parseBody(listQuery, req.query);
  const data = await rpc<Paginated<MemberRow>>(req.auth!.db, 'admin_list_members', {
    p_company_id: req.company!.company.id,
    p_search: q.search ?? null,
    p_status: q.status ?? null,
    p_page: q.page,
    p_page_size: q.pageSize,
  });
  // Dirección (users.manage en la empresa) ve la contraseña de las cuentas que puede administrar.
  if (can(req.company!.permissions, 'users.manage', 'company')) {
    const ciphers = await rpc<Record<string, string | null>>(req.auth!.db, 'admin_member_password_ciphers', { p_company_id: req.company!.company.id });
    data.items = data.items.map((m) => (m.id in ciphers ? { ...m, password: decryptPassword(ciphers[m.id]) } : m));
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(data);
});

/** Usuario sugerido "nombre.apellido" (con número si ya existe). */
membersRouter.get('/username-suggestion', requirePermission('users.manage', 'company'), async (req, res) => {
  const input = parseBody(suggestUsernameSchema, req.query);
  const base = buildUsername(input.names, input.surnames);
  if (!base) throw new AppError('invalid', 'Escribe nombre y apellido para sugerir el usuario');
  const username = await rpc<string>(req.auth!.db, 'admin_suggest_username', { p_company_id: req.company!.company.id, p_base: base });
  res.json({ username });
});

/** Crear cuenta con usuario y contraseña (sin correo ni invitación). */
membersRouter.post('/', requirePermission('users.manage', 'company'), async (req, res) => {
  const input = parseBody(createLoginMemberSchema, req.body);
  const companyId = req.company!.company.id;
  await rpc(req.auth!.db, 'admin_check_new_login', { p_company_id: companyId, p_username: input.username, p_role_keys: input.roleKeys, p_department_id: input.departmentId || null, p_position_id: input.positionId || null });
  const version = randomUUID();
  const { data, error } = await adminClient.auth.admin.createUser({
    email: `${input.username}@users.ikaris.invalid`, password: input.password, email_confirm: true,
    user_metadata: { full_name: `${input.names} ${input.surnames}` }, app_metadata: { ikaris_credential_version: version },
  });
  if (error || !data.user) throw new AppError('invalid', 'No se pudo crear la cuenta. Revisa el usuario y la política de contraseñas.');
  const userId = data.user.id;
  let memberId: string;
  try {
    memberId = await rpc<string>(adminClient, 'svc_create_login_member', {
      p_actor: req.auth!.userId, p_company_id: companyId, p_user_id: userId, p_username: input.username,
      p_role_keys: input.roleKeys, p_department_id: input.departmentId || null, p_position_id: input.positionId || null, p_version: version,
      p_cipher: encryptPassword(input.password),
    });
  } catch (failure) {
    if (!(failure instanceof AppError) || failure.code === 'internal') throw new AppError('internal', 'No se confirmó la creación. Revisa Usuarios antes de reintentar o contacta al superadministrador.');
    const cleanup = await adminClient.auth.admin.deleteUser(userId);
    if (cleanup.error) throw new AppError('internal', 'No se completó la asignación de acceso. La cuenta quedó sin empresa; contacta al superadministrador antes de reintentar.');
    throw failure;
  }
  res.status(201).json({ id: memberId, username: input.username });
});

membersRouter.put('/:memberId/credentials', requirePermission('users.manage', 'company'), async (req, res) => {
  const memberId = parseBody(uuidSchema, req.params.memberId);
  const input = parseBody(resetLoginSchema, req.body);
  const version = randomUUID();
  // Autoriza empresa, jerarquía y cuentas compartidas antes de tocar Auth.
  const target = await rpc<{ userId: string }>(req.auth!.db, 'admin_begin_login_reset', { p_company_id: req.company!.company.id, p_member_id: memberId, p_username: input.username, p_version: version });
  const { error } = await adminClient.auth.admin.updateUserById(target.userId, { password: input.password, email_confirm: true, app_metadata: { ikaris_credential_version: version } });
  if (error) throw new AppError('invalid', 'No se completó el cambio de contraseña. Reintenta con una contraseña válida; el acceso queda bloqueado hasta completarlo.');
  await rpc(adminClient, 'svc_finish_login_reset', { p_user_id: target.userId, p_version: version, p_cipher: encryptPassword(input.password) });
  res.status(204).end();
});

membersRouter.put('/:memberId/roles', requirePermission('users.manage', 'company'), async (req, res) => {
  const memberId = parseBody(uuidSchema, req.params.memberId);
  const { roleKeys } = parseBody(setMemberRolesSchema, req.body);
  await rpc(req.auth!.db, 'admin_set_member_roles', {
    p_company_id: req.company!.company.id,
    p_member_id: memberId,
    p_role_keys: roleKeys,
  });
  res.status(204).end();
});

membersRouter.patch('/:memberId/status', requirePermission('users.manage', 'company'), async (req, res) => {
  const memberId = parseBody(uuidSchema, req.params.memberId);
  const { status } = parseBody(setMemberStatusSchema, req.body);
  await rpc(req.auth!.db, 'admin_set_member_status', {
    p_company_id: req.company!.company.id,
    p_member_id: memberId,
    p_status: status,
  });
  res.status(204).end();
});

membersRouter.patch('/:memberId/org', async (req, res) => {
  const memberId = parseBody(uuidSchema, req.params.memberId);
  const input = parseBody(updateMemberOrgSchema, req.body);
  await rpc(req.auth!.db, 'admin_update_member_org', {
    p_company_id: req.company!.company.id,
    p_member_id: memberId,
    p_department_id: input.departmentId,
    p_position_id: input.positionId,
  });
  res.status(204).end();
});
