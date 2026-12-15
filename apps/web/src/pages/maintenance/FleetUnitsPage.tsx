import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ArrowLeft, Pencil, Plus, Truck } from 'lucide-react';
import { saveFleetUnitSchema, type FleetUnit } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { usePermission } from '../../hooks/usePermission.ts';
import { api, ApiError, errorMessage } from '../../lib/api.ts';

/** Catálogo de unidades de la empresa activa (permiso fleet.manage). */
export function FleetUnitsPage() {
  const canManage = usePermission('fleet.manage', 'company');
  const units = useQuery({ queryKey: useCompanyKey('fleet-units', 'all'), queryFn: () => api<FleetUnit[]>('/maintenance/units', { query: { includeInactive: 'true' } }), enabled: canManage });
  const [editing, setEditing] = useState<FleetUnit | 'new' | null>(null);
  if (!canManage) return <ForbiddenState message="Necesitas el permiso «Administrar catálogo de unidades» para ver el catálogo." />;

  return (
    <>
      <Link to="/taller" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft aria-hidden className="size-4" />Taller</Link>
      <PageHeader eyebrow="Taller" title="Unidades" description="Número económico, placas y descripción. Al elegir la unidad en un reporte se completan las placas." actions={<Button onClick={() => setEditing('new')} icon={<Plus aria-hidden className="size-4" />}>Nueva unidad</Button>} />
      {units.isLoading ? (
        <LoadingState label="Cargando unidades…" />
      ) : units.error ? (
        <ErrorState error={units.error} onRetry={() => units.refetch()} />
      ) : !units.data?.length ? (
        <Card><EmptyState icon={<Truck aria-hidden className="size-6" />} title="Aún no hay unidades" description="Da de alta las unidades para poder elegirlas en los reportes de taller." action={<Button onClick={() => setEditing('new')} icon={<Plus aria-hidden className="size-4" />}>Agregar unidad</Button>} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {units.data.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Truck className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">Unidad {u.unitNumber}</p>
                  <p className="text-sm text-ink-muted">{u.plates ?? 'Sin placas'}{u.description ? ` · ${u.description}` : ''}</p>
                </div>
                <StatusBadge status={u.isActive ? 'active' : 'inactive'} />
                <Button variant="ghost" size="sm" onClick={() => setEditing(u)} icon={<Pencil aria-hidden className="size-4" />} aria-label={`Editar unidad ${u.unitNumber}`}>Editar</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editing && <UnitDialog unit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function UnitDialog({ unit, onClose }: { unit: FleetUnit | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({ unitNumber: unit?.unitNumber ?? '', plates: unit?.plates ?? '', description: unit?.description ?? '', isActive: unit?.isActive ?? true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: unknown) => (unit ? api(`/maintenance/units/${unit.id}`, { method: 'PUT', body }) : api('/maintenance/units', { method: 'POST', body })),
    onSuccess: () => {
      toast.success(unit ? 'Unidad actualizada' : 'Unidad agregada');
      void qc.invalidateQueries({ queryKey: ['company'] });
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'conflict') setErrors({ unitNumber: 'Ya existe una unidad con ese número' });
      else toast.error(errorMessage(err));
    },
  });
  const submit = () => {
    const parsed = saveFleetUnitSchema.safeParse(v);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };
  return (
    <Dialog open onClose={onClose} title={unit ? `Editar unidad ${unit.unitNumber}` : 'Nueva unidad'} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending}>Guardar</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <Field label="Número de unidad" required error={errors.unitNumber}>{(p) => <Input {...p} maxLength={20} value={v.unitNumber} onChange={(e) => setV({ ...v, unitNumber: e.target.value })} />}</Field>
        <Field label="Placas" error={errors.plates}>{(p) => <Input {...p} maxLength={20} className="uppercase" value={v.plates} onChange={(e) => setV({ ...v, plates: e.target.value })} />}</Field>
        <Field label="Descripción" hint="Marca, modelo o uso." error={errors.description}>{(p) => <Input {...p} maxLength={160} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}</Field>
        <Checkbox label="Activa" description="Las unidades inactivas no aparecen al capturar reportes nuevos." checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
      </form>
    </Dialog>
  );
}
