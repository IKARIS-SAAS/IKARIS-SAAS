import {
  Children,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { CustomSelect, type SelectOption } from './CustomSelect.tsx';

const PREFIX = 'ikaris-option:';

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'multiple' | 'size' | 'value' | 'defaultValue'> & {
  value?: string | number;
  defaultValue?: string | number;
  invalid?: boolean;
  describedBy?: string;
};

function textOf(node: ReactNode): string {
  return Children.toArray(node).map((child): string => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '';
  }).join('');
}

function readOptions(children: ReactNode, groupDisabled = false): SelectOption[] {
  const result: SelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; label?: string; children?: ReactNode; disabled?: boolean; hidden?: boolean }>(child)) return;
    const props = child.props;
    if (child.type === 'option') {
      result.push({
        value: String(props.value ?? textOf(props.children)),
        label: props.label ?? textOf(props.children),
        disabled: groupDisabled || props.disabled || props.hidden,
      });
    } else {
      result.push(...readOptions(props.children, groupDisabled || Boolean(props.disabled)));
    }
  });
  return result;
}

/** Adaptador global: conserva value, onChange, option y register() existentes. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({
  children,
  value,
  defaultValue,
  className,
  invalid,
  describedBy,
  id,
  disabled,
  required,
  form,
  onChange,
  onInvalid,
  tabIndex,
  autoFocus,
  ...nativeProps
}, forwardedRef) {
  const nativeRef = useRef<HTMLSelectElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const options = readOptions(children);
  const [internalValue, setInternalValue] = useState(() => String(
    value ?? defaultValue ?? options.find((option) => !option.disabled)?.value ?? ''
  ));

  const valueRef = useRef(internalValue);
  const syncValue = useCallback((next: string) => {
    if (valueRef.current === next) return;
    valueRef.current = next;
    setInternalValue(next);
  }, []);

  useLayoutEffect(() => {
    const node = nativeRef.current;
    if (!node) return;
    const previousValue = Object.getOwnPropertyDescriptor(node, 'value');
    const previousFocus = Object.getOwnPropertyDescriptor(node, 'focus');
    const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;

    // Mantiene sincronizados los cambios imperativos de React Hook Form.
    Object.defineProperty(node, 'value', {
      configurable: true,
      get: () => descriptor.get!.call(node) as string,
      set: (next: string) => {
        descriptor.set!.call(node, next);
        syncValue(descriptor.get!.call(node) as string);
      },
    });
    node.focus = (settings) => triggerRef.current?.focus(settings);

    return () => {
      if (previousValue) Object.defineProperty(node, 'value', previousValue);
      else Reflect.deleteProperty(node, 'value');
      if (previousFocus) Object.defineProperty(node, 'focus', previousFocus);
      else Reflect.deleteProperty(node, 'focus');
    };
  }, [syncValue]);

  useImperativeHandle(forwardedRef, () => nativeRef.current!, []);

  useLayoutEffect(() => {
    if (value === undefined && nativeRef.current) {
      syncValue(nativeRef.current.value);
    }
  });

  useEffect(() => {
    const element = nativeRef.current;
    const ownerForm = element?.form;
    if (!element || !ownerForm) return;
    const reset = () => queueMicrotask(() => {
      if (nativeRef.current === element) syncValue(element.value);
    });
    ownerForm.addEventListener('reset', reset);
    return () => ownerForm.removeEventListener('reset', reset);
  }, [form, syncValue]);

  const selectedValue = String(value ?? internalValue);

  return (
    <>
      <select
        {...nativeProps}
        ref={nativeRef}
        form={form}
        value={value}
        defaultValue={value === undefined ? defaultValue : undefined}
        disabled={disabled}
        required={required}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          syncValue(event.currentTarget.value);
          onChange?.(event);
        }}
        onInvalid={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
          onInvalid?.(event);
        }}
      >
        {children}
      </select>

      <CustomSelect
        ref={triggerRef}
        id={id}
        aria-label={nativeProps['aria-label']}
        aria-labelledby={nativeProps['aria-labelledby']}
        aria-describedby={nativeProps['aria-describedby'] ?? describedBy}
        title={nativeProps.title}
        tabIndex={tabIndex}
        autoFocus={autoFocus}
        disabled={disabled}
        required={required}
        invalid={invalid}
        className={className}
        value={`${PREFIX}${selectedValue}`}
        options={options.map((option) => ({ ...option, value: `${PREFIX}${option.value}` }))}
        onValueChange={(encoded) => {
          const element = nativeRef.current;
          if (!element) return;
          element.value = encoded.slice(PREFIX.length);
          element.dispatchEvent(new Event('change', { bubbles: true }));
        }}
        onFocus={(event) => {
          const element = nativeRef.current;
          if (element) nativeProps.onFocus?.({ ...event, target: element, currentTarget: element });
        }}
        onBlur={(event) => {
          const element = nativeRef.current;
          if (element) nativeProps.onBlur?.({ ...event, target: element, currentTarget: element });
        }}
      />
    </>
  );
});