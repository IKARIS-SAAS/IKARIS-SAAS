import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Copy, Eye, EyeOff, RefreshCw, Wand2 } from 'lucide-react';
import {
  buildUsername,
  createLoginMemberSchema,
  generateCollaboratorPassword,
  namePartsFrom,
  resetLoginSchema,
  type CreateLoginMemberInput,
  type DepartmentRow,
  type MemberRow,
  type PositionRow,
  type RoleRow,
} from '@ikaris/shared';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Checkbox, Field, Input, Select } from '../../components/ui/Field.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { api, errorMessage } from '../../lib/api.ts';

/**
 * Crear usuario o editar su contraseña.
 * Regla de Dirección: usuario = nombre.apellido; contraseña = 2 letras del nombre + 2 del apellido + símbolo (*+-_@) + 4 dígitos.
 */
export function LoginCredentialsDialog({ member, onClose }: { member?: MemberRow; onClose: () => void }) {
  const editing = Boolean(member);
  const toast = useToast();
  const qc = useQueryClient();
  const key = useCompanyKey('members');
  const [show, setShow] = useState(true);
  const [usernameTouched, setUsernameTouched] = useState(editing);
  const [done, setDone] = useState<{ username: string; password: string } | null>(null);
  const [serverError, setServerError] = useState('');
  const roles = useQuery({ queryKey: useCompanyKey('roles'), queryFn: () => api<RoleRow[]>('/admin/roles'), enabled: !editing });
  const departments = useQuery({ queryKey: useCompanyKey('departments'), queryFn: () => api<DepartmentRow[]>('/org/departments'), enabled: !editing });
  const positions = useQuery({ queryKey: useCompanyKey('positions'), queryFn: () => api<PositionRow[]>('/org/positions'), enabled: !editing });

  const parts = namePartsFrom(member?.username, member?.fullName);
  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<CreateLoginMemberInput>({
    resolver: zodResolver(createLoginMemberSchema),
    defaultValues: {
      username: member?.username ?? '',
      password: member ? (member.password ?? generateCollaboratorPassword(parts.names, parts.surnames)) : '',
      names: member ? parts.names || 'Usuario' : '',
      surnames: member ? parts.surnames || 'Usuario' : '',
      roleKeys: member?.roles.length ? member.roles.map((r) => r.key) : ['colaborador'],
      departmentId: member?.departmentId ?? '',
      positionId: member?.positionId ?? '',
    },
  });

  const names = watch('names');
  const surnames = watch('surnames');
  const localUsername = buildUsername(names, surnames);
  const debouncedKey = useDebouncedValue(`${names ?? ''}\n${surnames ?? ''}`, 400);
  const [debouncedNames = '', debouncedSurnames = ''] = debouncedKey.split('\n');
  const debounced = { names: debouncedNames, surnames: debouncedSurnames, base: buildUsername(debouncedNames, debouncedSurnames) };

  // Al crear: el usuario se sugiere solo (la API agrega un número si ya existe).
  const suggestion = useQuery({
    queryKey: [...key, 'username-suggestion', debounced.base],
    queryFn: () => api<{ username: string }>('/admin/members/username-suggestion', { query: { names: debounced.names, surnames: debounced.surnames } }),
    enabled: !editing && !usernameTouched && Boolean(debounced.base),
    staleTime: 30_000,
  });
  const suggested = suggestion.data && debounced.base === localUsername ? suggestion.data.username : localUsername;
  useEffect(() => {
    if (!editing && !usernameTouched) setValue('username', suggested, { shouldValidate: Boolean(suggested) });
  }, [editing, usernameTouched, suggested, setValue]);

  // Y la contraseña se genera con la regla en cuanto hay nombre y apellido.
  const passwordValue = watch('password');
  useEffect(() => {
    if (!editing && !passwordValue && localUsername) setValue('password', generateCollaboratorPassword(names, surnames));
  }, [editing, passwordValue, localUsername, names, surnames, setValue]);

  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (values: CreateLoginMemberInput) =>
      member
        ? api(`/admin/members/${member.id}/credentials`, { method: 'PUT', body: resetLoginSchema.parse(values) })
        : api('/admin/members', { method: 'POST', body: { ...values, departmentId: values.departmentId || null, positionId: values.positionId || null } }),
    onSuccess: (_result, values) => {
      setDone({ username: values.username.trim().toLowerCase(), password: values.password });
      void qc.invalidateQueries({ queryKey: key });
      toast.success(editing ? 'Contraseña actualizada' : 'Usuario creado');
    },
    onError: (e) => setServerError(errorMessage(e)),
  });

  const catalogueError = roles.error || departments.error || positions.error;
  const regenerate = () => {
    const p = editing ? namePartsFrom(watch('username'), member?.fullName) : { names, surnames };
    setValue('password', generateCollaboratorPassword(p.names, p.surnames), { shouldValidate: true });
    setShow(true);
  };

  return (
    <Dialog
      open
      onClose={() => { if (!mutation.isPending) onClose(); }}
      title={done ? 'Acceso listo' : editing ? 'Editar contraseña' : 'Crear usuario'}
      description={done ? 'También puedes consultar la contraseña en la tabla de Usuarios.' : editing ? member?.fullName || member?.username : 'El usuario y la contraseña se generan con la regla de Dirección. Puedes cambiarlos antes de guardar.'}
      footer={done ? <Button onClick={onClose}>Listo</Button> : (
        <>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>Cancelar</Button>
          <Button type="submit" form="login-member-form" loading={mutation.isPending} disabled={!editing && (roles.isLoading || departments.isLoading || positions.isLoading || Boolean(catalogueError))}>
            {editing ? 'Guardar contraseña' : 'Crear usuario'}
          </Button>
        </>
      )}
    >
      {done ? (
        <div className="space-y-4">
          <Alert tone="success">{editing ? 'Las sesiones anteriores se cerraron; deberá entrar con la nueva contraseña.' : 'La cuenta está activa y asignada a esta empresa.'}</Alert>
          <p className="text-sm text-ink-muted">Usuario</p>
          <p className="break-all font-semibold">{done.username}</p>
          <p className="text-sm text-ink-muted">Contraseña</p>
          <p className="break-all rounded-xl bg-brand-50 p-4 font-mono text-lg text-brand-700">{done.password}</p>
          <Button variant="secondary" icon={<Copy aria-hidden className="size-4" />} onClick={async () => {
            try { await navigator.clipboard.writeText(`Usuario: ${done.username}\nContraseña: ${done.password}`); toast.success('Credenciales copiadas'); }
            catch { toast.error('No se pudo copiar. Selecciona las credenciales manualmente.'); }
          }}>Copiar credenciales</Button>
        </div>
      ) : (
        <form id="login-member-form" noValidate className="space-y-5" onSubmit={handleSubmit((v) => { setServerError(''); mutation.mutate(v); })}>
          {serverError && <Alert tone="danger">{serverError}</Alert>}
          {!editing && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre(s)" required error={errors.names?.message}>
                {({ id, describedBy, invalid }) => <Input id={id} autoComplete="off" placeholder="Saúl Antonio" aria-describedby={describedBy} invalid={invalid} {...register('names', { onChange: () => setValue('password', '') })} />}
              </Field>
              <Field label="Apellidos" required error={errors.surnames?.message}>
                {({ id, describedBy, invalid }) => <Input id={id} autoComplete="off" placeholder="Calderón Boju" aria-describedby={describedBy} invalid={invalid} {...register('surnames', { onChange: () => setValue('password', '') })} />}
              </Field>
            </div>
          )}
          <Field label="Usuario" required hint={editing ? 'Puedes corregirlo; debe ser único en IKARIS.' : 'Primer nombre y primer apellido. Si ya existe se agrega un número.'} error={errors.username?.message}>
            {({ id, describedBy, invalid }) => (
              <div className="flex gap-2">
                <Input id={id} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={describedBy} invalid={invalid} {...register('username', { onChange: () => setUsernameTouched(true) })} />
                {!editing && usernameTouched && (
                  <Button type="button" variant="secondary" icon={<Wand2 aria-hidden className="size-4" />} onClick={() => setUsernameTouched(false)}>Sugerir</Button>
                )}
              </div>
            )}
          </Field>
          <Field label="Contraseña" required hint="Regla: 2 letras del nombre + 2 del apellido + símbolo (* + - _ @) + 4 dígitos. Ej. SaCa@4821" error={errors.password?.message}>
            {({ id, describedBy, invalid }) => (
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" className="pr-12 font-mono" aria-describedby={describedBy} invalid={invalid} {...register('password')} />
                  <button type="button" className="absolute right-3 top-3 text-ink-muted" aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShow(!show)}>
                    {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                </div>
                <Button type="button" variant="secondary" icon={<RefreshCw aria-hidden className="size-4" />} onClick={regenerate}>Generar</Button>
              </div>
            )}
          </Field>
          {!editing && (
            <>
              {catalogueError && (
                <Alert tone="danger">{errorMessage(catalogueError)} <button type="button" className="underline" onClick={() => { void roles.refetch(); void departments.refetch(); void positions.refetch(); }}>Reintentar</button></Alert>
              )}
              <Field label="Departamento" error={errors.departmentId?.message}>
                {({ id }) => (
                  <Select id={id} {...register('departmentId', { onChange: () => setValue('positionId', '') })}>
                    <option value="">Sin departamento</option>
                    {departments.data?.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Puesto" error={errors.positionId?.message}>
                {({ id }) => (
                  <Select id={id} {...register('positionId')}>
                    <option value="">Sin puesto</option>
                    {positions.data?.filter((v) => v.isActive && (!v.departmentId || v.departmentId === watch('departmentId'))).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </Select>
                )}
              </Field>
              <fieldset>
                <legend className="text-sm font-medium">Roles (definen sus permisos)</legend>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {roles.data?.map((v) => <Checkbox key={v.id} value={v.key} label={v.name} description={v.description ?? undefined} {...register('roleKeys')} />)}
                </div>
                {errors.roleKeys && <p role="alert" className="mt-2 text-xs text-danger-700">{errors.roleKeys.message}</p>}
              </fieldset>
            </>
          )}
        </form>
      )}
    </Dialog>
  );
}
