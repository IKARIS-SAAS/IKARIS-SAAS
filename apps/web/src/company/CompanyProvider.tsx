import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CompanyContext, CompanySummary, MeResponse } from '@ikaris/shared';
import { api, setActiveCompanyId } from '../lib/api.ts';

const STORAGE_KEY = 'ikaris.empresaActiva';

interface CompanyState {
  me: MeResponse | undefined;
  companies: CompanySummary[];
  activeCompany: CompanySummary | null;
  context: CompanyContext | undefined;
  isLoading: boolean;
  error: unknown;
  refetch: () => void;
  switchCompany: (id: string) => void;
}

const Ctx = createContext<CompanyState | null>(null);

/**
 * Empresa activa. La lista proviene del backend (solo empresas con
 * asignación explícita). El id guardado en localStorage se descarta si ya
 * no pertenece a esa lista. Al cambiar de empresa se borra la caché de la
 * empresa anterior para que no se mezcle información en pantalla.
 */
export function CompanyProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me') });
  const companies = meQuery.data?.companies ?? [];

  // ?empresa=<id> llega desde una notificación push. Solo se usa si la empresa
  // está en la lista del backend (membresía verificada); si no, se ignora.
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('empresa');
    if (fromUrl) {
      const url = new URL(window.location.href);
      url.searchParams.delete('empresa');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      return fromUrl;
    }
    return localStorage.getItem(STORAGE_KEY);
  });
  const activeCompany = companies.find((c) => c.id === selectedId) ?? companies[0] ?? null;

  // Fijar el encabezado X-Company-Id antes de cualquier consulta de empresa.
  setActiveCompanyId(activeCompany?.id ?? null);

  useEffect(() => {
    if (activeCompany) localStorage.setItem(STORAGE_KEY, activeCompany.id);
  }, [activeCompany]);

  const contextQuery = useQuery({
    queryKey: ['company', activeCompany?.id, 'context'],
    queryFn: () => api<CompanyContext>('/me/context'),
    enabled: Boolean(activeCompany),
  });

  const switchCompany = useCallback(
    (id: string) => {
      if (id === activeCompany?.id) return;
      queryClient.removeQueries({ queryKey: ['company'] });
      setActiveCompanyId(id);
      setSelectedId(id);
    },
    [activeCompany?.id, queryClient],
  );

  const value = useMemo<CompanyState>(
    () => ({
      me: meQuery.data,
      companies,
      activeCompany,
      context: contextQuery.data,
      isLoading: meQuery.isLoading || (Boolean(activeCompany) && contextQuery.isLoading),
      error: meQuery.error ?? contextQuery.error,
      refetch: () => {
        void meQuery.refetch();
        void contextQuery.refetch();
      },
      switchCompany,
    }),
    [meQuery, companies, activeCompany, contextQuery, switchCompany],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCompany(): CompanyState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useCompany debe usarse dentro de CompanyProvider');
  return ctx;
}

/** Clave de consulta siempre ligada a la empresa activa. */
export function useCompanyKey(...parts: unknown[]): unknown[] {
  const { activeCompany } = useCompany();
  return ['company', activeCompany?.id, ...parts];
}
