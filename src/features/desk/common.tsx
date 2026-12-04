/**
 * Pieces the desk pages share: the export button (only for roles that may export), a link
 * that is safe to open, and money written per currency.
 */
import type { ReactNode } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { useView } from '@/data';
import { plural } from '@/lib/dates';
import { byCurrency, fmtMoney, type Currency } from '@/lib/money';
import { cn, downloadCSV, toCSV } from '@/lib/util';
import { Button, linkClass, toast } from '@/ui';

export type CsvRow = Record<string, string | number | null | undefined>;

/** Only http and https links are ever put in an href. Anything else is shown as text. */
export function safeUrl(url: string | null | undefined): string | null {
  const u = (url ?? '').trim();
  return /^https?:\/\//i.test(u) ? u : null;
}

/** '' when the text is empty or a web link; the message otherwise. */
export function linkError(url: string): string {
  return !url.trim() || safeUrl(url) ? '' : 'Links start with https://';
}

export function Ext({ href, children, className }: { href: string | null | undefined; children: ReactNode; className?: string }) {
  const url = safeUrl(href);
  if (!url) return <span className={cn('text-ink3', className)}>{children}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className={cn(linkClass(), 'inline-flex items-center gap-1', className)}>
      {children}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}

/** Amounts kept apart by currency: "₹4,200 · £60". Currencies are never added together. */
export function moneyText(rows: Iterable<{ amount: number; currency: Currency }>, zero?: Currency): string {
  const parts = byCurrency(rows).map((m) => fmtMoney(m.amount, m.currency));
  if (parts.length) return parts.join(' · ');
  return zero ? fmtMoney(0, zero) : '—';
}

/** Downloads the rows as a spreadsheet. Draws nothing for a role without the export permission. */
export function ExportButton({ filename, rows, noun }: { filename: string; rows: () => CsvRow[]; noun: string }) {
  const v = useView();
  if (!v.can('data.export')) return null;
  return (
    <Button
      size="sm"
      icon={Download}
      onClick={() => {
        const list = rows();
        if (!list.length) {
          toast('There is nothing to export');
          return;
        }
        downloadCSV(filename, toCSV(list));
        toast.success(`${plural(list.length, noun)} exported`);
      }}
    >
      Export CSV
    </Button>
  );
}
