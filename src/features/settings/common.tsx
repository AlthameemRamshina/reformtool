/**
 * Pieces every settings page shares: a titled section, a list that can be reordered by drag
 * or by button, a colour field, and the guard that stops unsaved changes being walked away from.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, CircleX, GripVertical } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/lib/util';
import { Card, CardHeader, confirm, Icon, IconButton, Input, isHexColor } from '@/ui';

// ---------------------------------------------------------------- sections

export function Section({ title, sub, action, pad = true, className, children }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; pad?: boolean; className?: string; children: ReactNode }) {
  return (
    <Card pad={false} className={className}>
      <CardHeader title={title} sub={sub} action={action} className="px-[18px] pt-[18px]" />
      <div className={cn(pad ? 'px-[18px] pt-3.5 pb-[18px]' : 'pt-3')}>{children}</div>
    </Card>
  );
}

/** One line that says what a rule does, under its control. */
export function Explain({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs text-ink3', className)}>{children}</p>;
}

// ---------------------------------------------------------------- checks before something that cannot be taken back

export interface CheckItem {
  /** ok: nothing in the way. stop: this refuses the action. note: it goes ahead, and this is what goes with it. */
  state: 'ok' | 'stop' | 'note';
  title: ReactNode;
  detail?: ReactNode;
}

const CHECK_LOOK = {
  ok: { icon: CircleCheck, tone: 'text-green-d', word: 'Clear' },
  stop: { icon: CircleX, tone: 'text-action-ink', word: 'In the way' },
  note: { icon: CircleAlert, tone: 'text-amber', word: 'Goes with it' },
} as const;

/**
 * What was looked at before a change that matters, one line each: clear, in the way, or what
 * goes with it. Drawn from the same counts the action refuses on, so the screen and the wall agree.
 */
export function Checks({ items, className, 'aria-label': ariaLabel = 'Checks' }: { items: ReadonlyArray<CheckItem | false | null | undefined>; className?: string; 'aria-label'?: string }) {
  const rows = items.filter((i): i is CheckItem => !!i);
  return (
    <ul aria-label={ariaLabel} className={cn('flex flex-col rounded-pop border border-line', className)}>
      {rows.map((r, i) => {
        const look = CHECK_LOOK[r.state];
        return (
          <li key={i} data-state={r.state} className="flex items-start gap-2.5 border-b border-line2 px-3 py-2 last:border-b-0">
            <Icon icon={look.icon} size={16} className={cn('mt-[1px] flex-none', look.tone)} />
            <span className="sr-only">{look.word}:</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-ink">{r.title}</span>
              {r.detail ? <span className="block text-xs text-ink3">{r.detail}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- unsaved changes

export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Asks before unsaved work is thrown away. Resolves true when it is fine to go. */
export function confirmDiscard(): Promise<boolean> {
  return confirm({ title: 'Leave without saving?', body: 'The changes on this page have not been saved.', confirmLabel: 'Leave', cancelLabel: 'Stay', danger: true });
}

/**
 * While `dirty`, a click on any link that leaves this page asks first, and so does closing
 * the tab. Links that only change this page's own query string are left alone.
 */
export function useUnsavedGuard(dirty: boolean): void {
  const navigate = useNavigate();
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target as Element | null;
      const a = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.origin !== window.location.origin) return;
      if (a.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      void confirmDiscard().then((ok) => {
        if (ok) navigate(`${a.pathname}${a.search}${a.hash}`);
      });
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, navigate]);
}

/**
 * A form's working copy of something stored. It follows the stored value until the person
 * types; after a save the stored value catches up and the form is clean again.
 */
export function useDraft<T>(stored: T): { draft: T; set: (next: T | ((d: T) => T)) => void; dirty: boolean; reset: () => void } {
  const key = useMemo(() => JSON.stringify(stored), [stored]);
  const [draft, setDraft] = useState(stored);
  const [seen, setSeen] = useState(key);
  const [resetting, setResetting] = useState(false);
  if (seen !== key || resetting) {
    // The stored value changed underneath (a save, another tab), or the person discarded: start again from it.
    setSeen(key);
    setResetting(false);
    setDraft(stored);
  }
  const dirty = useMemo(() => JSON.stringify(draft) !== key, [draft, key]);
  const reset = useCallback(() => setResetting(true), []);
  return { draft, set: setDraft, dirty, reset };
}

// ---------------------------------------------------------------- reorderable rows

interface RowProps {
  id: string;
  name: string;
  index: number;
  count: number;
  canMove: boolean;
  onMove: (from: number, to: number) => void;
  children: ReactNode;
}

function SortableRow({ id, name, index, count, canMove, onMove, children }: RowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !canMove });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('flex min-h-[52px] items-center gap-2 border-b border-line2 bg-white px-3.5 py-1.5 last:rounded-b-card last:border-b-0', isDragging && 'relative z-10 shadow-raise')}>
      {canMove ? (
        <span className="flex flex-none items-center">
          <button type="button" aria-label={`Drag to reorder ${name}`} className="grid h-7 w-5 cursor-grab touch-none place-items-center rounded-[6px] text-ink3 hover:bg-line2 hover:text-ink active:cursor-grabbing" {...attributes} {...listeners}>
            <Icon icon={GripVertical} size={14} />
          </button>
          <IconButton icon={ArrowUp} label={`Move ${name} up`} variant="ghost" size="xs" tooltip={false} disabled={index === 0} onClick={() => onMove(index, index - 1)} />
          <IconButton icon={ArrowDown} label={`Move ${name} down`} variant="ghost" size="xs" tooltip={false} disabled={index === count - 1} onClick={() => onMove(index, index + 1)} />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
    </li>
  );
}

export interface SortableRowsProps<T extends { id: string }> {
  /** The rows that can be moved, in order. */
  items: readonly T[];
  /** Rows that keep their place after the movable ones (a board's done stage). */
  fixed?: readonly T[];
  /** Called with the new order of every id, the fixed ones last. Leave out for a list that cannot be reordered. */
  onReorder?: (ids: string[]) => void;
  nameOf: (item: T) => string;
  children: (item: T) => ReactNode;
  className?: string;
  'aria-label'?: string;
}

/** A list reordered by dragging the grip, by the arrow buttons, or with the keyboard on the grip. */
export function SortableRows<T extends { id: string }>({ items, fixed = [], onReorder, nameOf, children, className, 'aria-label': ariaLabel }: SortableRowsProps<T>) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const ids = items.map((i) => i.id);
  const move = (from: number, to: number) => {
    if (!onReorder || to < 0 || to >= ids.length || from === to) return;
    onReorder([...arrayMove(ids, from, to), ...fixed.map((f) => f.id)]);
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  };
  const canMove = !!onReorder && items.length > 1;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label={ariaLabel} className={cn('flex flex-col', className)}>
          {items.map((item, i) => (
            <SortableRow key={item.id} id={item.id} name={nameOf(item)} index={i} count={items.length} canMove={canMove} onMove={move}>
              {children(item)}
            </SortableRow>
          ))}
          {fixed.map((item) => (
            <li key={item.id} className="flex min-h-[52px] items-center gap-2 border-b border-line2 bg-white px-3.5 py-1.5 last:rounded-b-card last:border-b-0">
              {canMove ? <span aria-hidden="true" className="w-[76px] flex-none" /> : null}
              <div className="flex min-w-0 flex-1 items-center gap-3">{children(item)}</div>
            </li>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

// ---------------------------------------------------------------- colour

/** A hex colour: typed, or picked from the browser's own colour well. */
export function ColorInput({ value, onChange, disabled, 'aria-label': ariaLabel }: { value: string; onChange: (value: string) => void; disabled?: boolean; 'aria-label'?: string }) {
  const ok = isHexColor(value);
  return (
    <Input
      value={value}
      disabled={disabled}
      invalid={!ok ? true : undefined}
      aria-label={ariaLabel}
      maxLength={7}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value.trim())}
      onBlur={() => ok && onChange(value.toUpperCase())}
      className="num"
      left={
        <input
          type="color"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          value={ok && value.length === 7 ? value.toLowerCase() : '#000000'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="size-5 cursor-pointer appearance-none rounded-[5px] border border-line bg-transparent p-0 [&::-moz-color-swatch]:rounded-[4px] [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-[4px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
        />
      }
    />
  );
}

export const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** A pale version of a colour, for a board's tint. */
export function tintOf(hex: string, share = 0.14): string {
  if (!HEX6.test(hex)) return '#F4F1F3';
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * share + 255 * (1 - share));
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0').toUpperCase()}`;
}

export const MONTH_OPTIONS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((label, i) => ({ value: String(i + 1), label }));
