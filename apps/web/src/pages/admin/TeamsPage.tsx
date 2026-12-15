import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, UsersRound } from 'lucide-react';
import type { DepartmentRow, SaveTeamInput, TeamRow } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Badge, StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, errorMessage } from '../../lib/api.ts';

type Option = { id: string; label: string };

/**
 * Equipos: grupos de personas con un líder. Son la base del alcance
 * "Equipo" en los permisos (por ejemplo, ver respuestas de mi equipo).
 */
export function TeamsPage() {
  const canOrg = usePermission('org.view');
  const canUsers = usePermission('users.view');
  const canView = canOrg || canUsers;
  const canManage = usePermission('org.manage', 'company');
  const [editing, setEditing] = useState<TeamRow | 'new' | null>(null);
  const teams = useQuery({ queryKey: useCompanyKey('teams'), queryFn: () => api<TeamRow[]>('/org/teams'), enabled: canView });

  if (!canView) return <ForbiddenState />;

  return (
    <>
      <PageHeader
        eyebrow="Organización"
        title="Equipos"
        description="Agrupa a las personas con un líder. Se usa para el alcance «Equipo» de los permisos."
        actions={canManage && <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setEditing('new')}>Nuevo equipo</Button>}
      />
      <Card>
        {teams.isLoading ? <LoadingState label="Cargando equipos…" /> : teams.error ? <ErrorState error={teams.error} onRetry={() => teams.refetch()} /> : !teams.data?.length ? (
          <EmptyState icon={<UsersRound aria-hidden className="size-6" />} title="Aún no hay equipos" description="Crea equipos para dar permisos con alcance de equipo."
            action={canManage && <Button onClick={() => setEditing('new')}>Crear el primero</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {teams.data.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                    {t.name} {t.departmentName && <Badge>{t.departmentName}</Badge>}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {t.members.length} {t.members.length === 1 ? 'integrante' : 'integrantes'}
                    {t.leadName ? ` · Líder: ${t.leadName}` : ' · Sin líder'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={t.isActive ? 'active' : 'inactive'} />
                  {canManage && (
                    <Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={() => setEditing(t)}>
                      Editar<span className="sr-only"> {t.name}</span>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <TeamDialog team={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TeamDialog({ team, onClose }: { team: TeamRow | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = useCompanyKey('teams');
  const [name, setName] = useState(team?.name ?? '');
  const [departmentId, setDepartmentId] = useState(team?.departmentId ?? '');
  const [leadMemberId, setLeadMemberId] = useState(team?.leadMemberId ?? '');
  const [memberIds, setMemberIds] = useState<Set<string>>(() => new Set(team?.members.map((m) => m.id)));
  const [isActive, setIsActive] = useState(team?.isActive ?? true);
  const [search, setSearch] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  const members = useQuery({ queryKey: useCompanyKey('relations', 'member'), queryFn: () => api<Option[]>('/relations', { query: { target: 'member' } }) });
  const departments = useQuery({ queryKey: useCompanyKey('departments'), queryFn: () => api<DepartmentRow[]>('/org/departments') });
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (members.data ?? []).filter((m) => !q || m.label.toLowerCase().includes(q));
  }, [members.data, search]);

  const mutation = useMutation({
    mutationFn: (body: SaveTeamInput) => (team ? api(`/org/teams/${team.id}`, { method: 'PUT', body }) : api('/org/teams', { method: 'POST', body })),
    onSuccess: () => {
      toast.success('Equipo guardado');
      void queryClient.invalidateQueries({ queryKey: key });
      onClose();
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setNameError('Escribe al menos 2 caracteres');
      return;
    }
    setNameError(null);
    const ids = new Set(memberIds);
    if (leadMemberId) ids.add(leadMemberId); // el líder también es integrante
    mutation.mutate({ name: name.trim(), departmentId: departmentId || null, leadMemberId: leadMemberId || null, memberIds: [...ids], isActive });
  }

  const toggle = (id: string) =>
    setMemberIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Dialog open onClose={onClose} size="lg" title={team ? 'Editar equipo' : 'Nuevo equipo'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="team-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="team-form" noValidate className="flex flex-col gap-5" onSubmit={submit}>
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Nombre del equipo" error={nameError ?? undefined} required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Departamento" hint="Opcional.">
            {({ id }) => (
              <Select id={id} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">Sin departamento</option>
                {(departments.data ?? []).filter((d) => d.isActive || d.id === team?.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Líder" hint="Opcional. Se agrega como integrante.">
            {({ id }) => (
              <Select id={id} value={leadMemberId} onChange={(e) => setLeadMemberId(e.target.value)}>
                <option value="">Sin líder</option>
                {(members.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium text-ink">Integrantes ({memberIds.size})</legend>
          <div className="relative mb-2">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
            <Input aria-label="Buscar persona" placeholder="Buscar persona…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="max-h-64 overflow-y-auto rounded-xl border border-line">
            {members.isLoading ? (
              <p className="px-4 py-3 text-sm text-ink-muted">Cargando personas…</p>
            ) : !filtered.length ? (
              <p className="px-4 py-3 text-sm text-ink-muted">Sin coincidencias.</p>
            ) : (
              <ul className="divide-y divide-line">
                {filtered.map((m) => (
                  <li key={m.id} className="px-4 py-2">
                    <Checkbox label={m.label} checked={memberIds.has(m.id)} onChange={() => toggle(m.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </fieldset>
        <Checkbox label="Equipo activo" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
      </form>
    </Dialog>
  );
}
