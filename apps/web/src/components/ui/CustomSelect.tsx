import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  icon?: ReactNode;
}

interface CustomSelectProps extends Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'id' | 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'onBlur' | 'onFocus' | 'autoFocus' | 'title' | 'tabIndex' | 'style'
> {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  required?: boolean;
  name?: string;
  className?: string;
}

export const CustomSelect = forwardRef<HTMLButtonElement, CustomSelectProps>(
  function CustomSelect({
    value,
    onValueChange,
    options,
    placeholder = 'Selecciona una opción',
    disabled = false,
    invalid = false,
    required = false,
    name,
    className = '',
    ...triggerProps
  }, forwardedRef) {
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const [portalContainer, setPortalContainer] = useState<HTMLElement>();
    const items = options.filter((option) => option.value !== '');

    useImperativeHandle(forwardedRef, () => triggerRef.current!, []);

    return (
      <SelectPrimitive.Root
        value={value}
        onValueChange={onValueChange}
        disabled={disabled || items.length === 0}
        required={required}
        name={name}
        onOpenChange={(open) => {
          if (open) {
            setPortalContainer(
              triggerRef.current?.closest('dialog') ?? document.body
            );
          }
        }}
      >
        <SelectPrimitive.Trigger
          {...triggerProps}
          ref={triggerRef}
          aria-invalid={invalid || undefined}
          className={[
            'group inline-flex h-11 w-full min-w-0 items-center justify-between gap-3',
            'rounded-xl border bg-surface px-3.5 text-left text-[0.9375rem] text-ink shadow-sm',
            'outline-none transition-[border-color,box-shadow,background-color] duration-150',
            'hover:border-brand-300 focus-visible:border-brand-500 focus-visible:ring-4 focus-visible:ring-brand-100',
            'data-[state=open]:ring-4 data-[state=open]:ring-brand-100',
            'data-[placeholder]:text-ink-muted',
            'disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted disabled:opacity-70',
            invalid
              ? 'border-danger-600 focus-visible:border-danger-600 focus-visible:ring-danger-50 data-[state=open]:ring-danger-50'
              : 'border-line-strong data-[state=open]:border-brand-500',
            className,
          ].join(' ')}
        >
          <span className="min-w-0 flex-1 truncate">
            <SelectPrimitive.Value placeholder={items.length ? placeholder : 'Sin opciones disponibles'} />
          </span>
          <SelectPrimitive.Icon asChild>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-ink-muted transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>

        <SelectPrimitive.Portal container={portalContainer}>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={7}
            align="start"
            collisionPadding={12}
            avoidCollisions
            onEscapeKeyDown={(event) => event.stopPropagation()}
            className="z-[100] flex max-h-[min(22rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-pop"
          >
            <SelectPrimitive.ScrollUpButton className="flex h-7 shrink-0 items-center justify-center bg-surface text-brand-600">
              <ChevronUp aria-hidden="true" className="size-4" />
            </SelectPrimitive.ScrollUpButton>

            <SelectPrimitive.Viewport className="min-h-0 flex-1 p-1.5">
              {items.map((option) => (
                <SelectPrimitive.Item
                  key={option.value}
                  value={option.value}
                  textValue={option.label}
                  disabled={option.disabled}
                  className="relative flex min-h-10 cursor-default select-none items-center gap-2.5 rounded-lg py-2 pl-3 pr-10 text-[0.9375rem] outline-none transition-colors data-[highlighted]:bg-brand-50 data-[highlighted]:text-brand-800 data-[state=checked]:bg-brand-50 data-[state=checked]:font-medium data-[state=checked]:text-brand-700 data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                >
                  {option.icon && (
                    <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-brand-500">
                      {option.icon}
                    </span>
                  )}
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="absolute right-3 flex items-center text-brand-600">
                    <Check aria-hidden="true" className="size-4" strokeWidth={2.5} />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>

            <SelectPrimitive.ScrollDownButton className="flex h-7 shrink-0 items-center justify-center bg-surface text-brand-600">
              <ChevronDown aria-hidden="true" className="size-4" />
            </SelectPrimitive.ScrollDownButton>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
    );
  },
);
