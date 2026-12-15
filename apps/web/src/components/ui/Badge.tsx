import type { ReactNode } from 'react';
import { Ban, CheckCircle2, CircleDashed, Clock3, FilePen, MinusCircle, Undo2, XCircle } from 'lucide-react';
import { cn } from '../../lib/cn.ts';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-muted text-ink-soft',
  brand: 'bg-brand-50 text-brand-700',
  success: 'bg-success-50 text-success-700',
  warning: 'bg-warning-50 text-warning-700',
  danger: 'bg-danger-50 text-danger-700',
  info: 'bg-info-50 text-info-700',
};

export function Badge({ tone = 'neutral', icon, children, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/** Estado con icono + texto: nunca depende solo del color. */
const STATUS: Record<string, { label: string; tone: Tone; Icon: typeof CheckCircle2 }> = {
  active: { label: 'Activo', tone: 'success', Icon: CheckCircle2 },
  inactive: { label: 'Inactivo', tone: 'neutral', Icon: MinusCircle },
  invited: { label: 'Invitado', tone: 'info', Icon: Clock3 },
  approved: { label: 'Aprobada', tone: 'success', Icon: CheckCircle2 },
  in_review: { label: 'En revisión', tone: 'info', Icon: CircleDashed },
  pending: { label: 'Pendiente', tone: 'warning', Icon: Clock3 },
  rejected: { label: 'Rechazada', tone: 'danger', Icon: XCircle },
  draft: { label: 'Borrador', tone: 'neutral', Icon: FilePen },
  returned: { label: 'Devuelta', tone: 'warning', Icon: Undo2 },
  cancelled: { label: 'Cancelada', tone: 'neutral', Icon: Ban },
  published: { label: 'Publicado', tone: 'success', Icon: CheckCircle2 },
  archived: { label: 'Archivado', tone: 'neutral', Icon: MinusCircle },
  deleted: { label: 'Eliminada', tone: 'danger', Icon: XCircle },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' as Tone, Icon: CircleDashed };
  return (
    <Badge tone={s.tone} icon={<s.Icon aria-hidden className="size-3.5" />}>
      {s.label}
    </Badge>
  );
}
