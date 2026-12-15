import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { setActiveCompanyId, setUnauthorizedHandler } from '../lib/api.ts';
import { disablePush } from '../lib/push.ts';
import { supabase } from '../lib/supabase.ts';

interface AuthState {
  session: Session | null;
  loading: boolean;
  /** true cuando el usuario llegó desde un enlace de invitación o recuperación */
  recovery: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(next);
      if (event === 'SIGNED_OUT') {
        setActiveCompanyId(null);
        queryClient.clear(); // no dejar datos de una sesión en la siguiente
      }
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);

  const signOut = useCallback(async () => {
    // Que este dispositivo deje de recibir avisos de la persona que sale.
    await disablePush().catch(() => undefined);
    await supabase.auth.signOut();
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void supabase.auth.signOut();
    });
  }, []);

  const value = useMemo(() => ({ session, loading, recovery, signOut }), [session, loading, recovery, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
