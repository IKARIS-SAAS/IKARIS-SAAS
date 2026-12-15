import { initials } from '../../lib/format.ts';
import { cn } from '../../lib/cn.ts';

export function Avatar({ name, size = 'md', className }: { name: string; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-iris-violet font-semibold text-white',
        size === 'sm' ? 'size-8 text-xs' : 'size-10 text-sm',
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
