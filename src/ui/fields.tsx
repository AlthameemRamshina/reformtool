import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { Check, ChevronDown, Minus, Search, X } from 'lucide-react';
import { fmtDuration } from '@/lib/dates';
import { CURRENCIES, round2, type Currency } from '@/lib/money';
import { cn } from '@/lib/util';
import { Icon } from './icons';

// ============================================================ field

interface FieldValue {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
}
const FieldCtx = createContext<FieldValue | null>(null);

/** What a control inside a Field should carry so its label, hint and error are wired to it. */
export function useFieldControl(own: { id?: string; invalid?: boolean; 'aria-describedby'?: string } = {}): { id: string | undefined; 'aria-describedby': string | undefined; 'aria-invalid': true | undefined; invalid: boolean } {
  const ctx = useContext(FieldCtx);
  const invalid = own.invalid ?? ctx?.invalid ?? false;
  return { id: own.id ?? ctx?.id, 'aria-describedby': own['aria-describedby'] ?? ctx?.describedBy, 'aria-invalid': invalid ? true : undefined, invalid };
}

export interface FieldProps {
  label: ReactNode;
  /** Help under the control. Hidden while there is an error. */
  hint?: ReactNode;
  /** A sentence saying what is wrong. Marks the control invalid. */
  error?: ReactNode;
  required?: boolean;
  /** Sits at the right of the label: a counter, a "Clear" link. */
  labelRight?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A label, one control, and its hint or error. The control inside is wired up by itself. */
export function Field({ label, hint, error, required, labelRight, className, children }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const hasNote = !!error || !!hint;
  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      <div className="mb-[5px] flex items-center gap-2">
        <label htmlFor={id} className="text-xs font-medium text-ink2">
          {label}
          {required ? (
            <span aria-hidden="true" className="text-action">
              {' '}
              *
            </span>
          ) : null}
        </label>
        {labelRight ? <span className="ml-auto text-xs text-ink3">{labelRight}</span> : null}
      </div>
      <FieldCtx.Provider value={{ id, describedBy: hasNote ? noteId : undefined, invalid: !!error }}>{children}</FieldCtx.Provider>
      {error ? (
        <p id={noteId} role="alert" className="mt-1 text-xs font-medium text-action-ink">
          {error}
        </p>
      ) : hint ? (
        <p id={noteId} className="mt-1 text-xs text-ink3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

// ============================================================ text

/** The box every control shares: 36px, a hairline, the concept's focus. */
export function controlClass(invalid?: boolean, className?: string): string {
  return cn(
    'ctl-focus flex h-9 w-full min-w-0 items-center gap-2 rounded-ctl border bg-white px-2.5 text-base text-ink transition-[border-color,box-shadow] duration-150',
    invalid ? 'border-action' : 'border-line hover:border-[#dcd5da]',
    'has-[:disabled]:bg-bg has-[:disabled]:text-ink3',
    className,
  );
}

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  invalid?: boolean;
  /** Before the text: an icon, a currency sign. */
  left?: ReactNode;
  /** After the text: a unit, a button. */
  right?: ReactNode;
}

/** `className` goes on the box around the input (set widths there); every other prop goes on the `<input>`. */
export function Input({ invalid, left, right, className, id, type = 'text', ...rest }: InputProps) {
  const f = useFieldControl({ id, invalid, 'aria-describedby': rest['aria-describedby'] });
  return (
    <div className={controlClass(f.invalid, className)}>
      {left ? <span className="flex flex-none items-center text-ink3">{left}</span> : null}
      <input type={type} {...rest} id={f.id} aria-invalid={f['aria-invalid']} aria-describedby={f['aria-describedby']} className="h-full min-w-0 flex-1 bg-transparent outline-none disabled:cursor-not-allowed" />
      {right ? <span className="flex flex-none items-center text-ink3">{right}</span> : null}
    </div>
  );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
  invalid?: boolean;
}

export function Textarea({ invalid, className, id, rows = 3, ...rest }: TextareaProps) {
  const f = useFieldControl({ id, invalid, 'aria-describedby': rest['aria-describedby'] });
  return (
    <textarea
      rows={rows}
      {...rest}
      id={f.id}
      aria-invalid={f['aria-invalid']}
      aria-describedby={f['aria-describedby']}
      className={cn(
        'ctl-focus block w-full min-w-0 resize-y rounded-ctl border bg-white px-2.5 py-2 text-base leading-normal text-ink transition-[border-color,box-shadow] duration-150 disabled:bg-bg disabled:text-ink3',
        f.invalid ? 'border-action' : 'border-line hover:border-[#dcd5da]',
        className,
      )}
    />
  );
}

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  'aria-label'?: string;
}

/** The toolbar's search box: 34px, a magnifier, and a cross once there is text. */
export function SearchInput({ value, onChange, placeholder = 'Search', className, autoFocus, onKeyDown, 'aria-label': ariaLabel }: SearchInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={cn('ctl-focus flex h-[34px] w-[220px] min-w-0 flex-none items-center gap-[7px] rounded-ctl border border-line bg-white pr-1.5 pl-[11px] text-sm transition-[border-color,box-shadow] duration-150', className)}>
      <Icon icon={Search} size={15} className="text-ink3" />
      <input
        ref={ref}
        type="search"
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
          onKeyDown?.(e);
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
          className="grid size-6 flex-none place-items-center rounded-[6px] text-ink3 hover:bg-line2 hover:text-ink"
        >
          <Icon icon={X} size={13} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
}

// ============================================================ select

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  /** '' while nothing is chosen. */
  value: T | '';
  onChange: (value: T) => void;
  options: ReadonlyArray<SelectOption<T>>;
  /** Shown while the value is ''. */
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** 'sm' is the 34px toolbar height. */
  size?: 'sm' | 'md';
  id?: string;
  name?: string;
  className?: string;
  'aria-label'?: string;
}

/** The platform's own select, dressed. For a list worth searching, or with avatars, use Combobox. */
export function Select<T extends string = string>({ value, onChange, options, placeholder, disabled, invalid, size = 'md', id, name, className, 'aria-label': ariaLabel }: SelectProps<T>) {
  const f = useFieldControl({ id, invalid });
  const hasEmptyOption = options.some((o) => o.value === '');
  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        id={f.id}
        name={name}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={f['aria-invalid']}
        aria-describedby={f['aria-describedby']}
        onChange={(e) => onChange(e.target.value as T)}
        className={cn(
          'ctl-focus w-full min-w-0 appearance-none truncate rounded-ctl border bg-white pr-8 pl-2.5 transition-[border-color,box-shadow] duration-150 disabled:bg-bg disabled:text-ink3',
          size === 'sm' ? 'h-[34px] text-sm' : 'h-9 text-base',
          f.invalid ? 'border-action' : 'border-line hover:border-[#dcd5da]',
          value === '' && !hasEmptyOption ? 'text-ink3' : 'text-ink',
        )}
      >
        {!hasEmptyOption && (placeholder !== undefined || value === '') ? (
          <option value="" disabled>
            {placeholder ?? 'Choose'}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon icon={ChevronDown} size={14} strokeWidth={2} className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink3" />
    </div>
  );
}

// ============================================================ checkbox, switch

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  /** Some of a group are ticked: draws a dash instead of a tick. */
  indeterminate?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

export function Checkbox({ checked, onChange, label, indeterminate, disabled, id, className, 'aria-label': ariaLabel }: CheckboxProps) {
  const auto = useId();
  const boxId = id ?? auto;
  const box = (
    <CheckboxPrimitive.Root
      id={boxId}
      checked={indeterminate ? 'indeterminate' : checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={(v) => onChange(v === true)}
      className={cn(
        'ui-press grid size-[18px] flex-none place-items-center rounded-[5px] border-[1.5px] border-[#cfc7cc] bg-white text-white',
        'data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=indeterminate]:border-ink data-[state=indeterminate]:bg-ink disabled:opacity-50',
        !label && className,
      )}
    >
      <CheckboxPrimitive.Indicator>{indeterminate ? <Icon icon={Minus} size={12} strokeWidth={3} /> : <Icon icon={Check} size={12} strokeWidth={3} />}</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
  if (!label) return box;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {box}
      <label htmlFor={boxId} className={cn('cursor-pointer text-base select-none', disabled && 'cursor-not-allowed text-ink3')}>
        {label}
      </label>
    </span>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

export function Switch({ checked, onChange, label, disabled, id, className, 'aria-label': ariaLabel }: SwitchProps) {
  const auto = useId();
  const swId = id ?? auto;
  const sw = (
    <SwitchPrimitive.Root
      id={swId}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={onChange}
      className={cn('relative h-[19px] w-8 flex-none rounded-full bg-[#d9d2d7] transition-colors duration-150 data-[state=checked]:bg-ink disabled:opacity-50', !label && className)}
    >
      <SwitchPrimitive.Thumb className="block size-[15px] translate-x-[2px] rounded-full bg-white shadow-[0_1px_2px_rgb(38_23_35/0.25)] transition-transform duration-150 ease-out data-[state=checked]:translate-x-[15px]" />
    </SwitchPrimitive.Root>
  );
  if (!label) return sw;
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      {sw}
      <label htmlFor={swId} className={cn('cursor-pointer text-base select-none', disabled && 'cursor-not-allowed text-ink3')}>
        {label}
      </label>
    </span>
  );
}

// ============================================================ segmented

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: ReactNode;
  count?: number;
  /** A board's colour, drawn as a small square before the label. */
  dot?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  size?: 'sm' | 'md';
  className?: string;
  'aria-label'?: string;
}

/** Moves focus between the siblings of a roving group on the arrow keys. */
export function rovingKeyDown(e: KeyboardEvent<HTMLElement>, selector: string): void {
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector)).filter((el) => !el.hasAttribute('disabled'));
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0 || items.length === 0) return;
  e.preventDefault();
  let next = i;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % items.length;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
  else if (e.key === 'Home') next = 0;
  else next = items.length - 1;
  items[next].focus();
  items[next].click();
}

