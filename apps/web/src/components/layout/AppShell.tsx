import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { KeyRound, LogOut, Menu } from 'lucide-react';
import * as MobileMenu from '@radix-ui/react-dialog';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useCompany } from '../../company/CompanyProvider.tsx';
import { Avatar } from '../ui/Avatar.tsx';
import { Button } from '../ui/Button.tsx';
import { Logo } from './Logo.tsx';
import { MobileSidebar } from './MobileSidebar.tsx';
import { NotificationBell } from './NotificationBell.tsx';
import { useRealtimeNotifications } from '../../hooks/useRealtimeNotifications.ts';
import { OfflineBanner } from './OfflineBanner.tsx';
import { SidebarContent } from './Sidebar.tsx';

function titleFor(pathname: string): string {
  if (TITLES[pathname]) return TITLES[pathname];
  if (/^\/formularios\/[^/]+\/disenar$/.test(pathname)) return 'Diseño de formulario';
  if (/^\/formularios\/[^/]+\/responder$/.test(pathname)) return 'Nueva respuesta';
  if (/^\/formularios\/[^/]+\/respuestas$/.test(pathname)) return 'Respuestas';
  if (/^\/respuestas\/[^/]+\/editar$/.test(pathname)) return 'Editar respuesta';
  if (/^\/respuestas\/[^/]+$/.test(pathname)) return 'Detalle de respuesta';
  return '';
}

const TITLES: Record<string, string> = {
  '/': 'Inicio',
  '/formularios': 'Formularios',
  '/pendientes': 'Pendientes',
  '/admin/usuarios': 'Usuarios',
  '/admin/roles': 'Roles y permisos',
  '/admin/departamentos': 'Departamentos',
  '/admin/puestos': 'Puestos',
  '/admin/equipos': 'Equipos',
  '/exportaciones': 'Exportaciones',
  '/notificaciones': 'Notificaciones',
  '/mi-contrasena': 'Mi contraseña',
  '/admin/auditoria': 'Auditoría',
  '/plataforma': 'Plataforma',
};

export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { signOut } = useAuth();
  const { me, activeCompany } = useCompany();
  const { pathname } = useLocation();
  const name = me?.user.fullName || me?.user.email || '';
  useRealtimeNotifications();

  // Al pasar a escritorio, libera también el foco y el bloqueo de scroll del menú.
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)');
    const closeOnDesktop = () => { if (desktop.matches) setMenuOpen(false); };
    closeOnDesktop();
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  return (
    <MobileMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <div className="min-h-dvh">
        <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:shadow-pop">
          Saltar al contenido
        </a>
        <OfflineBanner />

        {/* Barra lateral fija en escritorio */}
        <aside className="fixed inset-y-0 left-0 hidden w-68 border-r border-line bg-surface lg:block">
          <SidebarContent />
        </aside>

        {/* Menú lateral en celular/tableta */}
        <MobileSidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />

        <div className="lg:pl-68">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur sm:px-6">
            <MobileMenu.Trigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Abrir menú">
                <Menu aria-hidden className="size-5" />
              </Button>
            </MobileMenu.Trigger>
            <Link to="/" className="lg:hidden" aria-label="Ir al tablero">
              <Logo compact />
            </Link>
            <nav aria-label="Ruta" className="hidden min-w-0 items-center gap-2 text-sm sm:flex">
              <span className="truncate text-ink-muted">{activeCompany?.name}</span>
              <span aria-hidden className="text-ink-muted">/</span>
              <span className="truncate font-semibold text-ink">{titleFor(pathname)}</span>
            </nav>
            <div className="ml-auto flex items-center gap-2">
              <NotificationBell />
              <Link to="/mi-contrasena" aria-label="Cambiar mi contraseña" title="Cambiar mi contraseña" className="rounded-xl p-2 text-ink-muted hover:bg-brand-50 hover:text-brand-700"><KeyRound aria-hidden className="size-4" /></Link>
              <Avatar name={name} size="sm" />
              <span className="hidden max-w-40 truncate text-sm font-medium md:inline">{name}</span>
              <Button variant="ghost" size="sm" onClick={signOut} icon={<LogOut aria-hidden className="size-4" />}>
                <span className="hidden sm:inline">Cerrar sesión</span>
                <span className="sr-only sm:hidden">Cerrar sesión</span>
              </Button>
            </div>
          </header>
          <main id="contenido" tabIndex={-1} className="mx-auto w-full max-w-7xl px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8">
            <Outlet />
          </main>
        </div>
      </div>
    </MobileMenu.Root>
  );
}