import { can, type PermissionKey, type PermissionScope } from '@ikaris/shared';
import { useCompany } from '../company/CompanyProvider.tsx';

/** Solo para mostrar/ocultar en la interfaz. La API y la BD validan de nuevo. */
export function usePermission(key: PermissionKey, minScope: PermissionScope = 'own'): boolean {
  const { context } = useCompany();
  return can(context?.permissions, key, minScope);
}
