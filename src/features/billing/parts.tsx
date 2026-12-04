/** Small pieces the quotation, invoice and receipt screens all use. */
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, FileQuestion, X } from 'lucide-react';
import { useView } from '@/data';
import { fmtMoney, type MoneyByCurrency } from '@/lib/money';
import { useQuery } from '@/shell/params';
import { buttonClass, DateRangePicker, EmptyState, FilterChip, IconButton, PageHeader, toast } from '@/ui';
import { readRange } from './filter';

/**
 * A date range kept in the URL as `range` (a preset that keeps moving with today) or as
 * `from` and `to`. Off until someone asks for it: a list shows everything by default.
 */
export function RangeFilter({ label }: { label: string }) {
  const v = useView();
  const q = useQuery();
  const range = readRange(q.params, v.today);
  if (!range) return <FilterChip label={label} icon={CalendarDays} dashed onClick={() => q.set({ range: 'this_month', from: null, to: null })} />;
  return (
    <span className="inline-flex items-center gap-0.5">
      <DateRangePicker label={label} value={range} today={v.today} onChange={(n) => q.set(n.preset ? { range: n.preset, from: null, to: null } : { range: null, from: n.from, to: n.to })} />
      <IconButton icon={X} label={`Any ${label.toLowerCase()}`} variant="ghost" size="sm" onClick={() => q.set({ range: null, from: null, to: null })} />
    </span>
  );
}

/** Amounts in more than one currency, side by side. They are never added to each other. */
export function MoneyList({ rows, empty = '—' }: { rows: MoneyByCurrency[]; empty?: ReactNode }) {
  if (!rows.length) return <>{empty}</>;
  return (
    <span className="num">
      {rows.map((r, i) => (
        <span key={r.currency}>
          {i > 0 ? <span className="text-ink3"> · </span> : null}
          {fmtMoney(r.amount, r.currency)}
        </span>
      ))}
    </span>
  );
}

/** A document that is not there: deleted, or not this person's to see. The two are not told apart. */
export function NotHere({ title, what, backTo, backLabel }: { title: string; what: string; backTo: string; backLabel: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState
        icon={FileQuestion}
        title={`This ${what} is not here`}
        body={`It may have been deleted, or it is not one you can open.`}
        action={
          <Link to={backTo} className={buttonClass({ variant: 'dark' })}>
            {backLabel}
          </Link>
        }
      />
    </>
  );
}

/** The browser names a saved PDF after the page's title, so a document page takes its number. */
export function useDocTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

export function printNow(): void {
  window.print();
}

export async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    // No clipboard here (an insecure page, or the permission was refused): the text is on the screen to copy by hand.
    toast.error('Could not copy. Select the link and copy it.');
  }
}
