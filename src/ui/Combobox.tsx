import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn, matches } from '@/lib/util';
import type { Tone } from './brand';
import { Avatar, Dot } from './display';
import { useFieldControl } from './fields';
import { Icon, type IconType } from './icons';

export interface ComboOption {
  value: string;
  label: string;
  /** A quieter second line: a role, a company. Searched along with the label. */
  sub?: string;
  /** With `avatar`, the avatar's tone. */
  tone?: Tone | null;
  /** Draw an avatar from the label. */
  avatar?: boolean;
  /** A colour square before the label: a board. */
  dot?: string;
  disabled?: boolean;
  /** At the right of the row: a pill ("Fits", "Over"), a count. */
  right?: ReactNode;
  /** Extra words to match a search against. */
  keywords?: string;
}

interface ComboBase {
  options: ReadonlyArray<ComboOption>;
  placeholder?: string;
  /** A search box above the list. Default: on when there are more than 7 options. */
  searchable?: boolean;
  /** A cross that empties the value. */
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  /** 'field' is a form control (full width, 36px). 'chip' is a toolbar filter (34px): "Owner" → "Owner: Rahul ×". */
  variant?: 'field' | 'chip';
  /** For a chip: its name. For a field: the accessible name when there is no Field around it. */
  label?: string;
  /** An icon before the label of a chip. */
  icon?: IconType;
  /** Draw a row yourself. `selected` and `active` (keyboard highlight) are handled around it. */
  renderOption?: (option: ComboOption, state: { selected: boolean; active: boolean }) => ReactNode;
  /** Shown when the search matches nothing. */
  emptyText?: string;
  align?: 'start' | 'center' | 'end';
  /** Pixels for the list. Default: the trigger's width, at least 220. */
  width?: number;
  id?: string;
  className?: string;
}

export type ComboboxProps =
  | (ComboBase & { multiple?: false; value: string | null | undefined; onChange: (value: string | null) => void })
  | (ComboBase & { multiple: true; value: ReadonlyArray<string>; onChange: (value: string[]) => void });

/**
 * A list to pick from, with search and the keyboard: ↑ ↓ to move, Enter to choose, Esc to close.
 * Single: `value` is a string or null, and `onChange` gives a string, or null when cleared.
 * `multiple`: `value` and `onChange` are string arrays, and the list stays open while you tick.
 */
