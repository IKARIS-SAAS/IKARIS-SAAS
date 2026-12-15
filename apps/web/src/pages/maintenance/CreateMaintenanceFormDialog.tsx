import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import type { DepartmentRow } from '@ikaris/shared';
import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Input, Select } from '../../components/ui/Field.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';

const schema = z.object({
  departmentId: z.uuid({ message: 'Selecciona el departamento de Taller o Mantenimiento' }),
  name: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(120),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/, 'De 2 a 20 letras mayúsculas, números o guion bajo'),
});
type Input = z.infer<typeof schema>;

/**
 * Crea el formulario de reporte de fallas desde la plantilla de taller.
 * Queda en borrador: se revisa en el constructor (accesos y aprobación) y se publica.
 * El departamento es obligatorio porque define icono, color y a quién pertenece.
 */
export function CreateMaintenanceFormDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const formsKey = useCompanyKey('forms');
  const departments = useQuery({ queryKey: useCompanyKey('form-theme-departments'), queryFn: () => api<DepartmentRow[]>('/forms/theme/departments'), enabled: open });
  const { register, handleSubmit, formState, setError, reset } = useForm<Input>({
    resolver: zodResolver(schema),
    defaultValues: { name: 'Reporte de fallas, mantenimiento y reparaciones', code: 'TALLER', departmentId: '' as unknown as string },
  });
  const create = useMutation({
    mutationFn: (v: Input) => api<{ id: string }>('/maintenance/forms', { method: 'POST', body: v }),
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: formsKey });
      toast.success('Formulario de taller creado. Revisa accesos y aprobación antes de publicarlo.');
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
      title="Reporte de taller desde plantilla"
      description="Incluye unidad, tipo de reporte, seguimiento, gastos, accidente y conformidad. Las fallas y trabajos se registran como intervenciones del expediente."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="create-taller-form" loading={create.isPending}>Crear y revisar</Button>
        </>
      }
    >
      <form id="create-taller-form" className="space-y-4" onSubmit={handleSubmit((v) => create.mutate(v))} noValidate>
        <Field label="Departamento principal" required hint="Define el icono y color del formulario." error={formState.errors.departmentId?.message}>
          {({ id, describedBy }) => (
            <Select id={id} aria-describedby={describedBy} disabled={departments.isLoading || Boolean(departments.error)} {...register('departmentId')}>
              <option value="">Selecciona…</option>
              {departments.data?.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          )}
        </Field>
        {departments.error && <p role="alert" className="text-sm text-danger-700">{errorMessage(departments.error)} <button type="button" className="underline" onClick={() => void departments.refetch()}>Reintentar</button></p>}
        <Field label="Nombre" required error={formState.errors.name?.message}>
          {(p) => <Input {...p} {...register('name')} />}
        </Field>
        <Field label="Clave" required hint="Identificador corto. Se usa en exportaciones." error={formState.errors.code?.message}>
          {(p) => <Input {...p} {...register('code')} className="uppercase" />}
        </Field>
      </form>
    </Dialog>
  );
}
