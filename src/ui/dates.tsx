import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, X } from 'lucide-react';
import {
  MONTHS,
  MONTHS_SHORT,
  WEEKDAYS,
  addDays,
  addMonths,
  addMonthsToDate,
  endOfWeek,
  fmtDate,
  fmtDayMonth,
  fmtMonth,
  fmtRange,
  monthKey,
  monthStart,
  parts,
  presetRange,
  startOfWeek,
  weekday,
  type ISODate,
  type MonthKey,
  type RangePreset,
} from '@/lib/dates';
import { cn } from '@/lib/util';
import { useToday } from './context';
import { useFieldControl } from './fields';
import { Icon } from './icons';

const POP = 'ui-pop no-print z-[60] rounded-card border border-line bg-white shadow-pop';
const NAV_BTN = 'ui-press grid size-7 flex-none place-items-center rounded-[8px] text-ink2 hover:bg-line2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent';

function longDate(d: ISODate): string {
  const p = parts(d);
  return `${WEEKDAYS[weekday(d)]} ${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

// ============================================================ the month grid

interface GridProps {
  month: MonthKey;
  onMonth: (m: MonthKey) => void;
  today: ISODate;
  /** A single chosen day. */
  selected?: ISODate | '';
  /** A chosen span, both ends included. */
  range?: { from: ISODate; to: ISODate } | null;
  onPick: (d: ISODate) => void;
  min?: ISODate;
  max?: ISODate;
  /** Focus the grid's current day when it mounts (the popover has just opened). */
  autoFocus?: boolean;
}

/** One month, Monday first. Arrow keys walk the days; PageUp and PageDown turn the month. */
function MonthGrid({ month, onMonth, today, selected, range, onPick, min, max, autoFocus }: GridProps) {
  const first = monthStart(month);
  const start = startOfWeek(first);
  const days: ISODate[] = [];
  for (let i = 0; i < 42; i++) days.push(addDays(start, i));
  const inMonth = (d: ISODate) => monthKey(d) === month;
  const preferred = selected && inMonth(selected) ? selected : range && inMonth(range.from) ? range.from : inMonth(today) ? today : first;
  const [cursor, setCursor] = useState<ISODate>(preferred);
  const gridRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(!!autoFocus);
  const blocked = (d: ISODate) => (min != null && d < min) || (max != null && d > max);

  // Turning the month by its buttons keeps the cursor inside the month on show.
  useEffect(() => {
    if (!inMonth(cursor)) setCursor(preferred);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${cursor}"]`)?.focus();
  });

  const go = (d: ISODate) => {
    if (blocked(d)) return;
    moveFocus.current = true;
    setCursor(d);
    if (!inMonth(d)) onMonth(monthKey(d));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = e.key;
    let next: ISODate | null = null;
    if (k === 'ArrowLeft') next = addDays(cursor, -1);
    else if (k === 'ArrowRight') next = addDays(cursor, 1);
    else if (k === 'ArrowUp') next = addDays(cursor, -7);
    else if (k === 'ArrowDown') next = addDays(cursor, 7);
    else if (k === 'Home') next = startOfWeek(cursor);
    else if (k === 'End') next = endOfWeek(cursor);
    else if (k === 'PageUp') next = addMonthsToDate(cursor, -1);
    else if (k === 'PageDown') next = addMonthsToDate(cursor, 1);
    if (next) {
      e.preventDefault();
      go(next);
    }
  };

  return (
    <div className="w-[252px] select-none">
      <div className="mb-2 flex items-center gap-0.5">
        {/* A year at a time, for a date a long way off: a founding day, a date of birth. */}
        <button type="button" aria-label="Previous year" className={NAV_BTN} onClick={() => onMonth(addMonths(month, -12))}>
          <Icon icon={ChevronsLeft} size={15} strokeWidth={2} />
        </button>
        <button type="button" aria-label="Previous month" className={NAV_BTN} onClick={() => onMonth(addMonths(month, -1))}>
          <Icon icon={ChevronLeft} size={15} strokeWidth={2} />
        </button>
        <div aria-live="polite" className="flex-1 text-center text-base font-semibold">
          {fmtMonth(month)}
        </div>
        <button type="button" aria-label="Next month" className={NAV_BTN} onClick={() => onMonth(addMonths(month, 1))}>
          <Icon icon={ChevronRight} size={15} strokeWidth={2} />
        </button>
        <button type="button" aria-label="Next year" className={NAV_BTN} onClick={() => onMonth(addMonths(month, 12))}>
          <Icon icon={ChevronsRight} size={15} strokeWidth={2} />
        </button>
      </div>
      <div aria-hidden="true" className="grid grid-cols-7 text-center text-2xs font-semibold text-ink3">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div ref={gridRef} role="grid" aria-label={fmtMonth(month)} onKeyDown={onKeyDown} className="grid grid-cols-7 gap-y-0.5">
        {days.map((d) => {
          const out = !inMonth(d);
          const isSel = selected === d || (!!range && (d === range.from || d === range.to));
          const inRange = !!range && d > range.from && d < range.to;
          const isToday = d === today;
          return (
            <button
              key={d}
              type="button"
              data-date={d}
              tabIndex={d === cursor ? 0 : -1}
              disabled={blocked(d)}
              aria-label={longDate(d) + (isToday ? ', today' : '')}
              aria-pressed={isSel}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => {
                setCursor(d);
                onPick(d);
              }}
              className={cn(
                'num relative mx-auto grid size-8 place-items-center rounded-[9px] text-base transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-30',
                isSel ? 'bg-ink font-semibold text-white' : inRange ? 'bg-here-tint text-ink' : isToday ? 'bg-focus-tint font-semibold text-focus' : out ? 'text-ink3 hover:bg-line2' : 'font-medium text-ink hover:bg-line2',
              )}
            >
              {parts(d).d}
              {isToday ? <span aria-hidden="true" className={cn('absolute bottom-[3px] size-1 rounded-full', isSel ? 'bg-white' : 'bg-focus')} /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================ a date

export interface DateInputProps {
  /** '' for no date. */
  value: ISODate | '';
  onChange: (value: ISODate | '') => void;
  min?: ISODate;
  max?: ISODate;
  placeholder?: string;
  /** A cross that empties it. */
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  /** 'field' is a form control; 'chip' is a 34px toolbar filter with a `label`. */
  variant?: 'field' | 'chip';
  label?: string;
  /** The day to mark as today. Default: the KitProvider's today. */
  today?: ISODate;
  id?: string;
  className?: string;
}

export function DateInput({ value, onChange, min, max, placeholder = 'Pick a date', clearable, disabled, invalid, variant = 'field', label, today: todayProp, id, className }: DateInputProps) {
  const today = useToday(todayProp);
  const f = useFieldControl({ id, invalid });
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<MonthKey>(monthKey(value || today));
  useEffect(() => {
    if (open) setMonth(monthKey(value || today));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const showClear = !!clearable && !!value && !disabled;
  const todayAllowed = !(min != null && today < min) && !(max != null && today > max);
  const chip = variant === 'chip';
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(o) => !disabled && setOpen(o)}>
      <PopoverPrimitive.Anchor asChild>
        <span
          data-state={open ? 'open' : 'closed'}
          className={cn(
            'ctl-focus items-center rounded-ctl border transition-[border-color,box-shadow] duration-150',
            chip ? 'inline-flex h-[34px] flex-none text-sm' : 'flex h-9 w-full min-w-0 text-base',
            chip && value ? 'border-soft-line bg-soft-wash' : 'bg-white',
            f.invalid ? 'border-action' : chip && value ? '' : 'border-line hover:border-[#dcd5da]',
            disabled && 'bg-bg text-ink3',
            className,
          )}
        >
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              id={f.id}
              disabled={disabled}
              aria-label={f.id && !chip ? undefined : `${label ?? 'Date'}${value ? `: ${fmtDate(value)}` : ''}`}
              aria-invalid={f['aria-invalid']}
              aria-describedby={f['aria-describedby']}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-ctl pr-2 pl-2.5 text-left outline-none"
            >
              <Icon icon={Calendar} size={15} className="text-ink3" />
              {chip && label ? <span className="flex-none text-ink2">{label}{value ? ':' : ''}</span> : null}
              {chip && !value ? null : <span className={cn('num min-w-0 flex-1 truncate', value ? (chip ? 'font-semibold text-ink' : 'text-ink') : 'text-ink3')}>{value ? (chip && value.slice(0, 4) === today.slice(0, 4) ? fmtDayMonth(value) : fmtDate(value)) : placeholder}</span>}
            </button>
          </PopoverPrimitive.Trigger>
          {showClear ? (
            <button type="button" aria-label={`Clear ${label ?? 'date'}`} onClick={() => onChange('')} className="mr-1.5 grid size-6 flex-none place-items-center rounded-[6px] text-ink3 hover:bg-line2 hover:text-ink">
              <Icon icon={X} size={13} strokeWidth={2} />
            </button>
          ) : null}
        </span>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        {/* The grid takes the keyboard itself, on the chosen day or today. */}
        <PopoverPrimitive.Content align="start" sideOffset={6} collisionPadding={12} onOpenAutoFocus={(e) => e.preventDefault()} className={cn(POP, 'p-3.5')}>
          <MonthGrid
            month={month}
            onMonth={setMonth}
            today={today}
            selected={value}
            min={min}
            max={max}
            autoFocus
            onPick={(d) => {
              onChange(d);
              setOpen(false);
            }}
          />
          <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2.5">
            <button
              type="button"
              disabled={!todayAllowed}
              onClick={() => {
                onChange(today);
                setOpen(false);
              }}
              className="rounded-[4px] text-sm font-semibold text-ink underline-offset-2 hover:underline disabled:opacity-40"
            >
              Today
            </button>
            {clearable && value ? (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="rounded-[4px] text-sm font-medium text-ink2 underline-offset-2 hover:underline"
              >
                Clear
              </button>
            ) : null}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

// ============================================================ a month

export interface MonthPickerProps {
  value: MonthKey;
  onChange: (value: MonthKey) => void;
  min?: MonthKey;
  max?: MonthKey;
  /** Decides which month is "this month". Default: the KitProvider's today. */
  today?: ISODate;
  /** Show a "This month" button beside the stepper whenever another month is on show. Default true. */
  jump?: boolean;
  className?: string;
}

/** ‹ November 2026 › — step a month at a time, or open the name to jump anywhere. */
export function MonthPicker({ value, onChange, min, max, today: todayProp, jump = true, className }: MonthPickerProps) {
  const today = useToday(todayProp);
  const current = monthKey(today);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(value.slice(0, 4)));
  useEffect(() => {
    if (open) setYear(Number(value.slice(0, 4)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const blocked = (m: MonthKey) => (min != null && m < min) || (max != null && m > max);
  const prev = addMonths(value, -1);
  const next = addMonths(value, 1);
  return (
    <span className={cn('inline-flex flex-none items-center gap-2', className)}>
      <span className="inline-flex h-[38px] items-center gap-0.5 rounded-[11px] border border-line bg-white p-[3px]">
        <button type="button" aria-label="Previous month" disabled={blocked(prev)} onClick={() => onChange(prev)} className={cn(NAV_BTN, 'size-[30px]')}>
          <Icon icon={ChevronLeft} size={15} strokeWidth={2} />
        </button>
        <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
          <PopoverPrimitive.Trigger asChild>
            <button type="button" aria-label={`Month: ${fmtMonth(value)}. Choose another`} className="flex h-[30px] min-w-[132px] items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-base font-semibold hover:bg-line2">
              {fmtMonth(value)}
              <Icon icon={ChevronDown} size={13} strokeWidth={2} className="text-ink3" />
            </button>
          </PopoverPrimitive.Trigger>
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content align="center" sideOffset={8} collisionPadding={12} className={cn(POP, 'w-[248px] p-3.5')}>
              <div className="mb-2 flex items-center gap-1">
                <button type="button" aria-label="Previous year" className={NAV_BTN} onClick={() => setYear((y) => y - 1)}>
                  <Icon icon={ChevronLeft} size={15} strokeWidth={2} />
                </button>
                <div aria-live="polite" className="num flex-1 text-center text-base font-semibold">
                  {year}
                </div>
                <button type="button" aria-label="Next year" className={NAV_BTN} onClick={() => setYear((y) => y + 1)}>
                  <Icon icon={ChevronRight} size={15} strokeWidth={2} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {MONTHS_SHORT.map((name, i) => {
                  const m: MonthKey = `${year}-${String(i + 1).padStart(2, '0')}`;
                  const isSel = m === value;
                  const isNow = m === current;
                  return (
                    <button
                      key={m}
                      type="button"
                      data-month={m}
                      disabled={blocked(m)}
                      aria-label={fmtMonth(m) + (isNow ? ', this month' : '')}
                      aria-pressed={isSel}
                      onClick={() => {
                        onChange(m);
                        setOpen(false);
                      }}
                      className={cn(
                        'relative h-9 rounded-[9px] text-base transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-30',
                        isSel ? 'bg-ink font-semibold text-white' : isNow ? 'bg-focus-tint font-semibold text-focus' : 'font-medium text-ink hover:bg-line2',
                      )}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2.5 border-t border-line pt-2.5">
                <button
                  type="button"
                  disabled={blocked(current)}
                  onClick={() => {
                    onChange(current);
                    setOpen(false);
                  }}
                  className="rounded-[4px] text-sm font-semibold text-ink underline-offset-2 hover:underline disabled:opacity-40"
                >
                  This month
                </button>
              </div>
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
        <button type="button" aria-label="Next month" disabled={blocked(next)} onClick={() => onChange(next)} className={cn(NAV_BTN, 'size-[30px]')}>
          <Icon icon={ChevronRight} size={15} strokeWidth={2} />
        </button>
      </span>
      {jump && value !== current && !blocked(current) ? (
        <button type="button" onClick={() => onChange(current)} className="ui-press h-7 flex-none rounded-[8px] bg-focus-tint px-2.5 text-[11.5px] font-semibold text-focus">
          This month
        </button>
      ) : null}
    </span>
  );
}

// ============================================================ a range

export interface RangeValue {
  from: ISODate;
  to: ISODate;
  /** Set when the range was chosen by name, so it can keep moving with today. */
  preset?: RangePreset;
}

export const PRESET_LABEL: Record<RangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  tomorrow: 'Tomorrow',
  this_week: 'This week',
  last_week: 'Last week',
  this_month: 'This month',
  last_month: 'Last month',
  next_month: 'Next month',
  last_30: 'Last 30 days',
  last_3_months: 'Last 3 months',
  last_6_months: 'Last 6 months',
  this_year: 'This year',
};

const DEFAULT_PRESETS: RangePreset[] = ['today', 'this_week', 'this_month', 'last_month', 'last_30', 'this_year'];

/** What a range is called: its preset's name, else its dates. */
export function rangeLabel(v: RangeValue): string {
  return v.preset ? PRESET_LABEL[v.preset] : fmtRange(v);
}

export interface DateRangePickerProps {
  value: RangeValue;
  onChange: (value: RangeValue) => void;
  /** Which named ranges to offer. */
  presets?: RangePreset[];
  /** Before the value on the button: "Created". */
  label?: string;
  min?: ISODate;
  max?: ISODate;
  today?: ISODate;
  align?: 'start' | 'center' | 'end';
  className?: string;
}

/** A named range (This month, Last 30 days) or any two days picked from the calendar. */
export function DateRangePicker({ value, onChange, presets = DEFAULT_PRESETS, label, min, max, today: todayProp, align = 'start', className }: DateRangePickerProps) {
  const today = useToday(todayProp);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<MonthKey>(monthKey(value.from));
  /** The first day of a custom range, waiting for its second. */
  const [draft, setDraft] = useState<ISODate | null>(null);
  useEffect(() => {
    if (open) {
      setMonth(monthKey(value.from));
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const text = rangeLabel(value);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={`${label ?? 'Dates'}: ${text}`}
          className={cn('ctl-focus inline-flex h-[34px] flex-none items-center gap-1.5 rounded-ctl border border-line bg-white px-2.5 text-sm whitespace-nowrap transition-[border-color,box-shadow] duration-150 hover:bg-bg', className)}
        >
          <Icon icon={Calendar} size={14} className="text-ink3" />
          {label ? <span className="text-ink2">{label}:</span> : null}
          <b className="num font-semibold text-ink">{text}</b>
          <Icon icon={ChevronDown} size={14} strokeWidth={2} className="text-ink3" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align={align} sideOffset={6} collisionPadding={12} className={cn(POP, 'flex p-0')}>
          <div className="flex w-[148px] flex-none flex-col gap-0.5 border-r border-line p-2">
            {presets.map((p) => {
              const on = value.preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onChange({ ...presetRange(p, today), preset: p });
                    setOpen(false);
                  }}
                  className={cn('flex h-8 items-center rounded-[8px] px-2.5 text-left text-base', on ? 'bg-ink font-semibold text-white' : 'font-medium text-ink2 hover:bg-line2 hover:text-ink')}
                >
                  {PRESET_LABEL[p]}
                </button>
              );
            })}
          </div>
          <div className="p-3.5">
            <MonthGrid
              month={month}
              onMonth={setMonth}
              today={today}
              min={min}
              max={max}
              selected={draft ?? ''}
              range={draft ? null : { from: value.from, to: value.to }}
              onPick={(d) => {
                if (!draft) {
                  setDraft(d);
                  return;
                }
                const from = d < draft ? d : draft;
                const to = d < draft ? draft : d;
                onChange({ from, to });
                setOpen(false);
              }}
            />
            <div aria-live="polite" className="mt-2.5 border-t border-line pt-2.5 text-xs text-ink2">
              {draft ? `From ${fmtDate(draft)} — now pick the last day` : 'Pick a first day and a last day'}
            </div>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
