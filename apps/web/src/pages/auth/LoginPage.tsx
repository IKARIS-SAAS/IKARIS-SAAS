import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { z } from 'zod';
import { usernameSchema } from '@ikaris/shared';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { ServerStatusNotice } from '../../components/layout/ServerStatusNotice.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field, Input } from '../../components/ui/Field.tsx';
import { supabase } from '../../lib/supabase.ts';
import { AuthLayout } from './AuthLayout.tsx';

const schema = z.object({
  username: usernameSchema,
  password: z.string().min(1, 'Escribe tu contraseña'),
});
type Values = z.infer<typeof schema>;

export function LoginPage() {
  const { session } = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  if (session) return <Navigate to="/" replace />;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const tokens = await api<{ access_token: string; refresh_token: string }>('/auth/login', { method: 'POST', body: values });
      const { error } = await supabase.auth.setSession(tokens);
      if (error) throw error;
    } catch (error) { setFormError(errorMessage(error)); }
  });

  return (
    <AuthLayout title="Inicia sesión" description="Ingresa con el usuario que te asignó tu administrador.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <ServerStatusNotice />
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field label="Usuario" error={errors.username?.message} required>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} aria-describedby={describedBy} invalid={invalid} {...register('username')} />
          )}
        </Field>
        <Field label="Contraseña" error={errors.password?.message} required>
          {({ id, describedBy, invalid }) => (
            <div className="relative">
              <Input id={id} type={showPassword ? 'text' : 'password'} autoComplete="current-password" aria-describedby={describedBy} invalid={invalid} className="pr-11" {...register('password')} />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-ink-muted hover:text-ink"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
              </button>
            </div>
          )}
        </Field>
        <div className="-mt-2 text-right">
          <Link to="/recuperar-contrasena" className="text-sm font-medium text-brand-700 hover:underline">¿Olvidaste tu contraseña?</Link>
        </div>
        <Button type="submit" size="lg" loading={isSubmitting}>Entrar</Button>
      </form>
    </AuthLayout>
  );
}
