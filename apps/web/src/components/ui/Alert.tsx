import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '../../lib/cn.ts';

type Tone = 'info' | 'success' | 'warning' | 'danger';
const styles: Record<Tone, { box: string; Icon: typeof Info }> = {
  info: { box: 'bg-info-50 text-info-700 border-info-700/15', Icon: Info },
  success: { box: 'bg-success-50 text-success-700 border-success-700/15', Icon: CheckCircle2 },
  warning: { box: 'bg-warning-50 text-warning-700 border-warning-700/15', Icon: AlertTriangle },
  danger: { box: 'bg-danger-50 text-danger-700 border-danger-700/15', Icon: XCircle },
};

export function Alert({ tone = 'info', title, children, action, className }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const { box, Icon } = styles[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-xl border p-3.5 text-sm', box, className)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'opacity-95')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}
