import { useEffect, useMemo, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { cn, sortBy } from '@/lib/util';
import { Icon } from './icons';

export interface SortState {
  key: string;
  dir: 'asc' | 'desc';
}

export interface TableProps extends ComponentProps<'table'> {
  /** Fixed column widths (default), as the concept draws them; cells cut their text with an ellipsis. False lets the content size the columns. */
  fixed?: boolean;
}

/** Rows of 50px under a 38px header. Put it in a `<Card pad={false}>`. */
export function Table({ fixed = true, className, children, ...rest }: TableProps) {
  return (
    <table {...rest} className={cn('w-full border-collapse', fixed && 'table-fixed', className)}>
      {children}
    </table>
  );
}

export function THead({ className, children, ...rest }: ComponentProps<'thead'>) {
  return (
    <thead {...rest} className={className}>
      {children}
    </thead>
  );
}

export function TBody({ className, children, ...rest }: ComponentProps<'tbody'>) {
  return (
    <tbody {...rest} className={cn('[&>tr:last-child>td]:border-b-0', className)}>
      {children}
    </tbody>
  );
}

export interface TrProps extends Omit<ComponentProps<'tr'>, 'onClick'> {
  /** Makes the row a target: pointer, hover, and Enter when it has the keyboard. */
  onClick?: () => void;
  selected?: boolean;
}

/**
 * Whether a click inside a row is a click on the row. A button, link or field in it keeps its own click,
 * and so does anything the row opened elsewhere on the page (a menu, a dialog): React hands those clicks
 * to the row as well, although they were never inside it.
 */
export function isRowClick(e: { target: EventTarget; currentTarget: Element }): boolean {
  const row = e.currentTarget;
  const target = e.target as HTMLElement;
  if (!row.contains(target)) return false;
  const control = target.closest('button, a, input, select, textarea, label, [role="checkbox"], [role="switch"], [role="combobox"], [data-row-stop]');
  return !control || control === row || !row.contains(control);
}

export function Tr({ onClick, selected, className, children, ...rest }: TrProps) {
  return (
    <tr
      {...rest}
      aria-selected={selected || undefined}
      tabIndex={onClick ? 0 : rest.tabIndex}
      onClick={
        onClick
          ? (e) => {
              if (!isRowClick(e)) return;
              onClick();
            }
          : undefined
      }
      onKeyDown={(e) => {
        rest.onKeyDown?.(e);
        if (onClick && e.target === e.currentTarget && e.key === 'Enter') {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn('group/row', onClick && 'cursor-pointer [&>td]:transition-colors [&>td]:duration-100 hover:[&>td]:bg-[#fbfafb]', selected && '[&>td]:bg-here-wash hover:[&>td]:bg-here-wash', className)}
    >
      {children}
    </tr>
  );
}

export interface ThProps extends Omit<ComponentProps<'th'>, 'align' | 'width'> {
  /** Makes the header a sort button. Give the same `sort` and `onSort` to every sortable header. */
  sortKey?: string;
  sort?: SortState | null;
  onSort?: (key: string) => void;
  align?: 'left' | 'right' | 'center';
  /** Pixels, or any CSS width. Columns without one share what is left. */
  width?: number | string;
}

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

export function Th({ sortKey, sort, onSort, align = 'left', width, className, style, children, ...rest }: ThProps) {
  const sorted = sortKey && sort?.key === sortKey ? sort.dir : null;
  const st: CSSProperties | undefined = width != null ? { ...style, width } : style;
  const cls = cn('h-[38px] border-b border-line px-2.5 text-xs font-medium whitespace-nowrap text-ink3 first:pl-[18px] last:pr-[18px]', ALIGN[align], className);
  if (!sortKey || !onSort) {
    return (
      <th {...rest} scope="col" style={st} className={cls}>
        {children}
      </th>
    );
  }
  return (
    <th {...rest} scope="col" style={st} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'} className={cls}>
      <button type="button" onClick={() => onSort(sortKey)} className={cn('-mx-1 inline-flex h-6 items-center gap-1 rounded-[6px] px-1 hover:text-ink', sorted && 'font-semibold text-ink', align === 'right' && 'flex-row-reverse')}>
        {children}
        <Icon icon={sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ChevronsUpDown} size={12} strokeWidth={2} className={sorted ? '' : 'opacity-50'} />
      </button>
    </th>
  );
}

export interface TdProps extends Omit<ComponentProps<'td'>, 'align'> {
  align?: 'left' | 'right' | 'center';
  /** A number: digits of equal width, so a column lines up. */
  num?: boolean;
  /** Let the text wrap instead of cutting it with an ellipsis. */
  wrap?: boolean;
}

export function Td({ align = 'left', num, wrap, className, children, ...rest }: TdProps) {
  return (
    <td {...rest} className={cn('h-[50px] border-b border-line2 px-2.5 align-middle text-base first:pl-[18px] last:pr-[18px]', wrap ? 'py-2' : 'truncate', ALIGN[align], num && 'num', className)}>
      {children}
    </td>
  );
}

/**
 * Sorting for a table. `columns` maps a sort key to the value a row sorts by.
 * Blank values go last either way, and equal rows keep the order they came in.
 *
 *   const { sorted, sort, onSort } = useSort(rows, { name: (r) => r.name, value: (r) => r.value }, { key: 'name', dir: 'asc' });
 *   <Th sortKey="name" sort={sort} onSort={onSort}>Name</Th>
 */
export function useSort<T>(rows: readonly T[], columns: Record<string, (row: T) => string | number | null | undefined>, initial: SortState | null = null): { sorted: T[]; sort: SortState | null; onSort: (key: string) => void; setSort: (s: SortState | null) => void } {
  const [sort, setSort] = useState<SortState | null>(initial);
  const by = sort ? columns[sort.key] : undefined;
  const sorted = useMemo(() => {
    if (!sort || !by) return [...rows];
    const norm = (r: T) => {
      const v = by(r);
      return typeof v === 'string' ? v.toLocaleLowerCase() : v;
    };
    return sortBy(rows, { by: norm, desc: sort.dir === 'desc' });
    // `columns` is usually an object literal, new on every render: the key and direction are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort?.key, sort?.dir]);
  const onSort = (key: string) => setSort((s) => (s && s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  return { sorted, sort, onSort, setSort };
}

/**
 * Pages over rows already in memory. Goes back to the first page when the list shrinks past the page on show.
 *
 *   const pg = usePaged(sorted, 25);
 *   pg.rows.map(…)   <Pagination {...pg.props} />
 */
export function usePaged<T>(rows: readonly T[], pageSize = 25): { rows: T[]; page: number; setPage: (p: number) => void; props: PaginationProps } {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safe = Math.min(page, pages);
  useEffect(() => {
    if (page !== safe) setPage(safe);
  }, [page, safe]);
  const slice = useMemo(() => rows.slice((safe - 1) * pageSize, safe * pageSize), [rows, safe, pageSize]);
  return { rows: slice, page: safe, setPage, props: { page: safe, pageSize, total: rows.length, onPage: setPage } };
}

export interface PaginationProps {
  /** 1-based. */
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  /** What is being counted, plural: "leads". */
  noun?: string;
  /** At the right, before the arrows: an export button, a note. */
  children?: ReactNode;
  className?: string;
}

/** The foot of a table: "Showing 1–25 of 248" and the two arrows. */
export function Pagination({ page, pageSize, total, onPage, noun, children, className }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn = 'ui-press grid size-7 place-items-center rounded-[8px] border border-line bg-white text-ink2 hover:bg-bg hover:text-ink disabled:opacity-40 disabled:hover:bg-white';
  return (
    <div className={cn('mt-auto flex h-11 flex-none items-center gap-2.5 border-t border-line px-[18px] text-[11.5px] text-ink3', className)}>
      <span className="num">
        {total === 0 ? (
          `No ${noun ?? 'rows'}`
        ) : (
          <>
            Showing{' '}
            <b className="font-semibold text-ink">
              {from === to ? from : `${from}–${to}`}
            </b>{' '}
            of {total}
            {noun ? ` ${noun}` : ''}
          </>
        )}
      </span>
      <span className="flex-1" />
      {children}
      {pages > 1 ? (
        <span className="flex items-center gap-1.5">
          <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} className={btn}>
            <Icon icon={ChevronLeft} size={14} strokeWidth={2} />
          </button>
          <span className="num px-1 text-ink2">
            {page} / {pages}
          </span>
          <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} className={btn}>
            <Icon icon={ChevronRight} size={14} strokeWidth={2} />
          </button>
        </span>
      ) : null}
    </div>
  );
}
