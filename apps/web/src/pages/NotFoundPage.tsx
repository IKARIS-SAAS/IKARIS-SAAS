import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/states/States.tsx';

export function NotFoundPage() {
  return (
    <EmptyState
      icon={<Compass aria-hidden className="size-6" />}
      title="No encontramos esta página"
      description="Puede que el enlace sea incorrecto o que la sección aún no exista."
      action={<Link to="/" className="text-sm font-medium text-brand-700 hover:underline">Ir al tablero</Link>}
    />
  );
}
