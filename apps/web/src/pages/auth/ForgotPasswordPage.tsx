import { Link } from 'react-router';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { Alert } from '../../components/ui/Alert.tsx';
import { AuthLayout } from './AuthLayout.tsx';
export function ForgotPasswordPage() {
  return <AuthLayout title="Recupera tu acceso" description="Tu administrador puede restablecer tu contraseña.">
    <div className="mb-5 inline-flex rounded-2xl bg-brand-50 p-4 text-brand-600"><KeyRound aria-hidden className="size-7" /></div>
    <Alert tone="info" title="Contacta a Dirección">Indica tu nombre de usuario (nombre.apellido). Dirección puede consultarte tu contraseña o asignarte una nueva.</Alert>
    <Link to="/iniciar-sesion" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft aria-hidden className="size-4" /> Volver a iniciar sesión</Link>
  </AuthLayout>;
}
