import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { loginPasswordSchema, usernameSchema, type LoginAccount } from '@ikaris/shared';
import { env } from '../../config/env.ts';
import { encryptPassword } from '../../lib/credential-cipher.ts';
import { AppError } from '../../lib/errors.ts';
import { rpc } from '../../lib/rpc.ts';
import { adminClient, createPasswordClient } from '../../lib/supabase.ts';
import { parseBody } from '../../middleware/validate.ts';

export const loginRouter = Router();
export const accountRouter = Router();
const limit = () => rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => env.NODE_ENV === 'test', handler: (_req, res) => res.status(429).json({ error: { code: 'rate_limited', message: 'Demasiados intentos. Espera unos minutos.' } }) });
export interface CredentialState extends LoginAccount { email: string; version: string | null }

loginRouter.post('/login', limit(), async (req, res) => {
  const input = parseBody(z.object({ username: usernameSchema, password: z.string().min(1).max(128) }), req.body);
  const identity = await rpc<{ id: string; email: string; active: boolean; pending: boolean } | null>(adminClient, 'svc_login_identity', { p_username: input.username });
  // Siempre se consulta Auth, incluso para un nombre inexistente. No se publica el correo asociado.
  const { data, error } = await createPasswordClient().auth.signInWithPassword({ email: identity?.email ?? 'unknown-login@users.ikaris.invalid', password: input.password });
  if (error || !data.session || !identity?.active || identity.pending || data.user?.id !== identity.id) throw new AppError('unauthorized', 'Usuario o contraseña incorrectos');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
});

accountRouter.get('/account', async (req, res) => {
  const state = await rpc<CredentialState>(req.auth!.db, 'get_login_state');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ username: state.username, mustChangePassword: state.mustChangePassword });
});

accountRouter.post('/password', limit(), async (req, res) => {
  const { currentPassword, password } = parseBody(z.object({ currentPassword: z.string().min(1).max(128), password: loginPasswordSchema }).refine((v) => v.currentPassword !== v.password, { path: ['password'], message: 'Elige una contraseña diferente a la temporal o actual' }), req.body);
  const state = await rpc<CredentialState>(req.auth!.db, 'get_login_state');
  const { data, error } = await createPasswordClient().auth.signInWithPassword({ email: state.email, password: currentPassword });
  if (error || data.user?.id !== req.auth!.userId) throw new AppError('invalid', 'La contraseña actual no es correcta');
  const changed = await adminClient.auth.admin.updateUserById(req.auth!.userId, { password });
  if (changed.error) throw new AppError('invalid', 'No se pudo actualizar la contraseña. Intenta de nuevo.');
  await rpc(adminClient, 'svc_finish_own_password', { p_user_id: req.auth!.userId, p_version: state.version, p_cipher: encryptPassword(password) });
  res.status(204).end();
});

/** Impide utilizar la API operativa mientras la contraseña sea temporal. */
export async function requirePermanentPassword(req: import('express').Request, _res: import('express').Response, next: import('express').NextFunction) {
  const state = await rpc<CredentialState>(req.auth!.db, 'get_login_state');
  if (state.mustChangePassword) throw new AppError('forbidden', 'Cambia tu contraseña temporal para continuar', { password: ['change_required'] });
  next();
}
