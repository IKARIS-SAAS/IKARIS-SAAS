import { z } from 'zod';
export const usernameSchema = z.string().trim().toLowerCase().min(3, 'Usa al menos 3 caracteres').max(32, 'Máximo 32 caracteres').regex(/^[a-z0-9][a-z0-9._-]*$/, 'Usa letras sin acentos, números, punto, guion o guion bajo');
/** Contraseñas definidas por Dirección (regla: SaCa@4821) o editadas a mano. */
export const loginPasswordSchema = z.string().min(8, 'Usa al menos 8 caracteres').max(128, 'Máximo 128 caracteres').regex(/[a-zA-Z]/, 'Incluye alguna letra').regex(/[0-9]/, 'Incluye algún número');
const optionalId = z.union([z.uuid(), z.literal('')]).nullable().optional();
export const createLoginMemberSchema = z.object({
  username: usernameSchema, password: loginPasswordSchema,
  names: z.string().trim().min(2, 'Escribe el nombre').max(80),
  surnames: z.string().trim().min(2, 'Escribe los apellidos').max(80),
  roleKeys: z.array(z.string().regex(/^[a-z_]{2,40}$/)).min(1, 'Selecciona al menos un rol'),
  departmentId: optionalId, positionId: optionalId,
});
export type CreateLoginMemberInput = z.infer<typeof createLoginMemberSchema>;
export const resetLoginSchema = z.object({ username: usernameSchema, password: loginPasswordSchema });
export const suggestUsernameSchema = z.object({ names: z.string().trim().min(1).max(80), surnames: z.string().trim().min(1).max(80) });
export interface LoginAccount { username: string; mustChangePassword: boolean }
