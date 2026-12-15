import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import '@fontsource-variable/inter';
import './styles/index.css';
import { router } from './App.tsx';
import { AuthProvider } from './auth/AuthProvider.tsx';
import { ToastProvider } from './components/ui/Toast.tsx';
import { ApiError } from './lib/api.ts';
import { startWarmup } from './lib/warmup.ts';

// Despertar la API desde el primer instante (plan gratuito de Render).
startWarmup();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      // No reintentar errores de permisos o validación; sí fallas de red/servidor.
      retry: (count, error) => {
        if (error instanceof ApiError && ['forbidden', 'unauthorized', 'not_found', 'invalid'].includes(error.code)) return false;
        return count < 2;
      },
    },
    mutations: { retry: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
