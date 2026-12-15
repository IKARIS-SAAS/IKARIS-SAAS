import type { SupabaseClient } from '@supabase/supabase-js';
import { fromDbError } from './errors.ts';

/** Llama una función RPC y registra el diagnóstico si falla. */
export async function rpc<T>(
  db: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await db.rpc(fn, args);

  if (error) {
    console.error('[Supabase RPC]', {
      function: fn,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });

    throw fromDbError(error);
  }

  return data as T;
}