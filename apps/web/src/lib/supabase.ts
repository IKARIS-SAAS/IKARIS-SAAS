import { createClient } from '@supabase/supabase-js';
import { env } from './env.ts';

/**
 * Cliente de Supabase del navegador. Usa SOLO la clave publicable.
 * En esta versión se utiliza para: iniciar/cerrar sesión, recuperar
 * contraseña y mantener el token vigente. Los datos de negocio se piden
 * a la API de Node (y, aun si alguien llamara a Supabase directo,
 * RLS y la falta de permisos de escritura lo impiden).
 */
export const supabase = createClient(env.supabaseUrl, env.supabaseKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
