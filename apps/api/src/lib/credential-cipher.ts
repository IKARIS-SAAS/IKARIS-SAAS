import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.ts';
import { logger } from './logger.ts';

/**
 * Copia cifrada de las contraseñas para que Dirección pueda consultarlas.
 * AES-256-GCM; la llave vive solo en la API (CREDENTIALS_KEY). La base guarda "v1:<base64(iv|tag|texto)>".
 * Si no se define CREDENTIALS_KEY se deriva de SUPABASE_SECRET_KEY: si esa clave cambia,
 * las contraseñas guardadas dejan de poder mostrarse (se pueden volver a asignar).
 */
const key = createHash('sha256').update(`ikaris-credentials:${env.CREDENTIALS_KEY ?? env.SUPABASE_SECRET_KEY}`).digest();
if (!env.CREDENTIALS_KEY && env.NODE_ENV === 'production') {
  logger.warn('CREDENTIALS_KEY no está definida; las contraseñas visibles usan una llave derivada de SUPABASE_SECRET_KEY');
}

export function encryptPassword(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

/** null si no hay copia o si no se puede descifrar (llave distinta o dato alterado). */
export function decryptPassword(stored: string | null | undefined): string | null {
  if (!stored?.startsWith('v1:')) return null;
  try {
    const raw = Buffer.from(stored.slice(3), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
