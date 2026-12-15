import { useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DayPicker } from 'react-day-picker';
import { es } from 'react-day-picker/locale';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import { CustomSelect } from './CustomSelect.tsx';
import { Button } from './Button.tsx';
import { cn } from '../../lib/cn.ts';
import 'react-day-picker/style.css';
import './DateTimePicker.css';

interface Props {
  kind: 'date' | 'time';
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  invalid?: boolean;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}

// Construcción local: evita que una fecha cambie de día por convertirla a UTC.
export function parseLocalDate(value: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const result = new Date(0);
  result.setFullYear(year, month - 1, day);
  result.setHours(12, 0, 0, 0);
  return result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === day ? result : undefined;
}
export function localDateValue(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function timeValue(hour: string, minute: string, period: string): string {
  return `${String(Number(hour) % 12 + (period === 'pm' ? 12 : 0)).padStart(2, '0')}:${minute}`;
}
const months = Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: new Intl.DateTimeFormat('es-MX', { month: 'long' }).format(new Date(2026, i, 1)) }));

/** Calendario y selector de hora propios; conserva los formatos YYYY-MM-DD / HH:mm. */
export function DateTimePicker({ kind, value, onValueChange, className, invalid, required, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLElement>();
  const selected = parseLocalDate(value);
  const [month, setMonth] = useState(selected ?? new Date());
  const [hour, setHour] = useState('12');
  const [minute, setMinute] = useState('00');
  const [period, setPeriod] = useState('am');
  const Icon = kind === 'date' ? CalendarDays : Clock3;
  const validTime = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
  const label = kind === 'date'
    ? selected?.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
    : validTime ? `${Number(value.slice(0, 2)) % 12 || 12}:${value.slice(3, 5)} ${Number(value.slice(0, 2)) >= 12 ? 'p. m.' : 'a. m.'}` : '';
  const commit = (next: string) => { onValueChange(next); setOpen(false); };
  const setTime = (next: string) => {
    const h = Number(next.slice(0, 2));
    setHour(String(h % 12 || 12)); setMinute(next.slice(3, 5)); setPeriod(h >= 12 ? 'pm' : 'am');
  };
  const changeMonth = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  const startYear = Math.min(1900, month.getFullYear());
  const endYear = Math.max(2100, month.getFullYear());

  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      if (next) {
        setContainer(trigger.current?.closest('dialog') ?? document.body);
        setMonth(selected ?? new Date());
        const now = new Date();
        setTime(validTime ? value : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
      }
      setOpen(next);
    }}>
      <Popover.Trigger asChild>
        <button {...props} ref={trigger} type="button" aria-invalid={invalid || undefined} aria-required={required || undefined}
          className={cn('flex h-11 w-full min-w-0 items-center gap-3 rounded-xl border bg-surface px-3.5 text-left text-[0.9375rem] shadow-sm transition-colors hover:border-brand-300 focus-visible:border-brand-500 focus-visible:ring-4 focus-visible:ring-brand-100 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted', invalid ? 'border-danger-600' : 'border-line-strong', className)}>
          <Icon aria-hidden className="size-4 shrink-0 text-brand-500" />
          <span className={cn('truncate', !label && 'text-ink-muted')}>{label || (kind === 'date' ? 'Selecciona una fecha' : 'Selecciona una hora')}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Content align="start" sideOffset={8} collisionPadding={12} aria-label={kind === 'date' ? 'Seleccionar fecha' : 'Seleccionar hora'}
          className="ikaris-picker z-[90] w-[min(22.5rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface p-3 text-ink shadow-pop sm:p-4"
          onEscapeKeyDown={(e) => e.stopPropagation()}>
          {kind === 'date' ? <>
            <div className="ikaris-date-header">
              <Button variant="ghost" size="icon" className="ikaris-date-prev" aria-label="Mes anterior" onClick={() => changeMonth(-1)}><ChevronLeft aria-hidden className="size-4" /></Button>
              <CustomSelect aria-label="Mes" value={String(month.getMonth())} onValueChange={(m) => setMonth(new Date(month.getFullYear(), Number(m), 1))} options={months} className="ikaris-date-month" />
              <CustomSelect aria-label="Año" value={String(month.getFullYear())} onValueChange={(y) => setMonth(new Date(Number(y), month.getMonth(), 1))} options={Array.from({ length: endYear - startYear + 1 }, (_, i) => ({ value: String(startYear + i), label: String(startYear + i) }))} className="ikaris-date-year" />
              <Button variant="ghost" size="icon" className="ikaris-date-next" aria-label="Mes siguiente" onClick={() => changeMonth(1)}><ChevronRight aria-hidden className="size-4" /></Button>
            </div>
            <DayPicker mode="single" locale={es} weekStartsOn={1} showOutsideDays fixedWeeks hideNavigation
              month={month} onMonthChange={setMonth} selected={selected} autoFocus
              onSelect={(date) => { if (date) commit(localDateValue(date)); }} classNames={{ month_caption: 'hidden' }} />
            <div className="mt-3 flex justify-between border-t border-line pt-3">
              <Button size="sm" variant="ghost" onClick={() => commit('')}>Limpiar</Button>
              <Button size="sm" variant="secondary" onClick={() => commit(localDateValue(new Date()))}>Hoy</Button>
            </div>
          </> : <>
            <div className="mb-4 rounded-xl bg-brand-50 p-4 text-center">
              <p className="text-xs font-medium text-brand-700">Hora seleccionada</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight text-brand-800">{hour.padStart(2, '0')}:{minute} <span className="text-base">{period === 'am' ? 'a. m.' : 'p. m.'}</span></p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-xs text-ink-muted">Hora<CustomSelect aria-label="Hora" value={hour} onValueChange={setHour} options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1).padStart(2, '0') }))} /></label>
              <label className="space-y-1 text-xs text-ink-muted">Minutos<CustomSelect aria-label="Minutos" value={minute} onValueChange={setMinute} options={Array.from({ length: 60 }, (_, i) => ({ value: String(i).padStart(2, '0'), label: String(i).padStart(2, '0') }))} /></label>
              <label className="space-y-1 text-xs text-ink-muted">Periodo<CustomSelect aria-label="Periodo" value={period} onValueChange={setPeriod} options={[{ value: 'am', label: 'a. m.' }, { value: 'pm', label: 'p. m.' }]} /></label>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
              <Button size="sm" variant="ghost" onClick={() => commit('')}>Limpiar</Button>
              <Button size="sm" onClick={() => commit(timeValue(hour, minute, period))}>Aplicar hora</Button>
            </div>
          </>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}