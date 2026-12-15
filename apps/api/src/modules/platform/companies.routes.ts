import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AuditRow, MeResponse, Paginated, PlatformAdminRow, PlatformCompanyRow } from '@ikaris/shared';
import { createCompanySchema, inviteSuperAdminSchema, uuidSchema } from '@ikaris/shared';
import { env } from '../../config/env.ts';
import { AppError } from '../../lib/errors.ts';
import { logger } from '../../lib/logger.ts';
import { rpc } from '../../lib/rpc.ts';
import { adminClient } from '../../lib/supabase.ts';
import { parseBody } from '../../middleware/validate.ts';

/**
 * Rutas de superadministrador. La base de datos valida el nivel en cada
 * función; este middleware además evita efectos externos (como enviar una
 * invitación) antes de esa validación.
 */
async function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const profile = await rpc<MeResponse['user'] | null>(req.auth!.db, 'get_my_profile');
  if (!profile?.isPlatformAdmin) {
    throw new AppError('forbidden', 'Solo el superadministrador de la plataforma puede hacer esto');
  }
  next();
}

export const platformRouter = Router();
platformRouter.use(requirePlatformAdmin);

platformRouter.get('/companies', async (req, res) => {
  res.json(await rpc<PlatformCompanyRow[]>(req.auth!.db, 'platform_list_companies'));
});

platformRouter.post('/companies', async (req, res) => {
  const input = parseBody(createCompanySchema, req.body);
  const id = await rpc<string>(req.auth!.db, 'platform_create_company', {
    p_name: input.name,
    p_slug: input.slug,
    p_folio_prefix: input.folioPrefix,
    p_legal_name: input.legalName ?? null,
  });
  res.status(201).json({ id });
});

platformRouter.get('/admins', async (req, res) => {
  res.json(await rpc<PlatformAdminRow[]>(req.auth!.db, 'platform_list_admins'));
});

/** Agrega un superadministrador: lo invita si no tiene cuenta y le otorga el nivel. */
platformRouter.post('/admins', async (req, res) => {
  const input = parseBody(inviteSuperAdminSchema, req.body);

  const { data: existing, error: lookupError } = await adminClient
    .from('profiles')
    .select('id')
    .eq('email', input.email)
    .maybeSingle();
  if (lookupError) throw new AppError('internal', 'No se pudo verificar el correo');

  let userId = existing?.id as string | undefined;
  let invited = false;
  if (!userId) {
    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(input.email, {
      data: { full_name: input.fullName },
      redirectTo: `${env.APP_URL}/restablecer-contrasena`,
    });
    if (error || !data.user) {
      logger.warn({ err: error, requestId: req.requestId }, 'Fallo al invitar superadministrador');
      throw new AppError('invalid', 'No se pudo enviar la invitación. Verifica el correo e intenta de nuevo');
    }
    userId = data.user.id;
    invited = true;
  }

  await rpc(req.auth!.db, 'platform_set_platform_admin', { p_user_id: userId, p_enabled: true });
  res.status(201).json({ id: userId, invited });
});

platformRouter.delete('/admins/:userId', async (req, res) => {
  const userId = parseBody(uuidSchema, req.params.userId);
  await rpc(req.auth!.db, 'platform_set_platform_admin', { p_user_id: userId, p_enabled: false });
  res.status(204).end();
});

platformRouter.get('/audit', async (req, res) => {
  const q = parseBody(
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(30),
    }),
    req.query,
  );
  res.json(await rpc<Paginated<AuditRow>>(req.auth!.db, 'platform_list_audit', { p_page: q.page, p_page_size: q.pageSize }));
});
