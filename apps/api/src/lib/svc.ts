import type { Request } from 'express';
import { fromDbError } from './errors.ts';
import { adminClient } from './supabase.ts';

/**
 * Llama una función de escritura "svc_*" con la clave secreta, indicando el
 * usuario verificado (p_actor). La función adopta esa identidad y vuelve a
 * comprobar permisos en la base de datos.
 */
export async function svc<T>(req: Request, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient.rpc(fn, { p_actor: req.auth!.userId, ...args });
  if (error) throw fromDbError(error);
  return data as T;
}

/** Funciones de solo servidor que no actúan como usuario (lecturas internas). */
export async function svcRead<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient.rpc(fn, args);
  if (error) throw fromDbError(error);
  return data as T;
}
