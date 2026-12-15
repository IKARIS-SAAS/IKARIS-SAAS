import { Router } from 'express';
import { z } from 'zod';
import type { CompanySummary, MeResponse } from '@ikaris/shared';
import { requireCompany } from '../../middleware/company.ts';
import { parseBody } from '../../middleware/validate.ts';
import { AppError } from '../../lib/errors.ts';
import { rpc } from '../../lib/rpc.ts';

export const meRouter = Router();

/** Perfil del usuario y empresas a las que tiene acceso explícito. */
meRouter.get('/', async (req, res) => {
  const db = req.auth!.db;
  const [profile, companies] = await Promise.all([
    rpc<MeResponse['user'] | null>(db, 'get_my_profile'),
    rpc<CompanySummary[]>(db, 'get_my_companies'),
  ]);
  if (!profile) throw new AppError('forbidden', 'Tu cuenta está desactivada. Contacta a tu administrador');
  const body: MeResponse = { user: profile, companies };
  res.json(body);
});

/** Permisos efectivos en la empresa activa (encabezado X-Company-Id). */
meRouter.get('/context', requireCompany, (req, res) => {
  res.json(req.company);
});

meRouter.patch('/profile', async (req, res) => {
  const { fullName } = parseBody(z.object({ fullName: z.string().trim().min(2).max(160) }), req.body);
  await rpc(req.auth!.db, 'update_my_profile', { p_full_name: fullName });
  res.status(204).end();
});
