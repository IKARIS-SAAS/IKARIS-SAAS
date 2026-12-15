import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Briefcase, Pencil, Plus } from 'lucide-react';
import type { DepartmentRow, PositionRow } from '@ikaris/shared';
import { savePositionSchema } from '@ikaris/shared';
import { z } from 'zod';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input, Select } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, errorMessage } from '../../lib/api.ts';

type FormValues = z.input<typeof savePositionSchema>;

/** Catálogo de puestos (se asignan a cada persona desde Usuarios). */
export function PositionsPage() {
  const canOrg = usePermission('org.view');
  const canUsers = usePermission('users.view');
  const canView = canOrg || canUsers;
  const canManage = usePermission('org.manage', 'company');
  const [editing, setEditing] = useState<PositionRow | 'new' | null>(null);
  const positions = useQuery({ queryKey: useCompanyKey('positions'), queryFn: () => api<PositionRow[]>('/org/positions'), enabled: canView });
  const departments = useQuery({ queryKey: useCompanyKey('departments'), queryFn: () => api<DepartmentRow[]>('/org/departments'), enabled: canView });

  if (!canView) return <ForbiddenState />;

  return (
    <>
      <PageHeader
        eyebrow="Organización"
        title="Puestos"
        description="Catálogo de puestos de la empresa. Cada persona puede tener un puesto, que se asigna desde Usuarios."
        actions={canManage && <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setEditing('new')}>Nuevo puesto</Button>}
      />
      <Card>
        {positions.isLoading ? <LoadingState label="Cargando puestos…" /> : positions.error ? <ErrorState error={positions.error} onRetry={() => positions.refetch()} /> : !positions.data?.length ? (
          <EmptyState icon={<Briefcase aria-hidden className="size-6" />} title="Aún no hay puestos" description="Crea los puestos para asignarlos a las personas."
            action={canManage && <Button onClick={() => setEditing('new')}>Crear el primero</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {positions.data.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{p.name}</p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {p.memberCount} {p.memberCount === 1 ? 'persona' : 'personas'}
                    {p.departmentName ? ` · ${p.departmentName}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={p.isActive ? 'active' : 'inactive'} />
                  {canManage && (
                    <Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={() => setEditing(p)}>
                      Editar<span className="sr-only"> {p.name}</span>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <PositionDialog position={editing === 'new' ? null : editing} departments={departments.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function PositionDialog({ position, departments, onClose }: { position: PositionRow | null; departments: DepartmentRow[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = useCompanyKey('positions');
  const { register, handleSubmit, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(savePositionSchema),
    defaultValues: { name: position?.name ?? '', departmentId: position?.departmentId ?? null, isActive: position?.isActive ?? true },
  });
  const mutation = useMutation({
    mutationFn: (body: FormValues) => (position ? api(`/org/positions/${position.id}`, { method: 'PUT', body }) : api('/org/positions', { method: 'POST', body })),
    onSuccess: () => {
      toast.success('Puesto guardado');
      void queryClient.invalidateQueries({ queryKey: key });
      onClose();
    },
  });

  return (
    <Dialog open onClose={onClose} title={position ? 'Editar puesto' : 'Nuevo puesto'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="position-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="position-form" noValidate className="flex flex-col gap-5" onSubmit={handleSubmit((v) => mutation.mutate({ ...v, departmentId: v.departmentId || null }))}>
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Nombre del puesto" error={errors.name?.message} required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('name')} />}
        </Field>
        <Field label="Departamento" hint="Opcional.">
          {({ id }) => (
            <Select id={id} {...register('departmentId')}>
              <option value="">Sin departamento</option>
              {departments.filter((d) => d.isActive || d.id === position?.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          )}
        </Field>
        <Checkbox label="Puesto activo" description="Los inactivos no aparecen para nuevas asignaciones." {...register('isActive')} />
      </form>
    </Dialog>
  );
}
