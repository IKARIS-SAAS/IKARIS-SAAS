import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.ts';

const baseOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
} as const;

/**
 * Cliente "como el usuario": usa la clave publicable + el JWT del usuario.
 * Todas las consultas pasan por RLS. Es el cliente por defecto del backend.
 */
export function createUserClient(accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    ...baseOptions,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/**
 * Cliente con clave secreta: IGNORA RLS. Usar solo para:
 *  - la API de administración de Auth (invitar usuarios),
 *  - tareas de sistema (exportaciones, push) después de autorizar en el backend.
 * Nunca se expone al navegador.
 */
export const adminClient: SupabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, baseOptions);

/** Cliente sin sesión para verificar JWT (getClaims). */
export const authVerifier: SupabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, baseOptions);

/** Cliente aislado: autenticar nunca cambia la sesión del cliente de administración. */
export function createPasswordClient(): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, baseOptions);
}
