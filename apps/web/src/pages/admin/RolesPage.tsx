import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Pencil, Plus, ShieldAlert, Users } from 'lucide-react';
import type { PermissionRow, PermissionScope, RoleRow, SaveRoleInput } from '@ikaris/shared';
import { MODULE_LABELS, PERMISSION_SCOPES, SCOPE_LABELS, saveRoleSchema } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, errorMessage } from '../../lib/api.ts';

export function RolesPage() {
  const canManage = usePermission('roles.manage', 'company');
  const canView = usePermission('users.view', 'company') || canManage;
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null);
  const roles = useQuery({ queryKey: useCompanyKey('roles'), queryFn: () => api<RoleRow[]>('/admin/roles'), enabled: canView });

  if (!canView) return <ForbiddenState />;

  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Roles y permisos"
        description="Define qué puede hacer cada rol y con qué alcance: propio, equipo, departamento o empresa."
        actions={canManage && <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setEditing('new')}>Nuevo rol</Button>}
      />
      {roles.isLoading ? <LoadingState label="Cargando roles…" /> : roles.error ? <ErrorState error={roles.error} onRetry={() => roles.refetch()} /> : !roles.data?.length ? (
        <Card><EmptyState title="Sin roles" description="Esta empresa aún no tiene roles configurados." /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {roles.data.map((role) => {
            const locked = role.key === 'company_admin';
            return (
              <Card key={role.id} className="flex flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-semibold text-ink">{role.name}</h2>
                    <p className="mt-0.5 text-sm text-ink-muted">{role.description ?? 'Sin descripción'}</p>
                  </div>
                  {locked ? <Badge tone="warning" icon={<Lock aria-hidden className="size-3" />}>Protegido</Badge> : role.isSystem ? <Badge>Inicial</Badge> : <Badge tone="brand">Personalizado</Badge>}
                </div>
                <div className="flex items-center gap-4 text-sm text-ink-soft">
                  <span className="inline-flex items-center gap-1.5"><Users aria-hidden className="size-4" /> {role.memberCount} {role.memberCount === 1 ? 'usuario' : 'usuarios'}</span>
                  <span>{role.permissions.length} permisos</span>
                </div>
                <div className="mt-auto">
                  <Button variant="secondary" size="sm" className="w-full" icon={locked || !canManage ? undefined : <Pencil aria-hidden className="size-4" />} onClick={() => setEditing(role)}>
                    {locked || !canManage ? 'Ver permisos' : 'Editar permisos'}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <RoleEditor role={editing === 'new' ? null : editing} readOnly={!canManage || (editing !== 'new' && editing.key === 'company_admin')} onClose={() => setEditing(null)} />}
    </>
  );
}

function RoleEditor({ role, readOnly, onClose }: { role: RoleRow | null; readOnly: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const rolesKey = useCompanyKey('roles');
  const catalog = useQuery({ queryKey: ['permissions-catalog'], queryFn: () => api<PermissionRow[]>('/admin/roles/permissions'), staleTime: Infinity });

  const [name, setName] = useState(role?.name ?? '');
  const [key, setKey] = useState(role?.key ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [scopes, setScopes] = useState<Record<string, PermissionScope | ''>>(
    () => Object.fromEntries((role?.permissions ?? []).map((p) => [p.key, p.scope])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const grouped = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    for (const p of catalog.data ?? []) map.set(p.module, [...(map.get(p.module) ?? []), p]);
    return [...map.entries()];
  }, [catalog.data]);

  const mutation = useMutation({
    mutationFn: (body: SaveRoleInput) => (role ? api(`/admin/roles/${role.id}`, { method: 'PUT', body }) : api('/admin/roles', { method: 'POST', body })),
    onSuccess: () => {
      toast.success('Rol guardado');
      void queryClient.invalidateQueries({ queryKey: rolesKey });
      onClose();
    },
  });

  const save = () => {
    const body = {
      key,
      name,
      description: description || null,
      permissions: Object.entries(scopes).filter(([, s]) => s).map(([k, s]) => ({ key: k, scope: s })),
    };
    const parsed = saveRoleSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    mutation.mutate(parsed.data);
  };

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={role ? (readOnly ? role.name : `Editar ${role.name}`) : 'Nuevo rol'}
      description={readOnly ? 'Permisos de este rol (solo lectura).' : 'Elige el alcance de cada permiso. “Sin acceso” lo retira.'}
      footer={readOnly ? <Button variant="secondary" onClick={onClose}>Cerrar</Button> : (
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={save} loading={mutation.isPending}>Guardar rol</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-6">
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        {!readOnly && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre" error={errors.name} required>
              {({ id, describedBy, invalid }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} aria-describedby={describedBy} invalid={invalid} />}
            </Field>
            <Field label="Clave interna" error={errors.key} hint="Minúsculas y guion bajo. No se puede cambiar después." required>
              {({ id, describedBy, invalid }) => <Input id={id} value={key} disabled={Boolean(role)} onChange={(e) => setKey(e.target.value)} aria-describedby={describedBy} invalid={invalid} />}
            </Field>
            <Field label="Descripción" className="sm:col-span-2">
              {({ id }) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} />}
            </Field>
          </div>
        )}
        {catalog.isLoading ? <LoadingState label="Cargando permisos…" /> : catalog.error ? <ErrorState error={catalog.error} /> : (
          <div className="flex flex-col gap-5">
            {grouped.map(([module, perms]) => (
              <fieldset key={module} className="rounded-xl border border-line">
                <legend className="ml-3 px-1.5 text-sm font-semibold text-ink">{MODULE_LABELS[module] ?? module}</legend>
                <ul className="divide-y divide-line">
                  {perms.map((p) => (
                    <li key={p.key} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <label htmlFor={`perm-${p.key}`} className="flex items-center gap-2 text-sm text-ink">
                        {p.label}
                        {p.isSensitive && <Badge tone="warning" icon={<ShieldAlert aria-hidden className="size-3" />}>Sensible</Badge>}
                      </label>
                      <Select
                        id={`perm-${p.key}`}
                        className="sm:w-48"
                        disabled={readOnly}
                        value={scopes[p.key] ?? ''}
                        onChange={(e) => setScopes((prev) => ({ ...prev, [p.key]: e.target.value as PermissionScope | '' }))}
                      >
                        <option value="">Sin acceso</option>
                        {PERMISSION_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}
                      </Select>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
