import { Router } from 'express';
import type { TeamRow } from '@ikaris/shared';
import { saveTeamSchema, uuidSchema } from '@ikaris/shared';
import { rpc } from '../../lib/rpc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

/**
 * Equipos de la empresa activa (base del alcance "equipo" en permisos).
 * Las llaves compuestas en BD rechazan líderes o integrantes de otra empresa.
 */
export const teamsRouter = Router();

teamsRouter.get('/', async (req, res) => {
  res.json(await rpc<TeamRow[]>(req.auth!.db, 'list_teams', { p_company_id: req.company!.company.id }));
});

function teamArgs(companyId: string, teamId: string | null, input: ReturnType<typeof saveTeamSchema.parse>) {
  return {
    p_company_id: companyId,
    p_team_id: teamId,
    p_name: input.name,
    p_department_id: input.departmentId ?? null,
    p_lead_member_id: input.leadMemberId ?? null,
    p_member_ids: [...new Set(input.memberIds)],
    p_is_active: input.isActive,
  };
}

teamsRouter.post('/', requirePermission('org.manage', 'company'), async (req, res) => {
  const input = parseBody(saveTeamSchema, req.body);
  const id = await rpc<string>(req.auth!.db, 'admin_save_team', teamArgs(req.company!.company.id, null, input));
  res.status(201).json({ id });
});

teamsRouter.put('/:teamId', requirePermission('org.manage', 'company'), async (req, res) => {
  const teamId = parseBody(uuidSchema, req.params.teamId);
  const input = parseBody(saveTeamSchema, req.body);
  await rpc(req.auth!.db, 'admin_save_team', teamArgs(req.company!.company.id, teamId, input));
  res.status(204).end();
});
