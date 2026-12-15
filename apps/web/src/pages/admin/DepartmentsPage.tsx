import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building, Pencil, Plus } from 'lucide-react';
import type { DepartmentRow } from '@ikaris/shared';
import { saveDepartmentSchema } from '@ikaris/shared';
import { z } from 'zod';
import { DepartmentAppearancePicker, DepartmentMark } from '../../components/ui/DepartmentIdentity.tsx';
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

type FormValues = z.input<typeof saveDepartmentSchema>;

export function DepartmentsPage() {
  const canView = usePermission('org.view');
  const canManage = usePermission('org.manage', 'company');
  const [editing, setEditing] = useState<DepartmentRow | 'new' | null>(null);
  const departments = useQuery({ queryKey: useCompanyKey('departments'), queryFn: () => api<DepartmentRow[]>('/org/departments'), enabled: canView });

  if (!canView) return <ForbiddenState />;
  const byId = new Map(departments.data?.map((d) => [d.id, d]));

  return (
    <>
      <PageHeader
        eyebrow="Organización"
        title="Departamentos"
        description="Estructura de la empresa. Se usa para el alcance de permisos y para dirigir aprobaciones."
        actions={canManage && <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setEditing('new')}>Nuevo departamento</Button>}
      />
      <Card>
        {departments.isLoading ? <LoadingState label="Cargando departamentos…" /> : departments.error ? <ErrorState error={departments.error} onRetry={() => departments.refetch()} /> : !departments.data?.length ? (
          <EmptyState icon={<Building aria-hidden className="size-6" />} title="Aún no hay departamentos" description="Crea los departamentos para organizar a los usuarios y sus permisos."
            action={canManage && <Button onClick={() => setEditing('new')}>Crear el primero</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {departments.data.map((d) => (
              <li key={d.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <DepartmentMark icon={d.icon} color={d.color} />
                  <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                    {d.name} {d.code && <Badge>{d.code}</Badge>}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {d.memberCount} {d.memberCount === 1 ? 'persona' : 'personas'}
                    {d.parentId && byId.get(d.parentId) ? ` · Depende de ${byId.get(d.parentId)?.name}` : ''}
                  </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={d.isActive ? 'active' : 'inactive'} />
                  {canManage && (
                    <Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={() => setEditing(d)}>
                      Editar<span className="sr-only"> {d.name}</span>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <DepartmentDialog department={editing === 'new' ? null : editing} all={departments.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function DepartmentDialog({ department, all, onClose }: { department: DepartmentRow | null; all: DepartmentRow[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = useCompanyKey('departments');
  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(saveDepartmentSchema),
    defaultValues: { name: department?.name ?? '', code: department?.code ?? '', parentId: department?.parentId ?? null, isActive: department?.isActive ?? true, icon: department?.icon ?? 'building', color: department?.color ?? '#6366F1' },
  });
  const mutation = useMutation({
    mutationFn: (body: FormValues) =>
      department ? api(`/org/departments/${department.id}`, { method: 'PUT', body }) : api('/org/departments', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Departamento guardado');
      void queryClient.invalidateQueries({ queryKey: key.slice(0, 2) });
      onClose();
    },
  });

  return (
    <Dialog open onClose={onClose} title={department ? 'Editar departamento' : 'Nuevo departamento'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="dept-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="dept-form" noValidate className="flex flex-col gap-5" onSubmit={handleSubmit((v) => mutation.mutate({ ...v, parentId: v.parentId || null }), () => toast.error('Revisa los campos indicados antes de guardar.'))}>
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Nombre" error={errors.name?.message} required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('name')} />}
        </Field>
        <Field label="Código" error={errors.code?.message} hint="Opcional. Ej. COMPRAS, RH, FIN.">
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('code')} />}
        </Field>
        <Field label="Depende de" error={errors.parentId?.message}>
          {({ id }) => (
            <Select id={id} {...register('parentId')}>
              <option value="">Ninguno (nivel principal)</option>
              {all.filter((d) => d.id !== department?.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          )}
        </Field>
        <DepartmentAppearancePicker icon={watch('icon') ?? 'building'} color={watch('color') ?? '#6366F1'} onIcon={(icon) => setValue('icon', icon, { shouldDirty: true, shouldValidate: true })} onColor={(color) => setValue('color', color, { shouldDirty: true, shouldValidate: true })} />
        {errors.color && <Alert tone="danger">{errors.color.message}</Alert>}
        {errors.icon && <Alert tone="danger">{errors.icon.message}</Alert>}
        <Checkbox label="Departamento activo" description="Los inactivos no aparecen para nuevas asignaciones." {...register('isActive')} />
      </form>
    </Dialog>
  );
}
