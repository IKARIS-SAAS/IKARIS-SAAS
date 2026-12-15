import type { ComponentProps } from 'react';
import {
  AlignLeft, Banknote, Calculator, CalendarDays, CircleDot, Clock3,
  Hash, Link2, ListChecks, Mail, Paperclip, Percent, Phone,
  Rows3, SquareCheck, TextCursorInput, type LucideIcon,
} from 'lucide-react';
import { FIELD_TYPES, FIELD_TYPE_LABELS, type FieldType } from '@ikaris/shared';
import { CustomSelect } from '../../../components/ui/CustomSelect.tsx';

const ICONS: Record<FieldType, LucideIcon> = {
  text: TextCursorInput,
  textarea: AlignLeft,
  number: Hash,
  currency: Banknote,
  percent: Percent,
  date: CalendarDays,
  time: Clock3,
  select: CircleDot,
  status_select: CircleDot,
  multiselect: ListChecks,
  checkbox: SquareCheck,
  email: Mail,
  phone: Phone,
  file: Paperclip,
  relation: Link2,
  group: Rows3,
  calculated: Calculator,
};

export function FieldTypeIcon({ type, className = 'size-4' }: { type: FieldType; className?: string }) {
  const Icon = ICONS[type];
  return <Icon aria-hidden="true" className={className} strokeWidth={1.8} />;
}

type Props = Omit<ComponentProps<typeof CustomSelect>, 'value' | 'onValueChange' | 'options' | 'className' | 'ref'> & {
  value: FieldType;
  onValueChange: (value: FieldType) => void;
  types?: readonly FieldType[];
  className?: string;
};

/** Iconos exclusivos del editor de tipos; no modifica otros selects. */
export function FieldTypeSelect({ value, onValueChange, types = FIELD_TYPES, className = '', ...props }: Props) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-brand-600">
        <FieldTypeIcon type={value} />
      </span>
      <CustomSelect
        {...props}
        value={value}
        onValueChange={(next) => onValueChange(next as FieldType)}
        className="pl-10"
        options={types.map((type) => ({
          value: type,
          label: FIELD_TYPE_LABELS[type],
          icon: <FieldTypeIcon type={type} />,
        }))}
      />
    </div>
  );
}
