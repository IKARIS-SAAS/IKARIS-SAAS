import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { loginPasswordSchema } from '@ikaris/shared';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field, Input } from '../../components/ui/Field.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { AuthLayout } from './AuthLayout.tsx';
const schema = z.object({ currentPassword: z.string().min(1, 'Escribe tu contraseña actual o temporal'), password: loginPasswordSchema, confirmation: z.string() }).refine((v) => v.password === v.confirmation, { path: ['confirmation'], message: 'Las contraseñas no coinciden' }).refine((v) => v.password !== v.currentPassword, { path: ['password'], message: 'Elige una contraseña diferente' });
export function ChangePasswordPage({ forced = false, onChanged }: { forced?: boolean; onChanged?: () => void }) {
  const { signOut } = useAuth();
  const [error, setError] = useState(''); const [done, setDone] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const Layout = forced ? AuthLayout : PasswordLayout;
  return <Layout title={forced ? 'Crea tu contraseña personal' : 'Cambia tu contraseña'} description={forced ? 'Tu contraseña es temporal. Elige una nueva para entrar a IKARIS.' : 'Actualiza tu contraseña de acceso.'}>
    {done ? <Alert tone="success">Contraseña actualizada.</Alert> : <form className="space-y-5" noValidate onSubmit={handleSubmit(async ({ currentPassword, password }) => { setError(''); try { await api('/auth/password', { method: 'POST', body: { currentPassword, password } }); setDone(true); onChanged?.(); } catch (e) { setError(errorMessage(e)); } })}>
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label={forced ? 'Contraseña temporal' : 'Contraseña actual'} required error={errors.currentPassword?.message}>{({ id, describedBy, invalid }) => <Input id={id} type="password" autoComplete="current-password" aria-describedby={describedBy} invalid={invalid} {...register('currentPassword')} />}</Field>
      <Field label="Nueva contraseña" required hint="Al menos 8 caracteres, con letras y números. Dirección podrá consultarla." error={errors.password?.message}>{({ id, describedBy, invalid }) => <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} invalid={invalid} {...register('password')} />}</Field>
      <Field label="Repite la nueva contraseña" required error={errors.confirmation?.message}>{({ id, describedBy, invalid }) => <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} invalid={invalid} {...register('confirmation')} />}</Field>
      <Button type="submit" loading={isSubmitting} className="w-full">Guardar contraseña</Button>
    </form>}
    <Button variant="ghost" className="mt-4" onClick={signOut}>Cerrar sesión</Button>
  </Layout>;
}

function PasswordLayout({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-8"><h1 className="text-2xl font-bold">{title}</h1><p className="mt-2 mb-6 text-sm text-ink-muted">{description}</p>{children}</div>;
}
