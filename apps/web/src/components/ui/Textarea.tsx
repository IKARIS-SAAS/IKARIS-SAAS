import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn.ts';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean; describedBy?: string }>(
  function Textarea({ className, invalid, describedBy, rows = 4, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        rows={rows}
        aria-invalid={invalid || undefined}
        className={cn(
          'w-full rounded-xl border bg-surface px-3.5 py-2.5 text-[0.9375rem] text-ink placeholder:text-ink-muted/80 transition-colors',
          'focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-surface-muted disabled:text-ink-muted',
          invalid ? 'border-danger-600' : 'border-line-strong',
          className,
        )}
        {...rest}
        aria-describedby={rest['aria-describedby'] ?? describedBy}
      />
    );
  },
);