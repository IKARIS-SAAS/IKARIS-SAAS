/** Identidad visual; no modifica permisos ni asignaciones. */
export const DEPARTMENT_ICONS = ['building', 'users', 'crown', 'wallet', 'calculator', 'shopping-cart', 'truck', 'package', 'wrench', 'monitor', 'megaphone', 'shield', 'briefcase', 'clipboard', 'heart', 'factory'] as const;
export type DepartmentIconKey = typeof DEPARTMENT_ICONS[number];
export interface DepartmentTheme { id: string; name: string; icon: DepartmentIconKey; color: string }
