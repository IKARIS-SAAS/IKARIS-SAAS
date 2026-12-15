import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.ts';
import { authVerifier, createUserClient } from '../lib/supabase.ts';

/**
 * Verifica el JWT de Supabase en cada solicitud.
 * getClaims() valida la firma localmente con las llaves asimétricas del
 * proyecto (JWKS). Si el proyecto aún usa secreto compartido, consulta a
 * Supabase Auth. En ambos casos un token alterado o vencido se rechaza.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.get('authorization') ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    throw new AppError('unauthorized', 'Inicia sesión para continuar');
  }

  const { data, error } = await authVerifier.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims?.sub || claims.role !== 'authenticated') {
    throw new AppError('unauthorized', 'Tu sesión expiró. Vuelve a iniciar sesión');
  }

  req.auth = {
    userId: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    accessToken: token,
    db: createUserClient(token),
  };
  next();
}
