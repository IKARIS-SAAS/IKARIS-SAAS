import { z } from 'zod';

/**
 * Variables de entorno validadas al arrancar. Si falta algo, el proceso
 * se detiene con un mensaje claro en lugar de fallar más tarde.
 */
/** Variable opcional: una cadena vacía (por ejemplo, en Render) cuenta como no definida. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  SUPABASE_SECRET_KEY: z.string().min(20),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  APP_URL: z.url().default('http://localhost:5173'),
  /** Web Push (opcional). Genera el par con: npx web-push generate-vapid-keys */
  VAPID_PUBLIC_KEY: optional(z.string().min(40)),
  VAPID_PRIVATE_KEY: optional(z.string().min(20)),
  VAPID_SUBJECT: optional(z.string().regex(/^(mailto:|https:\/\/)/, 'Debe iniciar con mailto: o https://')),
  /** Procesos en segundo plano (push, recordatorios, exportaciones). */
  WORKERS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Llave para cifrar la copia de contraseñas que ve Dirección. Genera una con: openssl rand -base64 32 */
  CREDENTIALS_KEY: optional(z.string().min(32, 'Usa al menos 32 caracteres (openssl rand -base64 32)')),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    console.error(`Configuración inválida. Revisa las variables de entorno:\n${issues}`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