/** One of a few, all visible: Today · This week · This month. */
export function Segmented<T extends string = string>({ value, onChange, options, size = 'md', className, 'aria-label': ariaLabel }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]')} className={cn('inline-flex flex-none gap-0.5 rounded-[11px] border border-line bg-white p-[3px]', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={o.disabled}
            onClick={() => !on && onChange(o.value)}
            className={cn(
              'flex items-center gap-[7px] rounded-[8px] whitespace-nowrap transition-colors duration-150 disabled:opacity-45',
              size === 'sm' ? 'h-[26px] px-2.5 text-[11.5px]' : 'h-[30px] px-3 text-base',
              on ? 'bg-ink font-semibold text-white' : 'font-medium text-ink2 hover:bg-line2 hover:text-ink',
            )}
          >
            {o.dot ? <span aria-hidden="true" className="size-2 flex-none rounded-[3px]" style={{ background: o.dot }} /> : null}
            {o.label}
            {o.count != null ? <span className={cn('num rounded-[6px] px-1.5 py-px text-2xs font-semibold', on ? 'bg-white/20 text-white' : 'bg-bg text-ink2')}>{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

// ============================================================ numbers, money, time

function useDraft<V>(value: V, format: (v: V) => string): { text: string; setText: (t: string) => void; focused: RefObject<boolean>; reset: () => void } {
  const [text, setText] = useState(() => format(value));
  const focused = useRef(false);
  // Follow the value from outside, but never rewrite what is being typed.
  useEffect(() => {
    if (!focused.current) setText(format(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return { text, setText, focused, reset: () => setText(format(value)) };
}

/** "1,23,456.5" → 123456.5. Null for nothing or for something that is not a number. */
export function parseNumber(text: string): number | null {
  const t = text.replace(/[,\s]/g, '').replace(/[^\d.\-]/g, '');
  if (t === '' || t === '-' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface NumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'min' | 'max'> {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  /** Decimal places kept. Default 0: whole numbers. */
  decimals?: number;
}

export function NumberInput({ value, onChange, min, max, decimals = 0, onBlur, onFocus, ...rest }: NumberInputProps) {
  const fmt = (v: number | null) => (v == null ? '' : String(v));
  const d = useDraft(value, fmt);
  const clean = (n: number | null): number | null => {
    if (n == null) return null;
    let v = n;
    if (min != null) v = Math.max(min, v);
    if (max != null) v = Math.min(max, v);
    const p = 10 ** decimals;
    return Math.round(v * p) / p;
  };
  return (
    <Input
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
      {...rest}
      value={d.text}
      onFocus={(e) => {
        d.focused.current = true;
        onFocus?.(e);
      }}
      onChange={(e) => {
        d.setText(e.target.value);
        const n = clean(parseNumber(e.target.value));
        if (n !== value) onChange(n);
      }}
      onBlur={(e) => {
        d.focused.current = false;
        const n = clean(parseNumber(d.text));
        if (n !== value) onChange(n);
        d.setText(fmt(n));
        onBlur?.(e);
      }}
      className={cn('num', rest.className)}
    />
  );
}

export interface MoneyInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'left'> {
  value: number | null;
  onChange: (value: number | null) => void;
  currency: Currency;
}

/** An amount in major units, two decimals at most. Shows the currency's sign and groups the digits once you leave the box. */
export function MoneyInput({ value, onChange, currency, onBlur, onFocus, ...rest }: MoneyInputProps) {
  const cur = CURRENCIES[currency];
  const pretty = (v: number | null) => (v == null ? '' : new Intl.NumberFormat(cur.locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(v));
  const d = useDraft(value, pretty);
  const clean = (n: number | null) => (n == null ? null : Math.max(0, round2(n)));
  return (
    <Input
      inputMode="decimal"
      {...rest}
      left={<span className="text-base font-medium text-ink2">{cur.symbol.trim()}</span>}
      value={d.text}
      onFocus={(e) => {
        d.focused.current = true;
        d.setText(value == null ? '' : String(value));
        onFocus?.(e);
      }}
      onChange={(e) => {
        d.setText(e.target.value);
        const n = clean(parseNumber(e.target.value));
        if (n !== value) onChange(n);
      }}
      onBlur={(e) => {
        d.focused.current = false;
        const n = clean(parseNumber(d.text));
        if (n !== value) onChange(n);
        d.setText(pretty(n));
        onBlur?.(e);
      }}
      className={cn('num', rest.className)}
    />
  );
}

/**
 * Minutes from what a person types: "1h 30m", "1h30", "1.5h", "90", "90m", "45 min", "1:30".
 * A bare number is minutes. Null for nothing or for something that is not a duration.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  let m = /^(\d+):([0-5]?\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d+(?:\.\d+)?)$/.exec(t);
  if (m) return Math.round(Number(m[1]));
  m = /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)?)?$/.exec(t);
  if (m && (m[1] != null || m[2] != null)) {
    // "1h 30" reads as one hour thirty; a trailing bare number only counts after hours.
    if (m[1] == null && !/[a-z]/.test(t)) return null;
    return Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
  }
  return null;
}

export interface DurationInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type'> {
  /** Minutes. */
  value: number | null;
  onChange: (minutes: number | null) => void;
  /** Largest value kept, in minutes. */
  max?: number;
}

/** Time as people write it. Shows "1h 30m"; takes "1h 30m", "90", "1.5h". Commits on Enter or on leaving the box. */
export function DurationInput({ value, onChange, max, onBlur, onFocus, onKeyDown, placeholder = '1h 30m', ...rest }: DurationInputProps) {
  const fmt = (v: number | null) => (v == null ? '' : fmtDuration(v));
  const d = useDraft(value, fmt);
  const commit = () => {
    const raw = d.text.trim();
    if (raw === '') {
      if (value !== null) onChange(null);
      d.setText('');
      return;
    }
    let n = parseDuration(raw);
    if (n == null) {
      d.reset(); // not a duration: put back what was there
      return;
    }
    if (max != null) n = Math.min(max, n);
    if (n !== value) onChange(n);
    d.setText(fmt(n));
  };
  return (
    <Input
      {...rest}
      placeholder={placeholder}
      value={d.text}
      onFocus={(e) => {
        d.focused.current = true;
        e.target.select();
        onFocus?.(e);
      }}
      onChange={(e) => d.setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        onKeyDown?.(e);
      }}
      onBlur={(e) => {
        d.focused.current = false;
        commit();
        onBlur?.(e);
      }}
      className={cn('num', rest.className)}
    />
  );
}

export interface TimeInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type'> {
  /** 24-hour "HH:MM", or '' for none. */
  value: string;
  onChange: (value: string) => void;
}

export function TimeInput({ value, onChange, ...rest }: TimeInputProps) {
  return <Input {...rest} type="time" value={value} onChange={(e) => onChange(e.target.value ? e.target.value.slice(0, 5) : '')} className={cn('num', rest.className)} />;
}
