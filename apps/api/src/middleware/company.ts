import type { NextFunction, Request, Response } from 'express';
import type { CompanyContext, PermissionKey, PermissionScope } from '@ikaris/shared';
import { scopeAtLeast, uuidSchema } from '@ikaris/shared';
import { AppError, fromDbError } from '../lib/errors.ts';

/**
 * Resuelve la empresa activa. El navegador envía X-Company-Id, pero NO se
 * confía en él: la función get_my_context comprueba en la base de datos
 * que el usuario autenticado tenga membresía activa en esa empresa y
 * devuelve sus permisos efectivos.
 */
export async function requireCompany(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (!req.auth) throw new AppError('unauthorized', 'Inicia sesión para continuar');

  const parsed = uuidSchema.safeParse(req.get('x-company-id'));
  if (!parsed.success) {
    throw new AppError('invalid', 'Selecciona una empresa válida');
  }

  const { data, error } = await req.auth.db.rpc('get_my_context', { p_company_id: parsed.data });
  if (error) throw fromDbError(error);
  req.company = data as CompanyContext;
  next();
}

/** Exige un permiso en la empresa activa (la base de datos lo vuelve a comprobar). */
export function requirePermission(key: PermissionKey, minScope: PermissionScope = 'own') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.company) throw new AppError('forbidden', 'Selecciona una empresa');
    if (!scopeAtLeast(req.company.permissions[key], minScope)) {
      throw new AppError('forbidden', 'No tienes permiso para realizar esta acción');
    }
    next();
  };
}
