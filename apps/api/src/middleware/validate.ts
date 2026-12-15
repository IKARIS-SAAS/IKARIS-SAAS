import type { z } from 'zod';
import { AppError } from '../lib/errors.ts';

/** Valida y devuelve datos tipados; responde 422 con detalle por campo. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const details: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const field = issue.path.join('.') || '_';
      (details[field] ??= []).push(issue.message);
    }
    throw new AppError('invalid', 'Revisa los datos marcados', details);
  }
  return result.data;
}
