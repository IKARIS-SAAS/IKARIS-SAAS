import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { LoginAccount } from '@ikaris/shared';
import { api } from './lib/api.ts';
import { ChangePasswordPage } from './pages/auth/ChangePasswordPage.tsx';
import { useAuth } from './auth/AuthProvider.tsx';
import { CompanyProvider, useCompany } from './company/CompanyProvider.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { ErrorState, LoadingState } from './components/states/States.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { NoCompanyPage } from './pages/NoCompanyPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { AuditPage } from './pages/admin/AuditPage.tsx';
import { ExportsPage } from './pages/exports/ExportsPage.tsx';
import { NotificationSettingsPage } from './pages/notifications/NotificationSettingsPage.tsx';
import { PositionsPage } from './pages/admin/PositionsPage.tsx';
import { TeamsPage } from './pages/admin/TeamsPage.tsx';
import { DepartmentsPage } from './pages/admin/DepartmentsPage.tsx';
import { RolesPage } from './pages/admin/RolesPage.tsx';
import { UsersPage } from './pages/admin/UsersPage.tsx';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage.tsx';
import { LoginPage } from './pages/auth/LoginPage.tsx';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage.tsx';
import { FormBuilderPage } from './pages/forms/FormBuilderPage.tsx';
import { FormsPage } from './pages/forms/FormsPage.tsx';
import { PlatformPage } from './pages/platform/PlatformPage.tsx';
import { FleetUnitsPage } from './pages/maintenance/FleetUnitsPage.tsx';
import { MaintenancePage } from './pages/maintenance/MaintenancePage.tsx';
import { CapturePage } from './pages/records/CapturePage.tsx';
import { PendingPage } from './pages/records/PendingPage.tsx';
import { RecordDetailPage } from './pages/records/RecordDetailPage.tsx';
import { ResponsesPage } from './pages/records/ResponsesPage.tsx';

function RequireSession() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingState label="Verificando sesión…" />;
  if (!session) return <Navigate to="/iniciar-sesion" replace state={{ from: location.pathname }} />;
  return <LoginGate userId={session.user.id} />;
}

function LoginGate({ userId }: { userId: string }) {
  const account = useQuery({ queryKey: ['login-account', userId], queryFn: () => api<LoginAccount>('/auth/account'), retry: false });
  if (account.isLoading) return <LoadingState label="Verificando acceso…" />;
  if (account.error) return <ErrorState error={account.error} onRetry={() => account.refetch()} />;
  if (account.data?.mustChangePassword) return <ChangePasswordPage forced onChanged={() => { void account.refetch(); }} />;
  return (
    <CompanyProvider>
      <CompanyGate />
    </CompanyProvider>
  );
}

function CompanyGate() {
  const { isLoading, error, companies, refetch } = useCompany();
  if (isLoading) return <LoadingState label="Cargando tu espacio de trabajo…" />;
  if (error) return <div className="min-h-dvh pt-20"><ErrorState error={error} onRetry={refetch} /></div>;
  if (companies.length === 0) return <NoCompanyPage />;
  return <Outlet />;
}

export const router = createBrowserRouter([
  { path: '/iniciar-sesion', element: <LoginPage /> },
  { path: '/recuperar-contrasena', element: <ForgotPasswordPage /> },
  { path: '/restablecer-contrasena', element: <ResetPasswordPage /> },
  {
    element: <RequireSession />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'formularios', element: <FormsPage /> },
          { path: 'formularios/:formId/disenar', element: <FormBuilderPage /> },
          { path: 'formularios/:formId/responder', element: <CapturePage /> },
          { path: 'formularios/:formId/respuestas', element: <ResponsesPage /> },
          { path: 'respuestas/:recordId', element: <RecordDetailPage /> },
          { path: 'respuestas/:recordId/editar', element: <CapturePage /> },
          { path: 'pendientes', element: <PendingPage /> },
          { path: 'taller', element: <MaintenancePage /> },
          { path: 'taller/unidades', element: <FleetUnitsPage /> },
          { path: 'exportaciones', element: <ExportsPage /> },
          { path: 'mi-contrasena', element: <ChangePasswordPage /> },
          { path: 'notificaciones', element: <NotificationSettingsPage /> },
          { path: 'admin/usuarios', element: <UsersPage /> },
          { path: 'admin/roles', element: <RolesPage /> },
          { path: 'admin/departamentos', element: <DepartmentsPage /> },
          { path: 'admin/puestos', element: <PositionsPage /> },
          { path: 'admin/equipos', element: <TeamsPage /> },
          { path: 'admin/auditoria', element: <AuditPage /> },
          { path: 'plataforma', element: <PlatformPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
