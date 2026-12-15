import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCompany } from '../company/CompanyProvider.tsx';
import { supabase } from '../lib/supabase.ts';

/**
 * Tiempo real: escucha las notificaciones NUEVAS del usuario con Supabase
 * Realtime. RLS en la tabla notifications solo deja pasar las propias y de
 * empresas con membresía; el filtro por empresa activa se aplica aquí.
 * Al llegar una, se refrescan campana, pendientes, inicio y exportaciones.
 * Si Realtime no está disponible, siguen las consultas periódicas (60 s).
 */
export function useRealtimeNotifications(): void {
  const { session } = useAuth();
  const { activeCompany } = useCompany();
  const qc = useQueryClient();
  const userId = session?.user.id;
  const companyId = activeCompany?.id;

  useEffect(() => {
    if (!userId || !companyId) return;
    const channel = supabase
      .channel(`notificaciones:${userId}:${companyId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as { company_id?: string; type?: string };
          if (row.company_id !== companyId) return;
          for (const part of ['notifications', 'pending', 'my-records', 'dashboard', 'records', 'record']) {
            void qc.invalidateQueries({ queryKey: ['company', companyId, part] });
          }
          if (row.type?.startsWith('export_')) void qc.invalidateQueries({ queryKey: ['company', companyId, 'exports'] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, companyId, qc]);
}
