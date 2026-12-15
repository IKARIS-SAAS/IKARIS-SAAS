import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoginCredentialsDialog } from './LoginCredentialsDialog.tsx';
import { Building2, Copy, Eye, EyeOff, KeyRound, Pencil, Search, ShieldCheck, UserCheck, UserMinus, UserPlus } from 'lucide-react';
import { SCOPE_LABELS, type DepartmentRow, type MemberRow, type Paginated, type PositionRow, type RoleRow } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Avatar } from '../../components/ui/Avatar.tsx';
import { Badge, StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Pagination } from '../../components/ui/Pagination.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompany, useCompanyKey } from '../../company/CompanyProvider.tsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, errorMessage } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';

const PAGE_SIZE = 20;
type StatusFilter = 'all' | 'active' | 'inactive';
const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Inactivos' },
];

export function UsersPage() {
  const canView = usePermission('users.view');
  const canManage = usePermission('users.manage', 'company');
  const { me } = useCompany();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [credentials, setCredentials] = useState<MemberRow | null>(null);
  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [orgEditing, setOrgEditing] = useState<MemberRow | null>(null);
  const [toggling, setToggling] = useState<MemberRow | null>(null);
  const [showPasswords, setShowPasswords] = useState(false);
  const debounced = useDebouncedValue(search);
  const queryClient = useQueryClient();
  const toast = useToast();
  const membersKey = useCompanyKey('members');

  const query = useQuery({
    queryKey: [...membersKey, { search: debounced, status, page }],
    queryFn: () =>
      api<Paginated<MemberRow>>('/admin/members', {
        query: { search: debounced, status: status === 'all' ? undefined : status, page, pageSize: PAGE_SIZE },
      }),
    enabled: canView,
    placeholderData: (prev) => prev,
  });

  const toggleStatus = useMutation({
    mutationFn: (m: MemberRow) => api(`/admin/members/${m.id}/status`, { method: 'PATCH', body: { status: m.status === 'active' ? 'inactive' : 'active' } }),
    onSuccess: (_d, m) => {
      toast.success(m.status === 'active' ? `Se desactivó el acceso de ${m.fullName || m.email}` : `Se activó el acceso de ${m.fullName || m.email}`);
      void queryClient.invalidateQueries({ queryKey: membersKey });
      setToggling(null);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setToggling(null);
    },
  });

  if (!canView) return <ForbiddenState />;

  const isSelf = (m: MemberRow) => m.userId === me?.user.id;
  /** Superadministradores que no son miembros de esta empresa: sin acciones aquí. */
  const readOnly = (m: MemberRow) => isSelf(m) || (m.isPlatformAdmin === true && !m.canManageCredentials && m.id === m.userId);

  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Usuarios"
        description="Personas con acceso a esta empresa: usuario, contraseña, departamento, roles y permisos."
        actions={canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" aria-pressed={showPasswords} icon={showPasswords ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />} onClick={() => setShowPasswords((v) => !v)}>
              {showPasswords ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
            </Button>
            <Button icon={<UserPlus aria-hidden className="size-4" />} onClick={() => setInviteOpen(true)}>Crear usuario</Button>
          </div>
        )}
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div role="group" aria-label="Filtrar por estado" className="flex gap-1 rounded-xl bg-surface-muted p-1">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={status === f.value}
                onClick={() => { setStatus(f.value); setPage(1); }}
                className={cn('rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                  status === f.value ? 'bg-surface text-brand-700 shadow-sm' : 'text-ink-soft hover:text-ink')}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative sm:w-80">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
            <label htmlFor="buscar-usuarios" className="sr-only">Buscar por nombre, usuario o departamento</label>
            <Input id="buscar-usuarios" type="search" placeholder="Buscar por nombre, usuario o departamento" value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="pl-9" />
          </div>
        </div>

        {query.isLoading ? (
          <LoadingState label="Cargando usuarios…" />
        ) : query.error ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data || query.data.items.length === 0 ? (
          <EmptyState
            title={debounced || status !== 'all' ? 'Sin resultados' : 'Aún no hay usuarios'}
            description={debounced || status !== 'all' ? 'Prueba con otra búsqueda o cambia el filtro.' : 'Crea las cuentas de las personas que trabajarán en esta empresa.'}
          />
        ) : (
          <>
            {/* Tabla en escritorio */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Usuarios de la empresa</caption>
                <thead className="bg-surface-muted/70 text-ink-muted">
                  <tr>
                    <th scope="col" className="px-6 py-3 font-medium">Usuario</th>
                    <th scope="col" className="px-4 py-3 font-medium">Departamento</th>
                    {canManage && <th scope="col" className="px-4 py-3 font-medium">Contraseña</th>}
                    <th scope="col" className="px-4 py-3 font-medium">Roles y permisos</th>
                    <th scope="col" className="px-4 py-3 font-medium">Estado</th>
                    {canManage && <th scope="col" className="px-6 py-3 text-right font-medium">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {query.data.items.map((m) => (
                    <tr key={m.id} className="hover:bg-brand-50/40">
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <Avatar name={m.fullName || m.email} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">{m.fullName || 'Sin nombre'} {isSelf(m) && <span className="text-ink-muted">(tú)</span>}</p>
                            {m.isPlatformAdmin && <Badge tone="brand" className="mt-0.5">Superadministrador</Badge>}
                            <p className="truncate text-ink-muted">{m.username ?? 'Sin usuario asignado'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-ink-soft">
                        {m.departmentName ?? '—'}
                        {m.positionName && <span className="block text-xs text-ink-muted">{m.positionName}</span>}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3.5">
                          <PasswordCell member={m} self={isSelf(m)} visible={showPasswords} onEdit={m.canManageCredentials ? () => setCredentials(m) : undefined} />
                        </td>
                      )}
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1.5">{m.roles.map((r) => <Badge key={r.key} tone="brand">{r.name}</Badge>)}</div>
                        <PermissionsList member={m} />
                      </td>
                      <td className="px-4 py-3.5"><StatusBadge status={m.status} /></td>
                      {canManage && (
                        <td className="px-6 py-3.5">
                          {!readOnly(m) && (
                            <div className="flex flex-wrap justify-end gap-1">
                              {m.canManageCredentials && <Button variant="ghost" size="sm" onClick={() => setCredentials(m)} icon={<KeyRound aria-hidden className="size-4" />}>Contraseña<span className="sr-only"> de {m.fullName || m.username}</span></Button>}
                              <Button variant="ghost" size="sm" onClick={() => setEditing(m)} icon={<ShieldCheck aria-hidden className="size-4" />}>
                                Roles<span className="sr-only"> de {m.fullName || m.email}</span>
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setOrgEditing(m)} icon={<Building2 aria-hidden className="size-4" />}>
                                Puesto<span className="sr-only"> y departamento de {m.fullName || m.email}</span>
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setToggling(m)}
                                icon={m.status === 'active' ? <UserMinus aria-hidden className="size-4" /> : <UserCheck aria-hidden className="size-4" />}>
                                {m.status === 'active' ? 'Desactivar' : 'Activar'}<span className="sr-only"> a {m.fullName || m.email}</span>
                              </Button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Tarjetas en celular: mismas acciones */}
            <ul className="divide-y divide-line md:hidden">
              {query.data.items.map((m) => (
                <li key={m.id} className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    <Avatar name={m.fullName || m.email} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{m.fullName || 'Sin nombre'} {isSelf(m) && <span className="text-ink-muted">(tú)</span>}</p>
                      {m.isPlatformAdmin && <Badge tone="brand" className="mt-0.5">Superadministrador</Badge>}
                      <p className="truncate text-sm text-ink-muted">{m.username ?? 'Sin usuario asignado'}</p>
                    </div>
                    <StatusBadge status={m.status} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">{m.roles.map((r) => <Badge key={r.key} tone="brand">{r.name}</Badge>)}</div>
                  <PermissionsList member={m} />
                  {canManage && <PasswordCell member={m} self={isSelf(m)} visible={showPasswords} onEdit={m.canManageCredentials ? () => setCredentials(m) : undefined} />}
                  {m.departmentName && <p className="text-sm text-ink-soft">Departamento: {m.departmentName}</p>}
                  {m.positionName && <p className="text-sm text-ink-soft">Puesto: {m.positionName}</p>}
                  {canManage && !readOnly(m) && (
                    <div className="grid grid-cols-2 gap-2">
                      {m.canManageCredentials && <Button variant="secondary" size="sm" onClick={() => setCredentials(m)}>Contraseña</Button>}
                      <Button variant="secondary" size="sm" onClick={() => setEditing(m)}>Roles</Button>
                      <Button variant="secondary" size="sm" onClick={() => setOrgEditing(m)}>Puesto</Button>
                      <Button variant="secondary" size="sm" onClick={() => setToggling(m)}>{m.status === 'active' ? 'Desactivar' : 'Activar'}</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pagination page={page} pageSize={PAGE_SIZE} total={query.data.total} onChange={setPage} noun="usuarios" />
          </>
        )}
      </Card>

      {inviteOpen && <LoginCredentialsDialog onClose={() => setInviteOpen(false)} />}
      {credentials && <LoginCredentialsDialog member={credentials} onClose={() => setCredentials(null)} />}
      {editing && <RolesDialog member={editing} onClose={() => setEditing(null)} />}
      {orgEditing && <OrgDialog member={orgEditing} onClose={() => setOrgEditing(null)} />}
      <ConfirmDialog
        open={Boolean(toggling)}
        onClose={() => setToggling(null)}
        onConfirm={() => toggling && toggleStatus.mutate(toggling)}
        loading={toggleStatus.isPending}
        tone={toggling?.status === 'active' ? 'danger' : 'primary'}
        title={toggling?.status === 'active' ? '¿Desactivar acceso?' : '¿Activar acceso?'}
        description={
          toggling?.status === 'active'
            ? `${toggling.fullName || toggling.email} ya no podrá entrar a esta empresa. Su información y su historial se conservan, y puedes reactivarlo después.`
            : `${toggling?.fullName || toggling?.email} podrá volver a entrar a esta empresa con sus roles actuales.`
        }
        confirmLabel={toggling?.status === 'active' ? 'Desactivar' : 'Activar'}
      />
    </>
  );
}

/** Contraseña visible para Dirección, con mostrar/ocultar, copiar y editar. */
function PasswordCell({ member, visible, onEdit, self }: { member: MemberRow; visible: boolean; onEdit?: () => void; self?: boolean }) {
  const [own, setOwn] = useState<boolean | null>(null);
  const toast = useToast();
  const shown = own ?? visible;
  if (self) return <span className="text-xs text-ink-muted">Tu cuenta: cámbiala en «Mi contraseña» (llave arriba)</span>;
  if (!member.canManageCredentials) return <span className="text-xs text-ink-muted">{member.isPlatformAdmin ? 'Se administra en «Empresas y superadmins»' : 'Solo superadministrador'}</span>;
  if (!member.password) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-ink-muted">No registrada</span>
        {onEdit && <Button variant="ghost" size="sm" onClick={onEdit} icon={<Pencil aria-hidden className="size-4" />}>Asignar</Button>}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <code className="min-w-[6.5rem] rounded-lg bg-surface-muted px-2 py-1 font-mono text-sm text-ink">{shown ? member.password : '••••••••'}</code>
      <button type="button" className="rounded-lg p-1.5 text-ink-muted hover:text-ink" aria-label={shown ? `Ocultar contraseña de ${member.fullName || member.username}` : `Mostrar contraseña de ${member.fullName || member.username}`} onClick={() => setOwn(!shown)}>
        {shown ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
      </button>
      <button type="button" className="rounded-lg p-1.5 text-ink-muted hover:text-ink" aria-label={`Copiar usuario y contraseña de ${member.fullName || member.username}`} onClick={async () => {
        try { await navigator.clipboard.writeText(`Usuario: ${member.username}\nContraseña: ${member.password}`); toast.success('Credenciales copiadas'); }
        catch { toast.error('No se pudo copiar'); }
      }}>
        <Copy aria-hidden className="size-4" />
      </button>
      {onEdit && (
        <button type="button" className="rounded-lg p-1.5 text-ink-muted hover:text-brand-700" aria-label={`Editar contraseña de ${member.fullName || member.username}`} onClick={onEdit}>
          <Pencil aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Permisos efectivos (suma de sus roles) con su alcance. */
function PermissionsList({ member }: { member: MemberRow }) {
  const list = member.permissions ?? [];
  if (member.isPlatformAdmin) return <p className="mt-1 text-xs text-ink-muted">Todos los permisos en todas las empresas</p>;
  if (!list.length) return <p className="mt-1 text-xs text-ink-muted">Sin permisos</p>;
  return (
    <details className="mt-1.5 text-xs">
      <summary className="cursor-pointer text-brand-700 hover:underline">{list.length} {list.length === 1 ? 'permiso' : 'permisos'}</summary>
      <ul className="mt-1.5 space-y-0.5 text-ink-soft">
        {list.map((p) => <li key={p.key}>{p.label} <span className="text-ink-muted">· {SCOPE_LABELS[p.scope]}</span></li>)}
      </ul>
    </details>
  );
}

function useRolesAndDepartments() {
  const roles = useQuery({ queryKey: useCompanyKey('roles'), queryFn: () => api<RoleRow[]>('/admin/roles') });
  const departments = useQuery({ queryKey: useCompanyKey('departments'), queryFn: () => api<DepartmentRow[]>('/org/departments') });
  return { roles, departments };
}

function RolesDialog({ member, onClose }: { member: MemberRow; onClose: () => void }) {
  const { roles } = useRolesAndDepartments();
  const [selected, setSelected] = useState<string[]>(member.roles.map((r) => r.key));
  const queryClient = useQueryClient();
  const toast = useToast();
  const membersKey = useCompanyKey('members');

  const mutation = useMutation({
    mutationFn: () => api(`/admin/members/${member.id}/roles`, { method: 'PUT', body: { roleKeys: selected } }),
    onSuccess: () => {
      toast.success('Roles actualizados');
      void queryClient.invalidateQueries({ queryKey: membersKey });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Editar roles"
      description={member.fullName || member.email}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={selected.length === 0}>Guardar roles</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        {selected.length === 0 && <Alert tone="warning">Selecciona al menos un rol.</Alert>}
        {roles.isLoading ? <LoadingState /> : roles.error ? <ErrorState error={roles.error} /> : (
          <div className="grid gap-3 sm:grid-cols-2">
            {roles.data?.map((r) => (
              <Checkbox
                key={r.id}
                label={r.name}
                description={r.description ?? undefined}
                checked={selected.includes(r.key)}
                onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, r.key] : prev.filter((k) => k !== r.key)))}
              />
            ))}
          </div>
        )}
        <p className="text-xs text-ink-muted">Solo puedes otorgar o retirar roles cuyos permisos también tienes.</p>
      </div>
    </Dialog>
  );
}

/** Departamento y puesto de una persona (la BD rechaza valores de otra empresa). */
function OrgDialog({ member, onClose }: { member: MemberRow; onClose: () => void }) {
  const { departments } = useRolesAndDepartments();
  const positions = useQuery({ queryKey: useCompanyKey('positions'), queryFn: () => api<PositionRow[]>('/org/positions') });
  const [departmentId, setDepartmentId] = useState(member.departmentId ?? '');
  const [positionId, setPositionId] = useState(member.positionId ?? '');
  const queryClient = useQueryClient();
  const toast = useToast();
  const membersKey = useCompanyKey('members');
  const positionsKey = useCompanyKey('positions');

  const mutation = useMutation({
    mutationFn: () => api(`/admin/members/${member.id}/org`, { method: 'PATCH', body: { departmentId: departmentId || null, positionId: positionId || null } }),
    onSuccess: () => {
      toast.success('Departamento y puesto actualizados');
      void queryClient.invalidateQueries({ queryKey: membersKey });
      void queryClient.invalidateQueries({ queryKey: positionsKey });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Departamento y puesto"
      description={member.fullName || member.email}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>Guardar</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Departamento" hint="Define el alcance «Departamento» de sus permisos.">
          {({ id, describedBy }) => (
            <Select id={id} aria-describedby={describedBy} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} disabled={departments.isLoading}>
              <option value="">Sin departamento</option>
              {departments.data?.filter((d) => d.isActive || d.id === member.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Puesto" hint="Los puestos se administran en Organización › Puestos.">
          {({ id, describedBy }) => (
            <Select id={id} aria-describedby={describedBy} value={positionId} onChange={(e) => setPositionId(e.target.value)} disabled={positions.isLoading}>
              <option value="">Sin puesto</option>
              {positions.data?.filter((p) => p.isActive || p.id === member.positionId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
