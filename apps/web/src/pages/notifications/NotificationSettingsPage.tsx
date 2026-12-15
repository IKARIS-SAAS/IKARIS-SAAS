import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, BellRing, Smartphone } from 'lucide-react';
import type { NotificationPreferences } from '@ikaris/shared';
import { NOTIFICATION_TYPE_LABELS } from '@ikaris/shared';
import { ErrorState, LoadingState } from '../../components/states/States.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card, CardHeader } from '../../components/ui/Card.tsx';
import { Checkbox } from '../../components/ui/Field.tsx';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { useCompanyKey } from '../../company/CompanyProvider.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { currentSubscription, disablePush, enablePush, pushSupported } from '../../lib/push.ts';

type Prefs = NotificationPreferences & { pushAvailable: boolean; publicKey: string | null };

/**
 * Preferencias de notificaciones:
 * - Avisos dentro de IKARIS: siempre activos (campana, en tiempo real).
 * - Push en este dispositivo: se activa aquí (requiere permiso del navegador).
 * - Tipos silenciados: no se envían por push (siguen en la campana).
 * El push nunca incluye montos, motivos ni datos del registro.
 */
export function NotificationSettingsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const key = useCompanyKey('notification-preferences');
  const prefs = useQuery({ queryKey: key, queryFn: () => api<Prefs>('/notifications/preferences') });
  const [deviceOn, setDeviceOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const [pushEnabled, setPushEnabled] = useState(true);

  useEffect(() => {
    void currentSubscription().then((s) => setDeviceOn(Boolean(s)));
  }, []);
  useEffect(() => {
    if (prefs.data) {
      setMuted(new Set(prefs.data.mutedTypes));
      setPushEnabled(prefs.data.pushEnabled);
    }
  }, [prefs.data]);

  const save = useMutation({
    mutationFn: () => api('/notifications/preferences', { method: 'PUT', body: { pushEnabled, mutedTypes: [...muted] } }),
    onSuccess: () => {
      toast.success('Preferencias guardadas');
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  async function toggleDevice() {
    setBusy(true);
    try {
      if (deviceOn) {
        await disablePush();
        setDeviceOn(false);
        toast.success('Este dispositivo ya no recibirá notificaciones push');
      } else {
        await enablePush(prefs.data!.publicKey!);
        setDeviceOn(true);
        toast.success('Listo: este dispositivo recibirá notificaciones push');
      }
      void qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast.error(err instanceof Error && !('code' in err) ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (prefs.isLoading) return <LoadingState label="Cargando preferencias…" />;
  if (prefs.error) return <ErrorState error={prefs.error} onRetry={() => prefs.refetch()} />;
  const p = prefs.data!;
  const supported = pushSupported();
  const toggle = (type: string) =>
    setMuted((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });

  return (
    <>
      <PageHeader eyebrow="Cuenta" title="Notificaciones" description="Los avisos dentro de IKARIS llegan en tiempo real a la campana. Aquí decides qué llega también como notificación push." />

      <Card className="mb-6">
        <CardHeader title="Push en este dispositivo" description={`Dispositivos con push activo en tu cuenta: ${p.devices}.`} />
        <div className="flex flex-col gap-4 px-5 pt-4 pb-5 sm:px-6">
          {!p.pushAvailable ? (
            <Alert tone="warning" title="Push no configurado en el servidor">
              El administrador debe definir las claves VAPID en la API para habilitar las notificaciones push. Mientras tanto, los avisos siguen llegando a la campana.
            </Alert>
          ) : !supported ? (
            <Alert tone="info" title="Este navegador no admite notificaciones push">
              En iPhone o iPad, agrega IKARIS a la pantalla de inicio (iOS 16.4 o posterior) y ábrelo desde ahí.
            </Alert>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-3 text-sm text-ink">
                <Smartphone aria-hidden className="size-5 text-brand-600" />
                {deviceOn === null ? 'Revisando…' : deviceOn ? 'Activo en este dispositivo' : 'Inactivo en este dispositivo'}
              </p>
              <Button
                variant={deviceOn ? 'secondary' : 'primary'}
                loading={busy}
                disabled={deviceOn === null}
                icon={deviceOn ? <BellOff aria-hidden className="size-4" /> : <BellRing aria-hidden className="size-4" />}
                onClick={toggleDevice}
              >
                {deviceOn ? 'Desactivar en este dispositivo' : 'Activar en este dispositivo'}
              </Button>
            </div>
          )}
          <p className="text-xs text-ink-muted">El push solo muestra un título genérico con el folio y «Abre IKARIS para ver el detalle». Nunca incluye montos, motivos ni datos del registro.</p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Qué recibir por push" description="Aplica a todos tus dispositivos. Los avisos silenciados siguen apareciendo en la campana." />
        <div className="flex flex-col gap-4 px-5 pt-4 pb-5 sm:px-6">
          <Checkbox label="Recibir notificaciones push" description="Desactívalo para pausar el push en todos tus dispositivos." checked={pushEnabled} onChange={(e) => setPushEnabled(e.target.checked)} />
          <fieldset disabled={!pushEnabled} className="grid gap-3 sm:grid-cols-2 disabled:opacity-60">
            <legend className="sr-only">Tipos de aviso</legend>
            {Object.entries(NOTIFICATION_TYPE_LABELS).map(([type, label]) => (
              <Checkbox key={type} label={label} checked={!muted.has(type)} onChange={() => toggle(type)} />
            ))}
          </fieldset>
          <div className="flex justify-end">
            <Button loading={save.isPending} onClick={() => save.mutate()}>Guardar preferencias</Button>
          </div>
        </div>
      </Card>
    </>
  );
}
