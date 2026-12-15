import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '../../lib/cn.ts';

const controlBase =
  'w-full rounded-xl border bg-surface px-3.5 text-[0.9375rem] text-ink placeholder:text-ink-muted/80 transition-colors ' +
  'focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-surface-muted disabled:text-ink-muted';

interface FieldProps {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}

/** Envuelve un control con etiqueta, ayuda y error accesibles. */
export function Field({ label, error, hint, required, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink-soft">
        {label}
        {required && (
          <>
            <span aria-hidden className="ml-0.5 text-brand-600">*</span>
            <span className="sr-only"> (obligatorio)</span>
          </>
        )}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-muted">{hint}</p>
      )}
      {error && (
        <p id={errorId} className="flex items-center gap-1 text-xs font-medium text-danger-700">
          <AlertCircle aria-hidden className="size-3.5" /> {error}
        </p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; describedBy?: string }>(
  function Input({ className, invalid, describedBy, ...rest }, ref) {
    return (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, 'h-11', invalid ? 'border-danger-600' : 'border-line-strong', className)}
        {...rest}
        aria-describedby={rest['aria-describedby'] ?? describedBy}
      />
    );
  },
);

export { Select } from './Select.tsx';

export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: string }>(
  function Checkbox({ label, description, className, ...rest }, ref) {
    const id = useId();
    return (
      <div className={cn('flex items-start gap-3', className)}>
        <input
          ref={ref}
          id={id}
          type="checkbox"
          className="mt-0.5 size-[18px] shrink-0 rounded-md border-line-strong accent-brand-600"
          aria-describedby={description ? `${id}-d` : undefined}
          {...rest}
        />
        <label htmlFor={id} className="text-sm text-ink">
          {label}
          {description && <span id={`${id}-d`} className="block text-xs text-ink-muted">{description}</span>}
        </label>
      </div>
    );
  },
);