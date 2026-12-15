/**
 * Catálogo de permisos compartido entre frontend y backend.
 * Debe coincidir con la tabla public.permissions (migración 0003).
 * El frontend lo usa SOLO para mostrar u ocultar elementos; la autorización
 * real ocurre en el backend y en la base de datos.
 */
export const PERMISSION_SCOPES = ['own', 'team', 'department', 'company'] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

export const SCOPE_LABELS: Record<PermissionScope, string> = {
  own: 'Propio',
  team: 'Equipo',
  department: 'Departamento',
  company: 'Empresa',
};

const SCOPE_RANK: Record<PermissionScope, number> = { own: 1, team: 2, department: 3, company: 4 };

export const PERMISSION_KEYS = [
  'dashboard.view',
  'forms.view',
  'forms.create',
  'forms.edit',
  'forms.delete',
  'responses.view',
  'responses.create',
  'responses.edit',
  'responses.submit',
  'responses.approve',
  'responses.reject',
  'responses.delete',
  'responses.restore',
  'responses.export',
  'responses.change_status',
  'org.view',
  'org.manage',
  'users.view',
  'users.manage',
  'roles.manage',
  'audit.view',
  'settings.manage',
  'hr.view',
  'hr.manage',
  'hr.sensitive.view',
  'payroll.view',
  'payroll.manage',
  'payroll.approve',
  'budgets.view',
  'budgets.manage',
  'budgets.approve',
  'maintenance.view',
  'maintenance.work',
  'fleet.manage',
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export type PermissionMap = Partial<Record<PermissionKey, PermissionScope>>;

export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Tablero',
  forms: 'Formularios',
  responses: 'Respuestas',
  org: 'Organización',
  users: 'Usuarios',
  roles: 'Roles',
  audit: 'Auditoría',
  settings: 'Configuración',
  hr: 'Recursos Humanos',
  payroll: 'Nómina',
  budgets: 'Presupuestos',
  maintenance: 'Taller',
  fleet: 'Unidades',
};

export function scopeAtLeast(actual: PermissionScope | undefined, required: PermissionScope = 'own'): boolean {
  if (!actual) return false;
  return SCOPE_RANK[actual] >= SCOPE_RANK[required];
}

export function can(permissions: PermissionMap | undefined, key: PermissionKey, minScope: PermissionScope = 'own'): boolean {
  return scopeAtLeast(permissions?.[key], minScope);
}
