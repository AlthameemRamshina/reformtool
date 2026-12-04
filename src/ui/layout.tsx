import { useId, useLayoutEffect, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Plus, X } from 'lucide-react';
import { cn } from '@/lib/util';
import { rovingKeyDown } from './fields';
import { Icon, type IconType } from './icons';
import { isRowClick } from './Table';

// ============================================================ tabs

export interface TabItem<T extends string = string> {
  value: T;
  label: ReactNode;
  count?: number;
  icon?: IconType;
  disabled?: boolean;
}

export interface TabsProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  tabs: ReadonlyArray<TabItem<T>>;
  className?: string;
  'aria-label'?: string;
}

/** Underlined tabs for the sections of one thing: a client's Overview · Deliverables · Billing. */
export function Tabs<T extends string = string>({ value, onChange, tabs, className, 'aria-label': ariaLabel }: TabsProps<T>) {
  return (
    <div role="tablist" aria-label={ariaLabel} onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]')} className={cn('flex flex-none items-end gap-5 border-b border-line', className)}>
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            disabled={t.disabled}
            onClick={() => !on && onChange(t.value)}
            className={cn(
              'relative -mb-px flex h-10 items-center gap-[7px] border-b-2 text-base whitespace-nowrap transition-colors duration-150 disabled:opacity-45',
              on ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-ink2 hover:text-ink',
            )}
          >
            {t.icon ? <Icon icon={t.icon} size={15} /> : null}
            {t.label}
            {t.count != null ? <span className={cn('num rounded-[6px] px-1.5 py-px text-2xs font-semibold', on ? 'bg-ink text-white' : 'bg-line2 text-ink2')}>{t.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

// ============================================================ page header

/*
 * In the concept the page's title sits in the top bar, on the same row as the search box,
 * the page's primary button and the bell. The shell owns that bar; a page owns its title.
 * So the shell places two slots, and PageHeader sends its parts into them:
 *
 *   <PageHeaderSlot part="title" /> ……… search ……… <PageHeaderSlot part="actions" /> bell
 *
 * With no slots on the page (a public page, a test) PageHeader draws itself in place.
 */
type Part = 'title' | 'actions';
const slots: Record<Part, HTMLElement | null> = { title: null, actions: null };
const listeners = new Set<() => void>();
function setSlot(part: Part, el: HTMLElement | null) {
  if (slots[part] === el) return;
  slots[part] = el;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function useSlot(part: Part): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slots[part],
    () => null,
  );
}

/** Placed by the shell in its top bar. One of each part per page. */
export function PageHeaderSlot({ part, className }: { part: Part; className?: string }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  // Before paint, so a page that mounts with the shell never flashes its title in the wrong place.
  useLayoutEffect(() => {
    setSlot(part, el);
    return () => {
      if (slots[part] === el) setSlot(part, null);
    };
  }, [part, el]);
  return <div ref={setEl} data-page-header={part} className={cn(part === 'title' ? 'min-w-0' : 'flex flex-none items-center gap-2', className)} />;
}

export interface PageHeaderProps {
  title: ReactNode;
  /** The quiet line under the title: "248 leads · 86 new this month". */
  sub?: ReactNode;
  /** The page's buttons. The first primary one is the page's one action. */
  actions?: ReactNode;
  /** Under the header, in the page: tabs, a toolbar. */
  children?: ReactNode;
  className?: string;
}

export function PageHeader({ title, sub, actions, children, className }: PageHeaderProps) {
  const titleSlot = useSlot('title');
  const actionsSlot = useSlot('actions');
  const titleNode = (
    <div className="min-w-0">
      <h1 className="truncate text-xl font-semibold tracking-[-0.015em]">{title}</h1>
      {sub ? <div className="truncate text-sm text-ink3">{sub}</div> : null}
    </div>
  );
  const inline = !titleSlot || (!!actions && !actionsSlot);
  return (
    <>
      {titleSlot ? createPortal(titleNode, titleSlot) : null}
      {actions && actionsSlot ? createPortal(actions, actionsSlot) : null}
      {inline ? (
        <div className={cn('flex flex-none items-center gap-3', className)}>
          {titleSlot ? null : titleNode}
          {actions && !actionsSlot ? <div className="ml-auto flex flex-none items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </>
  );
}

// ============================================================ toolbar

/** The row of filters above a list. Wraps when it runs out of room. */
export function Toolbar({ className, children, ...rest }: ComponentProps<'div'>) {
  return (
    <div {...rest} className={cn('flex flex-none flex-wrap items-center gap-2', className)}>
      {children}
    </div>
  );
}

/** Pushes what follows to the far end of a Toolbar or any flex row. */
export function Spacer() {
  return <span aria-hidden="true" className="flex-1" />;
}

export interface FilterChipProps {
  label: string;
  /** The chosen value. With one, the chip reads "Label: Value" and is drawn as active. */
  value?: ReactNode;
  /** Shows a cross that takes the filter off. */
  onClear?: () => void;
  /** Force the active look without a value. */
  active?: boolean;
  onClick?: () => void;
  icon?: IconType;
  /** A dashed outline: "+ Filter". */
  dashed?: boolean;
  /** A chevron, for a chip that opens a list. */
  chevron?: boolean;
  disabled?: boolean;
  className?: string;
}

/** A filter as a chip. For a chip that opens a list of options, Combobox `variant="chip"` does all of this. */
export function FilterChip({ label, value, onClear, active, onClick, icon, dashed, chevron, disabled, className }: FilterChipProps) {
  const on = active ?? (value != null && value !== '');
  const hasValue = value != null && value !== '';
  return (
    <span
      className={cn(
        'ctl-focus inline-flex h-[34px] max-w-[300px] flex-none items-center rounded-ctl border text-sm whitespace-nowrap transition-[border-color,box-shadow,background-color] duration-150',
        on ? 'border-soft-line bg-soft-wash' : dashed ? 'border-dashed border-[#d9d2d7] bg-white hover:bg-bg' : 'border-line bg-white hover:bg-bg',
        disabled && 'opacity-50',
        className,
      )}
    >
      <button type="button" disabled={disabled || !onClick} onClick={onClick} className={cn('flex h-full min-w-0 items-center gap-1.5 rounded-ctl pl-2.5 outline-none disabled:cursor-default', onClear && hasValue ? 'pr-1' : 'pr-2.5', dashed && !on ? 'text-ink3' : 'text-ink2')}>
        {icon ? <Icon icon={icon} size={14} /> : dashed ? <Icon icon={Plus} size={13} strokeWidth={2} /> : null}
        <span className="flex-none">
          {label}
          {hasValue ? ':' : ''}
        </span>
        {hasValue ? <b className="truncate font-semibold text-ink">{value}</b> : null}
        {chevron && !hasValue ? <Icon icon={ChevronDown} size={14} strokeWidth={2} className="text-ink3" /> : null}
      </button>
      {onClear && hasValue ? (
        <button type="button" aria-label={`Clear ${label}`} disabled={disabled} onClick={onClear} className="mr-1 grid size-6 flex-none place-items-center rounded-[6px] text-ink3 hover:bg-white hover:text-ink">
          <Icon icon={X} size={13} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
}

// ============================================================ grouping

/** The small-caps label above a group of fields or rows. */
export function SectionLabel({ className, children, action }: { className?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <h4 className="h-sec">{children}</h4>
      {action ? <span className="ml-auto flex items-center gap-2">{action}</span> : null}
    </div>
  );
}

export interface CollapsibleProps {
  title: ReactNode;
  /** Beside the title: a count, a pill. */
  right?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}

/** A heading that folds what is under it. Opens and closes at once: it is used too often to animate. */
export function Collapsible({ title, right, defaultOpen = true, open, onOpenChange, className, children }: CollapsibleProps) {
  const [inner, setInner] = useState(defaultOpen);
  const isOpen = open ?? inner;
  const id = useId();
  const toggle = () => {
    if (open === undefined) setInner(!isOpen);
    onOpenChange?.(!isOpen);
  };
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={toggle} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] py-1 text-left">
          <Icon icon={ChevronRight} size={14} strokeWidth={2} className={cn('text-ink3 transition-transform duration-150 ease-out', isOpen && 'rotate-90')} />
          <span className="h-sec truncate">{title}</span>
        </button>
        {right ? <span className="flex flex-none items-center gap-2">{right}</span> : null}
      </div>
      <div id={id} hidden={!isOpen} className="pt-2">
        {isOpen ? children : null}
      </div>
    </div>
  );
}

/** The grey band that names a group of rows in a list: OVERDUE · 3. `tone="bad"` for the late group. */
export function GroupHeader({ tone, count, action, className, children }: { tone?: 'bad'; count?: number; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex h-[34px] flex-none items-center gap-2 border-b border-line2 px-[18px] text-xs font-semibold tracking-[0.06em] uppercase', tone === 'bad' ? 'bg-action-tint text-action-ink' : 'bg-[#fbfafb] text-ink3', className)}>
      <span className="truncate">{children}</span>
      {count != null ? <span className={cn('num tracking-normal', tone === 'bad' ? '' : 'text-ink2')}>{count}</span> : null}
      {action ? <span className="ml-auto flex items-center gap-2 tracking-normal normal-case">{action}</span> : null}
    </div>
  );
}

export interface ListRowProps extends Omit<ComponentProps<'div'>, 'onClick'> {
  onClick?: () => void;
  /** Dimmed and struck through: finished. */
  done?: boolean;
  selected?: boolean;
}

/** A 56px row of a list that is not a table: a task in My work, a follow-up. */
export function ListRow({ onClick, done, selected, className, children, ...rest }: ListRowProps) {
  return (
    <div
      {...rest}
      role={onClick ? 'button' : rest.role}
      tabIndex={onClick ? 0 : rest.tabIndex}
      onClick={onClick ? (e) => isRowClick(e) && onClick() : undefined}
      onKeyDown={(e) => {
        rest.onKeyDown?.(e);
        if (onClick && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn('flex min-h-14 min-w-0 items-center gap-3 border-b border-line2 px-[18px] last:border-b-0', onClick && 'cursor-pointer hover:bg-[#fbfafb]', selected && 'bg-here-wash hover:bg-here-wash', done && 'opacity-55', className)}
    >
      {children}
    </div>
  );
}

// ============================================================ checklist

export function Checklist({ className, children }: { className?: string; children: ReactNode }) {
  return <ul className={cn('flex flex-col', className)}>{children}</ul>;
}

export interface ChecklistItemProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  /** Shows a cross on hover and focus that removes the item. */
  onRemove?: () => void;
  disabled?: boolean;
  className?: string;
}

/** One line of a checklist: a round tick, the text, struck through when done. */
export function ChecklistItem({ checked, onChange, label, onRemove, disabled, className }: ChecklistItemProps) {
  return (
    <li className={cn('group flex min-h-9 items-center gap-2.5', className)}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('ui-press grid size-5 flex-none place-items-center rounded-full border-[1.5px] text-white disabled:opacity-50', checked ? 'border-green bg-green' : 'border-[#cfc7cc] bg-white hover:border-ink2')}
      >
        {checked ? <Icon icon={Check} size={12} strokeWidth={3} /> : null}
        <span className="sr-only">{typeof label === 'string' ? label : 'Item'}</span>
      </button>
      <span className={cn('min-w-0 flex-1 text-base', checked && 'text-ink3 line-through')}>{label}</span>
      {onRemove ? (
        <button type="button" aria-label="Remove item" disabled={disabled} onClick={onRemove} className="grid size-6 flex-none place-items-center rounded-[6px] text-ink3 opacity-0 group-hover:opacity-100 hover:bg-line2 hover:text-ink focus-visible:opacity-100">
          <Icon icon={X} size={13} strokeWidth={2} />
        </button>
      ) : null}
    </li>
  );
}

// ============================================================ facts and history

export interface DLItem {
  label: ReactNode;
  value: ReactNode;
  /** Take the whole row. */
  wide?: boolean;
}

/** Label-and-value pairs in two columns, as in a drawer. */
export function DL({ items, cols = 2, className }: { items: ReadonlyArray<DLItem | false | null | undefined>; cols?: 1 | 2 | 3; className?: string }) {
  const list = items.filter(Boolean) as DLItem[];
  return (
    <dl className={cn('grid gap-x-5 gap-y-3.5', cols === 1 ? 'grid-cols-1' : cols === 3 ? 'grid-cols-3' : 'grid-cols-2', className)}>
      {list.map((it, i) => (
        <div key={i} className={cn('min-w-0', it.wide && 'col-span-full')}>
          <dt className="mb-0.5 text-xs text-ink3">{it.label}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-[7px] text-base font-medium">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface TimelineItem {
  title: ReactNode;
  /** When and who: "Today 10:42 · Rahul". */
  meta?: ReactNode;
  body?: ReactNode;
  tone?: 'ok' | 'bad' | 'muted';
}

/** A history, newest first: dots on a line. */
export function Timeline({ items, className }: { items: ReadonlyArray<TimelineItem>; className?: string }) {
  return (
    <ol className={cn('relative flex flex-col gap-3.5 pl-5', className)}>
      <span aria-hidden="true" className="absolute top-1.5 bottom-1.5 left-[5px] w-[1.5px] bg-line" />
      {items.map((it, i) => (
        <li key={i} className="relative text-base leading-snug">
          <span aria-hidden="true" className={cn('absolute top-[5px] -left-[19px] size-[9px] rounded-full border-2 bg-white', it.tone === 'ok' ? 'border-green' : it.tone === 'bad' ? 'border-action' : it.tone === 'muted' ? 'border-[#cfc7cc]' : 'border-ink')} />
          <div>{it.title}</div>
          {it.body ? <div className="mt-0.5 text-sm text-ink2">{it.body}</div> : null}
          {it.meta ? <div className="text-xs text-ink3">{it.meta}</div> : null}
        </li>
      ))}
    </ol>
  );
}

// ============================================================ kanban pieces

export interface KColumnProps extends Omit<ComponentProps<'div'>, 'title'> {
  title: ReactNode;
  count?: number;
  /** A colour square before the title. */
  color?: string;
  /** At the right of the header: an add button, a menu. */
  action?: ReactNode;
  /** Lit while a card is dragged over it. */
  over?: boolean;
}

/** One column of a board. `ref` and the remaining props reach the column itself, for drag and drop. */
export function KColumn({ title, count, color, action, over, className, children, ...rest }: KColumnProps) {
  return (
    <div {...rest} className={cn('flex min-h-0 min-w-0 flex-col gap-2 rounded-[14px] bg-kcol p-[9px] transition-shadow duration-150', over && 'shadow-[inset_0_0_0_2px_var(--brand-ink)]', className)}>
      <div className="flex h-7 flex-none items-center gap-[7px] px-[5px] text-base font-semibold">
        {color ? <span aria-hidden="true" className="size-2 flex-none rounded-[3px]" style={{ background: color }} /> : null}
        <span className="truncate">{title}</span>
        {count != null ? <span className="num text-xs font-semibold text-ink3">{count}</span> : null}
        {action ? <span className="ml-auto flex items-center gap-1 text-ink3">{action}</span> : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">{children}</div>
    </div>
  );
}

export interface KCardProps extends ComponentProps<'div'> {
  selected?: boolean;
  /** While it is the one being dragged. */
  dragging?: boolean;
}

/** A card on a board. `ref`, listeners and style pass straight through, for drag and drop. */
export function KCard({ selected, dragging, className, children, onClick, ...rest }: KCardProps) {
  return (
    <div
      {...rest}
      // A menu or dialog the card opened lives elsewhere on the page; its clicks are not clicks on the card.
      onClick={onClick ? (e) => e.currentTarget.contains(e.target as Node) && onClick(e) : undefined}
      onKeyDown={(e) => {
        rest.onKeyDown?.(e);
        if (onClick && e.target === e.currentTarget && e.key === 'Enter') e.currentTarget.click();
      }}
      role={rest.role ?? (onClick ? 'button' : undefined)}
      tabIndex={rest.tabIndex ?? (onClick ? 0 : undefined)}
      className={cn(
        'flex flex-none flex-col gap-2 rounded-kcard border bg-white px-3 py-[11px] text-left shadow-card',
        selected ? 'border-ink shadow-[0_0_0_2px_var(--brand-here),0_8px_22px_rgb(38_23_35/0.12)]' : 'border-line',
        onClick && 'cursor-pointer hover:border-[#dcd5da]',
        dragging && 'opacity-50',
        className,
      )}
    >
      {children}
    </div>
  );
}

export type DueTone = 'none' | 'ok' | 'warn' | 'bad';
const DUE: Record<DueTone, string> = { none: 'bg-line2 text-ink2', ok: 'bg-mint text-green-d', warn: 'bg-butter text-amber', bad: 'bg-action-tint text-action-ink' };

/** The small squared chip that says when something is due: "Today", "2 days late", "Waiting 3d". */
export function DueChip({ tone = 'none', icon, className, children }: { tone?: DueTone; icon?: IconType; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex h-5 flex-none items-center gap-1 rounded-[6px] px-[7px] text-2xs font-semibold whitespace-nowrap', DUE[tone], className)}>
      {icon ? <Icon icon={icon} size={11} strokeWidth={2.2} /> : null}
      {children}
    </span>
  );
}
