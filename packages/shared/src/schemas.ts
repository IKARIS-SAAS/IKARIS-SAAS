import { DEPARTMENT_ICONS } from './departments.ts';
import { z } from 'zod';
import { formSchemaSchema, workflowSchema } from './forms.ts';
import { PERMISSION_KEYS, PERMISSION_SCOPES } from './permissions.ts';

/** Esquemas de validación compartidos (frontend: UX; backend: validación real). */

export const uuidSchema = z.uuid({ message: 'Identificador no válido' });

export const inviteMemberSchema = z.object({
  email: z.email({ message: 'Escribe un correo válido' }).max(254).transform((v) => v.trim().toLowerCase()),
  fullName: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(160),
  roleKeys: z.array(z.string().regex(/^[a-z_]{2,40}$/)).min(1, 'Selecciona al menos un rol'),
  departmentId: uuidSchema.nullable().optional(),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const setMemberRolesSchema = z.object({
  roleKeys: z.array(z.string().regex(/^[a-z_]{2,40}$/)).min(1, 'Selecciona al menos un rol'),
});

export const setMemberStatusSchema = z.object({
  status: z.enum(['active', 'inactive']),
});

export const updateMemberOrgSchema = z.object({
  departmentId: uuidSchema.nullable(),
  positionId: uuidSchema.nullable(),
});

export const saveRoleSchema = z.object({
  key: z.string().regex(/^[a-z_]{2,40}$/, 'Usa minúsculas y guion bajo (ej. compras_lider)'),
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(80),
  description: z.string().trim().max(240).nullable().optional(),
  permissions: z.array(
    z.object({
      key: z.enum(PERMISSION_KEYS),
      scope: z.enum(PERMISSION_SCOPES),
    }),
  ),
});
export type SaveRoleInput = z.infer<typeof saveRoleSchema>;

export const saveDepartmentSchema = z.object({
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{0,16}$/, 'Solo letras, números, guion o guion bajo (máx. 16)')
    .optional()
    .default(''),
  parentId: z.union([uuidSchema, z.literal('')]).nullable().optional().transform((v) => v || null),
  isActive: z.boolean().optional().default(true),
  icon: z.enum(DEPARTMENT_ICONS).optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Usa un color hexadecimal, por ejemplo #6366F1').optional(),
});
export type SaveDepartmentInput = z.infer<typeof saveDepartmentSchema>;

export const savePositionSchema = z.object({
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  departmentId: uuidSchema.nullable().optional(),
  isActive: z.boolean().optional().default(true),
});
export type SavePositionInput = z.infer<typeof savePositionSchema>;

export const saveTeamSchema = z.object({
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  departmentId: uuidSchema.nullable().optional(),
  leadMemberId: uuidSchema.nullable().optional(),
  memberIds: z.array(uuidSchema).max(500).default([]),
  isActive: z.boolean().optional().default(true),
});
export type SaveTeamInput = z.infer<typeof saveTeamSchema>;

/** Suscripción Web Push enviada por el navegador (PushSubscription.toJSON()). */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

export const notificationPreferencesSchema = z.object({
  pushEnabled: z.boolean(),
  mutedTypes: z.array(z.string().regex(/^[a-z_]{2,40}$/)).max(40).default([]),
});

export const createCompanySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones'),
  folioPrefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/, 'De 2 a 6 letras mayúsculas'),
  legalName: z.string().trim().max(200).nullable().optional(),
});

export const inviteSuperAdminSchema = z.object({
  email: z.email({ message: 'Escribe un correo válido' }).max(254).transform((v) => v.trim().toLowerCase()),
  fullName: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(160),
});
export type InviteSuperAdminInput = z.infer<typeof inviteSuperAdminSchema>;

// ------------------------- Bloque 2 -------------------------

export const saveFormSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/, 'De 2 a 20 letras mayúsculas, números o guion bajo'),
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  description: z.string().trim().max(500).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  schema: formSchemaSchema,
  workflow: workflowSchema,
  departmentId: uuidSchema.nullable().optional(),
});
export type SaveFormInput = z.infer<typeof saveFormSchema>;

/** Borrador del formulario: estructura válida pero se permite guardar incompleto. */
export const saveFormDraftSchema = saveFormSchema.extend({
  schema: z.object({ sections: z.array(z.any()).max(20) }),
  workflow: z.object({ steps: z.array(z.any()).max(10) }),
});

export const formAccessRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        principalType: z.enum(['role', 'department', 'member']),
        principalId: z.uuid(),
        canRespond: z.boolean(),
        viewScope: z.enum(['none', 'own', 'department', 'company']),
        canEdit: z.boolean(),
        canExport: z.boolean(),
        canViewSensitive: z.boolean(),
      }),
    )
    .max(200),
});

export const saveRecordSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  submit: z.boolean().default(false),
  version: z.number().int().positive().optional(),
});

export const transitionSchema = z.object({
  action: z.enum(['approve', 'reject', 'return', 'cancel', 'delete', 'restore']),
  version: z.number().int().positive(),
  comment: z.string().trim().max(1000).nullable().optional(),
});

export const commentSchema = z.object({ body: z.string().trim().min(1, 'Escribe un comentario').max(2000) });

export const ALLOWED_MIME_TYPES = [
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
  'text/plain', 'text/csv', 'application/zip', 'application/xml', 'text/xml',
] as const;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export const uploadRequestSchema = z.object({
  fieldKey: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(ALLOWED_MIME_TYPES, { message: 'Tipo de archivo no permitido' }),
  size: z.number().int().positive().max(MAX_FILE_BYTES, 'El archivo supera 25 MB'),
});

export const registerFileSchema = uploadRequestSchema.extend({ path: z.string().min(10).max(400) });

export const recordQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().max(100).optional(),
  status: z.enum(['draft', 'in_review', 'returned', 'approved', 'rejected', 'cancelled']).optional(),
  owner: z.uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  mine: z.coerce.boolean().optional(),
  deleted: z.coerce.boolean().optional(),
  sort: z.string().regex(/^(folio|created_at|submitted_at|updated_at|status|data\.[a-z][a-z0-9_]{0,39})$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  filters: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return [];
      try {
        const parsed = z
          .array(z.object({ field: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), op: z.enum(['eq', 'contains', 'gte', 'lte']), value: z.string().max(200) }))
          .max(10)
          .parse(JSON.parse(v));
        return parsed;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Filtros no válidos' });
        return z.NEVER;
      }
    }),
});
export type RecordQuery = z.infer<typeof recordQuerySchema>;

export const exportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  scope: z.enum(['all', 'filtered', 'selected']),
  query: recordQuerySchema.partial().optional(),
  ids: z.array(z.uuid()).max(1000).optional(),
});
