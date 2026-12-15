import { Router } from 'express';
import { z } from 'zod';
import type { AuditRow, Paginated } from '@ikaris/shared';
import { rpc } from '../../lib/rpc.ts';
import { requirePermission } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';

export const auditRouter = Router();

auditRouter.get('/', requirePermission('audit.view', 'company'), async (req, res) => {
  const q = parseBody(
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(30),
    }),
    req.query,
  );
  const data = await rpc<Paginated<AuditRow>>(req.auth!.db, 'admin_list_audit', {
    p_company_id: req.company!.company.id,
    p_page: q.page,
    p_page_size: q.pageSize,
  });
  res.json(data);
});
