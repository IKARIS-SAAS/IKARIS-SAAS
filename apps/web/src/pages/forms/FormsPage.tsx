import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { ClipboardList, FilePlus2, Plus, Search } from 'lucide-react';
import type { DepartmentRow, FormListItem } from '@ikaris/shared';
import { EmptyState, ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Input, Select } from '../../components/ui/Field.tsx';
import { FormCard } from './FormCard.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, ApiError, errorMessage } from '../../lib/api.ts';

const createSchema = z.object({
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/, 'De 2 a 20 letras mayúsculas, números o guion bajo'),
  category: z.string().trim().max(60).optional(),
  description: z.string().trim().max(500).optional(),
  departmentId: z.union([z.uuid(), z.literal('')]).optional(),
  template: z.enum(['blank', 'taller']),
}).refine((v) => v.template !== 'taller' || Boolean(v.departmentId), { path: ['departmentId'], message: 'El reporte de taller necesita su departamento (Taller o Mantenimiento)' });
type CreateInput = z.infer<typeof createSchema>;

export function FormsPage() {
  const canCreate = usePermission('forms.create');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const forms = useQuery({ queryKey: useCompanyKey('forms'), queryFn: () => api<FormListItem[]>('/forms') });

  const q = search.trim().toLowerCase();
  const list = (forms.data ?? []).filter((f) => !q || f.name.toLowerCase().includes(q) || f.code.toLowerCase().includes(q) || (f.category ?? '').toLowerCase().includes(q));

  return (
    <>
      <PageHeader
        eyebrow="Operación"
        title="Formularios"
        description="Captura solicitudes, consulta respuestas y configura quién puede aprobar."
        actions={canCreate && <Button onClick={() => setCreating(true)} icon={<Plus aria-hidden className="size-4" />}>Nuevo formulario</Button>}
      />
      <div className="relative mb-4 max-w-md">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
        <Input type="search" aria-label="Buscar formularios" placeholder="Buscar por nombre, clave o categoría" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {forms.isLoading ? (
        <LoadingState label="Cargando formularios…" />
      ) : forms.error ? (
        <ErrorState error={forms.error} onRetry={() => forms.refetch()} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardList aria-hidden className="size-6" />}
            title={q ? 'Sin coincidencias' : 'Aún no hay formularios'}
            description={q ? 'Prueba con otra búsqueda.' : canCreate ? 'Crea el primero: diseña los campos, define quién responde y quién aprueba, y publícalo.' : 'Cuando un administrador publique formularios para ti, aparecerán aquí.'}
            action={canCreate && !q ? <Button onClick={() => setCreating(true)} icon={<FilePlus2 aria-hidden className="size-4" />}>Crear formulario</Button> : undefined}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((f) => (
            <li key={f.id} className="min-w-0">
              <FormCard form={f} />
            </li>
          ))}
        </ul>
      )}
      <CreateFormDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CreateFormDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const formsKey = useCompanyKey('forms');
  const departments = useQuery({ queryKey: useCompanyKey('form-theme-departments'), queryFn: () => api<DepartmentRow[]>('/forms/theme/departments'), enabled: open });
  const { register, handleSubmit, formState, setError, reset, setValue, getValues, watch } = useForm<CreateInput>({ resolver: zodResolver(createSchema), defaultValues: { template: 'blank' } });
  const template = watch('template');
  const create = useMutation({
    mutationFn: (v: CreateInput) =>
      v.template === 'taller'
        // Mismo formulario de siempre, pero arranca con los campos del reporte de fallas.
        ? api<{ id: string }>('/maintenance/forms', { method: 'POST', body: { name: v.name, code: v.code, departmentId: v.departmentId, description: v.description || null } })
        : api<{ id: string }>('/forms', {
        method: 'POST',
        body: { ...v, departmentId: v.departmentId || null, category: v.category || null, description: v.description || null, schema: { sections: [{ id: 'sec_1', title: 'Datos generales', fields: [] }] }, workflow: { steps: [] } },
      }),
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: formsKey });
      toast.success('Formulario creado. Agrega sus campos.');
      reset();
      onClose();
      navigate(`/formularios/${id}/disenar`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'conflict') setError('code', { message: 'Ya existe un formulario con esa clave' });
      else toast.error(errorMessage(err));
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Nuevo formulario"
      description="Se crea como borrador. Nadie lo verá hasta que lo publiques."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="create-form" loading={create.isPending}>Crear y diseñar</Button>
        </>
      }
    >
      <form id="create-form" className="space-y-4" onSubmit={handleSubmit((v) => create.mutate(v))} noValidate>
        <Field label="Empezar con" hint="La plantilla de taller trae unidad, tipo de reporte, seguimiento, gastos, accidente y conformidad. Después lo ajustas en el diseñador como cualquier formulario.">
          {(p) => (
            <Select {...p} {...register('template')}>
              <option value="blank">Formulario en blanco</option>
              <option value="taller">Plantilla: Reporte de fallas, mantenimiento y reparaciones</option>
            </Select>
          )}
        </Field>
        <Field label="Nombre" required error={formState.errors.name?.message}>
          {(p) => (
            <Input
              {...p}
              {...register('name', {
                onBlur: () => {
                  if (!getValues('code')) {
                    const code = getValues('name').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20);
                    if (code.length >= 2) setValue('code', code);
                  }
                },
              })}
              placeholder="Solicitud de gastos"
            />
          )}
        </Field>
        <Field label="Clave" required hint="Identificador corto. Se usa en exportaciones." error={formState.errors.code?.message}>
          {(p) => <Input {...p} {...register('code')} placeholder="GASTOS" className="uppercase" />}
        </Field>
        <Field label="Departamento principal" required={template === 'taller'} hint="Define el icono y color del formulario. Los permisos se configuran en Accesos." error={formState.errors.departmentId?.message}>
          {({ id, describedBy }) => <Select id={id} aria-describedby={describedBy} disabled={departments.isLoading || Boolean(departments.error)} {...register('departmentId')}><option value="">Sin departamento</option>{departments.data?.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}
        </Field>
        {departments.error && <p role="alert" className="text-sm text-danger-700">{errorMessage(departments.error)} <button type="button" className="underline" onClick={() => void departments.refetch()}>Reintentar</button></p>}
        <Field label="Categoría" error={formState.errors.category?.message}>
          {(p) => <Input {...p} {...register('category')} placeholder="Finanzas" />}
        </Field>
        <Field label="Descripción" error={formState.errors.description?.message}>
          {(p) => <Textarea {...p} rows={3} {...register('description')} />}
        </Field>
      </form>
    </Dialog>
  );
}
