import { Building2 } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.tsx';
import { Logo } from '../components/layout/Logo.tsx';
import { EmptyState } from '../components/states/States.tsx';
import { Button } from '../components/ui/Button.tsx';

export function NoCompanyPage() {
  const { signOut } = useAuth();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6">
      <Logo />
      <EmptyState
        icon={<Building2 aria-hidden className="size-6" />}
        title="Tu cuenta aún no tiene una empresa asignada"
        description="Pide al administrador de tu empresa que te asigne. Por seguridad, solo puedes ver empresas a las que fuiste asignado explícitamente."
        action={<Button variant="secondary" onClick={signOut}>Cerrar sesión</Button>}
      />
    </div>
  );
}
