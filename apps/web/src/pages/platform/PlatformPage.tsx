import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, Crown, Plus, UserPlus } from 'lucide-react';
import { z } from 'zod';
import type { AuditRow, InviteSuperAdminInput, Paginated, PlatformAdminRow, PlatformCompanyRow } from '@ikaris/shared';
import { createCompanySchema, inviteSuperAdminSchema } from '@ikaris/shared';
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Avatar } from '../../components/ui/Avatar.tsx';
import { Badge, StatusBadge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../components/ui/Card.tsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.tsx';
import { Field, Input } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { Pagination } from '../../components/ui/Pagination.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompany } from '../../company/CompanyProvider.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';

/** Panel del superadministrador: empresas, superadministradores y auditoría de plataforma. */
export function PlatformPage() {
  const { me } = useCompany();
  if (!me?.user.isPlatformAdmin) return <ForbiddenState message="Esta sección es exclusiva de los superadministradores." />;
  return (
    <>
      <PageHeader eyebrow="Plataforma" title="Administración de la plataforma" description="Empresas, superadministradores y actividad global." />
      <div className="grid gap-6 xl:grid-cols-2">
        <CompaniesCard />
        <AdminsCard />
      </div>
      <div className="mt-6"><PlatformAudit /></div>
    </>
  );
}

function CompaniesCard() {
  const [open, setOpen] = useState(false);
  const companies = useQuery({ queryKey: ['platform', 'companies'], queryFn: () => api<PlatformCompanyRow[]>('/platform/companies') });
  return (
    <Card>
      <CardHeader title="Empresas" description="Cada empresa tiene usuarios, datos y archivos aislados."
        actions={<Button size="sm" variant="secondary" icon={<Plus aria-hidden className="size-4" />} onClick={() => setOpen(true)}>Nueva empresa</Button>} />
      <div className="pt-3">
        {companies.isLoading ? <LoadingState /> : companies.error ? <ErrorState error={companies.error} onRetry={() => companies.refetch()} /> : !companies.data?.length ? (
          <EmptyState icon={<Building2 aria-hidden className="size-6" />} title="Sin empresas" />
        ) : (
          <ul className="divide-y divide-line">
            {companies.data.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="text-sm text-ink-muted">Folio {c.folio_prefix} · {c.memberCount} {c.memberCount === 1 ? 'usuario activo' : 'usuarios activos'}</p>
                </div>
                <StatusBadge status={c.status === 'active' ? 'active' : 'inactive'} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && <CompanyDialog onClose={() => setOpen(false)} />}
    </Card>
  );
}

type CompanyValues = z.input<typeof createCompanySchema>;

function CompanyDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, formState: { errors } } = useForm<CompanyValues>({ resolver: zodResolver(createCompanySchema) });
  const mutation = useMutation({
    mutationFn: (body: CompanyValues) => api('/platform/companies', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Empresa creada con sus roles iniciales');
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title="Nueva empresa" description="Se crearán automáticamente los roles iniciales."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="company-form" loading={mutation.isPending}>Crear empresa</Button></>}>
      <form id="company-form" noValidate className="flex flex-col gap-5" onSubmit={handleSubmit((v) => mutation.mutate(v))}>
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Nombre comercial" error={errors.name?.message} required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('name')} />}
        </Field>
        <Field label="Razón social" error={errors.legalName?.message}>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('legalName')} />}
        </Field>
        <Field label="Identificador" error={errors.slug?.message} hint="Minúsculas y guiones. Ej. empresa-norte" required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('slug')} />}
        </Field>
        <Field label="Prefijo de folio" error={errors.folioPrefix?.message} hint="De 2 a 6 letras. Ej. NORTE → NORTE-0001" required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('folioPrefix')} />}
        </Field>
      </form>
    </Dialog>
  );
}