export function Combobox(props: ComboboxProps) {
  const { options, placeholder = 'Choose', clearable, disabled, variant = 'field', label, icon, renderOption, emptyText = 'Nothing matches', align = 'start', width, className } = props;
  const f = useFieldControl({ id: props.id, invalid: props.invalid });
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchable = props.searchable ?? options.length > 7;

  const selected: string[] = props.multiple ? [...props.value] : props.value ? [props.value] : [];
  const chosen = selected.map((v) => options.find((o) => o.value === v)).filter((o): o is ComboOption => !!o);
  const filtered = useMemo(() => (q ? options.filter((o) => matches(o.label, q) || matches(o.sub, q) || matches(o.keywords, q)) : options), [options, q]);

  const firstUsable = (from: number, step: 1 | -1): number => {
    if (filtered.length === 0) return 0;
    let i = from;
    for (let n = 0; n < filtered.length; n++) {
      const idx = ((i % filtered.length) + filtered.length) % filtered.length;
      if (!filtered[idx].disabled) return idx;
      i += step;
    }
    return 0;
  };

  // Opening starts the highlight on the current choice; searching sends it back to the top.
  useEffect(() => {
    if (!open) return;
    setQ('');
    const at = options.findIndex((o) => o.value === selected[0] && !o.disabled);
    setActive(at >= 0 ? at : firstUsable(0, 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const pick = (o: ComboOption) => {
    if (o.disabled) return;
    if (props.multiple) {
      const has = props.value.includes(o.value);
      props.onChange(has ? props.value.filter((v) => v !== o.value) : [...props.value, o.value]);
    } else {
      if (o.value !== props.value) props.onChange(o.value);
      setOpen(false);
    }
  };
  const clear = () => {
    if (props.multiple) props.onChange([]);
    else props.onChange(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => firstUsable(a + 1, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => firstUsable(a - 1, -1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(firstUsable(0, 1));
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(firstUsable(filtered.length - 1, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = filtered[active];
      if (o) pick(o);
    } else if (e.key === ' ' && !searchable) {
      e.preventDefault();
      const o = filtered[active];
      if (o) pick(o);
    }
  };

  const hasValue = chosen.length > 0;
  const summary = chosen.length === 0 ? '' : chosen.length <= 2 ? chosen.map((o) => o.label).join(', ') : `${chosen.length} selected`;
  const one = !props.multiple && chosen.length === 1 ? chosen[0] : null;
  const showClear = !!clearable && hasValue && !disabled;

  const chevron = <Icon icon={ChevronDown} size={14} strokeWidth={2} className="flex-none text-ink3" />;
  const clearButton = showClear ? (
    <button
      type="button"
      aria-label={label ? `Clear ${label}` : 'Clear'}
      onClick={(e) => {
        e.stopPropagation();
        clear();
      }}
      className="grid size-6 flex-none place-items-center rounded-[6px] text-ink3 hover:bg-line2 hover:text-ink"
    >
      <Icon icon={X} size={13} strokeWidth={2} />
    </button>
  ) : null;

  const trigger =
    variant === 'chip' ? (
      <PopoverPrimitive.Anchor asChild>
        <span
          data-state={open ? 'open' : 'closed'}
          className={cn(
            'ctl-focus inline-flex h-[34px] max-w-[280px] flex-none items-center rounded-ctl border text-sm whitespace-nowrap transition-[border-color,box-shadow,background-color] duration-150',
            hasValue ? 'border-soft-line bg-soft-wash' : 'border-line bg-white hover:bg-bg',
            disabled && 'opacity-50',
            className,
          )}
        >
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              id={f.id}
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-haspopup="listbox"
              aria-label={label ? (hasValue ? `${label}: ${summary}` : label) : undefined}
              disabled={disabled}
              className={cn('flex h-full min-w-0 items-center gap-1.5 rounded-ctl pl-2.5 text-ink2 outline-none', showClear ? 'pr-1' : 'pr-2.5')}
            >
              {icon ? <Icon icon={icon} size={14} /> : null}
              {hasValue ? (
                <>
                  {label ? <span className="flex-none">{label}:</span> : null}
                  <b className="truncate font-semibold text-ink">{summary}</b>
                </>
              ) : (
                <>
                  <span className="truncate">{label ?? placeholder}</span>
                  {chevron}
                </>
              )}
            </button>
          </PopoverPrimitive.Trigger>
          {showClear ? <span className="pr-1">{clearButton}</span> : null}
        </span>
      </PopoverPrimitive.Anchor>
    ) : (
      <PopoverPrimitive.Anchor asChild>
        <span
          data-state={open ? 'open' : 'closed'}
          className={cn(
            'ctl-focus flex h-9 w-full min-w-0 items-center rounded-ctl border bg-white text-base transition-[border-color,box-shadow] duration-150',
            f.invalid ? 'border-action' : 'border-line hover:border-[#dcd5da]',
            disabled && 'bg-bg text-ink3',
            className,
          )}
        >
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              id={f.id}
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-haspopup="listbox"
              aria-label={f.id ? undefined : label}
              aria-invalid={f['aria-invalid']}
              aria-describedby={f['aria-describedby']}
              disabled={disabled}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-ctl pr-2 pl-2.5 text-left outline-none"
            >
              {one?.avatar ? <Avatar name={one.label} tone={one.tone} size="xs" title="" /> : null}
              {one?.dot ? <Dot color={one.dot} /> : null}
              <span className={cn('min-w-0 flex-1 truncate', hasValue ? 'text-ink' : 'text-ink3')}>{hasValue ? summary : placeholder}</span>
              {showClear ? null : chevron}
            </button>
          </PopoverPrimitive.Trigger>
          {showClear ? (
            <span className="flex flex-none items-center gap-0.5 pr-1.5">
              {clearButton}
              {chevron}
            </span>
          ) : null}
        </span>
      </PopoverPrimitive.Anchor>
    );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(o) => !disabled && setOpen(o)}>
      {trigger}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align={align}
          sideOffset={6}
          collisionPadding={12}
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (searchable ? searchRef.current : listRef.current)?.focus();
          }}
          style={{ width: width ?? 'max(var(--radix-popover-trigger-width), 220px)' }}
          className="ui-pop no-print z-[60] flex max-h-[min(360px,var(--radix-popover-content-available-height))] flex-col overflow-hidden rounded-pop border border-line bg-white shadow-fly"
        >
          {searchable ? (
            <div className="flex flex-none items-center gap-2 border-b border-line px-3">
              <Icon icon={Search} size={14} className="text-ink3" />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setActive(0);
                }}
                placeholder="Search"
                aria-label={label ? `Search ${label}` : 'Search'}
                aria-controls={listId}
                aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
                className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none"
              />
            </div>
          ) : null}
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-multiselectable={props.multiple || undefined}
            aria-activedescendant={!searchable && filtered[active] ? `${listId}-${active}` : undefined}
            className="min-h-0 flex-1 overflow-y-auto p-1.5 outline-none"
          >
            {filtered.length === 0 ? <div className="px-2.5 py-4 text-center text-sm text-ink3">{emptyText}</div> : null}
            {filtered.map((o, i) => {
              const isSel = selected.includes(o.value);
              const isActive = i === active;
              return (
                <div
                  key={o.value}
                  id={`${listId}-${i}`}
                  role="option"
                  data-index={i}
                  aria-selected={isSel}
                  aria-disabled={o.disabled || undefined}
                  onMouseMove={() => !o.disabled && active !== i && setActive(i)}
                  onClick={() => pick(o)}
                  className={cn('flex min-h-8 cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-base select-none', isActive && !o.disabled && 'bg-bg', o.disabled && 'cursor-not-allowed opacity-45')}
                >
                  {renderOption ? (
                    <span className="min-w-0 flex-1">{renderOption(o, { selected: isSel, active: isActive })}</span>
                  ) : (
                    <>
                      {o.avatar ? <Avatar name={o.label} tone={o.tone} size={o.sub ? 'md' : 'sm'} title="" /> : null}
                      {o.dot ? <Dot color={o.dot} /> : null}
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate', isSel ? 'font-semibold' : 'font-medium')}>{o.label}</span>
                        {o.sub ? <span className="block truncate text-xs text-ink3">{o.sub}</span> : null}
                      </span>
                      {o.right ? <span className="flex flex-none items-center">{o.right}</span> : null}
                    </>
                  )}
                  <span className="grid w-4 flex-none place-items-center text-ink">{isSel ? <Icon icon={Check} size={14} strokeWidth={2.4} /> : null}</span>
                </div>
              );
            })}
          </div>
          {props.multiple && selected.length > 0 ? (
            <div className="flex flex-none items-center justify-between border-t border-line px-3 py-2 text-xs text-ink2">
              <span className="num">{selected.length} selected</span>
              <button type="button" onClick={clear} className="rounded-[4px] font-semibold text-ink underline-offset-2 hover:underline">
                Clear
              </button>
            </div>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
