import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field, Input } from '../../components/ui/Field.tsx';
import { supabase } from '../../lib/supabase.ts';
import { AuthLayout } from './AuthLayout.tsx';

const schema = z
  .object({
    password: z.string().min(10, 'Usa al menos 10 caracteres').max(72, 'Máximo 72 caracteres'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Las contraseñas no coinciden' });
type Values = z.infer<typeof schema>;

/** Destino de los enlaces de invitación y recuperación. */
export function ResetPasswordPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  if (loading) return <LoadingState label="Verificando enlace…" />;

  if (!session) {
    return (
      <AuthLayout title="Enlace no válido" description="El enlace expiró o ya se utilizó.">
        <Alert tone="warning">Solicita un nuevo enlace para crear tu contraseña.</Alert>
        <Link to="/recuperar-contrasena" className="mt-6 inline-block text-sm font-medium text-brand-700 hover:underline">Solicitar un nuevo enlace</Link>
      </AuthLayout>
    );
  }

  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError(null);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setFormError('No pudimos guardar la contraseña. Prueba con una diferente o solicita un nuevo enlace.');
      return;
    }
    navigate('/', { replace: true });
  });

  return (
    <AuthLayout title="Crea tu contraseña" description={`Cuenta: ${session.user.email ?? ''}`}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field label="Nueva contraseña" error={errors.password?.message} hint="Mínimo 10 caracteres. Una frase larga es más segura." required>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} invalid={invalid} {...register('password')} />
          )}
        </Field>
        <Field label="Confirma la contraseña" error={errors.confirm?.message} required>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} invalid={invalid} {...register('confirm')} />
          )}
        </Field>
        <Button type="submit" size="lg" loading={isSubmitting}>Guardar y entrar</Button>
      </form>
    </AuthLayout>
  );
}