function AdminsCard() {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [revoking, setRevoking] = useState<PlatformAdminRow | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const admins = useQuery({ queryKey: ['platform', 'admins'], queryFn: () => api<PlatformAdminRow[]>('/platform/admins') });
  const revoke = useMutation({
    mutationFn: (a: PlatformAdminRow) => api(`/platform/admins/${a.id}`, { method: 'DELETE' }),
    onSuccess: (_d, a) => {
      toast.success(`${a.fullName || a.email} ya no es superadministrador`);
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
      setRevoking(null);
    },
    onError: (err) => { toast.error(errorMessage(err)); setRevoking(null); },
  });

  return (
    <Card>
      <CardHeader title="Superadministradores" description="Ven y administran todas las empresas."
        actions={<Button size="sm" variant="secondary" icon={<UserPlus aria-hidden className="size-4" />} onClick={() => setInviteOpen(true)}>Agregar</Button>} />
      <div className="pt-3">
        {admins.isLoading ? <LoadingState /> : admins.error ? <ErrorState error={admins.error} onRetry={() => admins.refetch()} /> : (
          <ul className="divide-y divide-line">
            {admins.data?.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3.5 sm:px-6">
                <Avatar name={a.fullName || a.email} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{a.fullName || 'Sin nombre'} {a.isSelf && <span className="text-ink-muted">(tú)</span>}</p>
                  <p className="truncate text-sm text-ink-muted">{a.email}</p>
                </div>
                <Badge tone="brand" icon={<Crown aria-hidden className="size-3" />}>Superadmin</Badge>
                {!a.isSelf && (
                  <Button variant="ghost" size="sm" onClick={() => setRevoking(a)}>
                    Retirar<span className="sr-only"> a {a.fullName || a.email}</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {inviteOpen && <InviteAdminDialog onClose={() => setInviteOpen(false)} />}
      <ConfirmDialog
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate(revoking)}
        loading={revoke.isPending}
        tone="danger"
        title="¿Retirar superadministrador?"
        description={`${revoking?.fullName || revoking?.email} dejará de ver las empresas en las que no tenga una asignación propia. Su cuenta no se elimina.`}
        confirmLabel="Retirar"
      />
    </Card>
  );
}

function InviteAdminDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, setError, formState: { errors } } = useForm<InviteSuperAdminInput>({ resolver: zodResolver(inviteSuperAdminSchema) });
  const mutation = useMutation({
    mutationFn: (body: InviteSuperAdminInput) => api<{ invited: boolean }>('/platform/admins', { method: 'POST', body }),
    onSuccess: (res, v) => {
      toast.success(res.invited ? `Invitación enviada a ${v.email}` : `${v.email} ahora es superadministrador`);
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details) {
        for (const [f, m] of Object.entries(err.details)) setError(f as keyof InviteSuperAdminInput, { message: m[0] });
      }
    },
  });
  return (
    <Dialog open onClose={onClose} title="Agregar superadministrador"
      description="Tendrá acceso total a todas las empresas. Otórgalo solo a personas de máxima confianza."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="superadmin-form" loading={mutation.isPending}>Agregar</Button></>}>
      <form id="superadmin-form" noValidate className="flex flex-col gap-5" onSubmit={handleSubmit((v) => mutation.mutate(v))}>
        {mutation.error && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
        <Field label="Nombre completo" error={errors.fullName?.message} required>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} {...register('fullName')} />}
        </Field>
        <Field label="Correo electrónico" error={errors.email?.message} required>
          {({ id, describedBy, invalid }) => <Input id={id} type="email" aria-describedby={describedBy} invalid={invalid} {...register('email')} />}
        </Field>
      </form>
    </Dialog>
  );
}

function PlatformAudit() {
  const [page, setPage] = useState(1);
  const audit = useQuery({
    queryKey: ['platform', 'audit', page],
    queryFn: () => api<Paginated<AuditRow>>('/platform/audit', { query: { page, pageSize: 20 } }),
    placeholderData: (prev) => prev,
  });
  return (
    <Card>
      <CardHeader title="Actividad de plataforma" description="Creación de empresas y cambios de superadministradores." />
      <div className="pt-3">
        {audit.isLoading ? <LoadingState /> : audit.error ? <ErrorState error={audit.error} onRetry={() => audit.refetch()} /> : !audit.data?.items.length ? (
          <EmptyState title="Sin actividad" />
        ) : (
          <>
            <ol className="divide-y divide-line">
              {audit.data.items.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div>
                    <p className="text-sm font-medium">{a.summary}</p>
                    <p className="text-xs text-ink-muted">{a.actorName ?? 'Sistema'}</p>
                  </div>
                  <time dateTime={a.createdAt} className="text-xs text-ink-muted">{formatDateTime(a.createdAt)}</time>
                </li>
              ))}
            </ol>
            <Pagination page={page} pageSize={20} total={audit.data.total} onChange={setPage} noun="eventos" />
          </>
        )}
      </div>
    </Card>
  );
}
