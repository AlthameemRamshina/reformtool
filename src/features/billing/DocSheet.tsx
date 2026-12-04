/**
 * The one printable document. A quotation, an invoice and the page a client opens from a
 * link are all this sheet with different words at the top: A4 wide on a desk, one column
 * on a phone, and the only thing on the paper when printed.
 *
 * Every figure comes from `docTotals`; nothing is added up here.
 */
import type { ReactNode } from 'react';
import { docTotals, lineAmount, type DocTotals } from '@/domain/billing';
import type { DocItem, DocParty, GstMode, Quotation } from '@/domain/types';
import { fmtMoney, fmtNum, type Currency } from '@/lib/money';
import { cn, showPhone } from '@/lib/util';
import { amountInWords, stateName } from './doc';

export interface SheetDoc {
  items: DocItem[];
  discount: Quotation['discount'];
  gstMode: GstMode;
  gstRate: number;
  currency: Currency;
}

export interface SheetFrom {
  name: string;
  legalName: string;
  wordmark: [string, string];
  logoUrl: string | null;
  address: string;
  phone: string;
  email: string;
  website?: string;
  gstin: string | null;
  stateCode?: string | null;
}

/**
 * Printing from inside the app shell: everything that is not the sheet, or around it, is
 * taken off the paper, and whatever wraps the sheet stops being a scrolling box, so a long
 * document runs on to a second page instead of being cut at the first.
 */
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  body *:not(:has([data-doc-sheet])):not([data-doc-sheet]):not([data-doc-sheet] *) { display: none !important; }
  body *:has([data-doc-sheet]) { display: block !important; position: static !important; width: auto !important; min-width: 0 !important; max-width: none !important; height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; transform: none !important; }
  [data-doc-sheet] { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; }
  [data-doc-sheet] tr, [data-doc-sheet] .sheet-keep { break-inside: avoid; }
}`;

const pct = (n: number) => `${fmtNum(Math.round(n * 100) / 100)}%`;

/** The rows under the lines: what was charged, what was taken off, the tax and the total. */
export function TotalRows({ doc, totals, payment, className }: { doc: Pick<SheetDoc, 'discount' | 'gstMode' | 'gstRate' | 'currency'>; totals: DocTotals; payment?: { received: number; balance: number } | null; className?: string }) {
  const c = doc.currency;
  const rows: Array<{ label: string; value: string; strong?: boolean; quiet?: boolean }> = [];
  const hasTax = doc.gstMode !== 'none';
  rows.push({ label: 'Services', value: fmtMoney(totals.services, c) });
  if (totals.discount > 0) rows.push({ label: doc.discount.kind === 'percent' ? `Discount ${pct(doc.discount.value)}` : 'Discount', value: fmtMoney(-totals.discount, c) });
  if (hasTax || totals.discount > 0) rows.push({ label: 'Taxable value', value: fmtMoney(totals.taxable, c) });
  if (doc.gstMode === 'cgst_sgst') {
    rows.push({ label: `CGST ${pct(doc.gstRate / 2)}`, value: fmtMoney(totals.cgst, c) });
    rows.push({ label: `SGST ${pct(doc.gstRate / 2)}`, value: fmtMoney(totals.sgst, c) });
  } else if (doc.gstMode === 'igst') {
    rows.push({ label: `IGST ${pct(doc.gstRate)}`, value: fmtMoney(totals.igst, c) });
  }
  if (totals.reimbursements > 0) rows.push({ label: 'Reimbursements, not taxed', value: fmtMoney(totals.reimbursements, c) });
  if (totals.roundOff !== 0) rows.push({ label: 'Round-off', value: fmtMoney(totals.roundOff, c), quiet: true });
  rows.push({ label: 'Total', value: fmtMoney(totals.total, c), strong: true });
  if (payment) {
    rows.push({ label: 'Amount received', value: fmtMoney(payment.received, c) });
    rows.push({ label: 'Balance due', value: fmtMoney(payment.balance, c), strong: true });
  }
  return (
    <table aria-label="Totals" className={cn('w-full border-collapse text-base', className)}>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className={cn(r.strong && 'border-t border-line')}>
            <th scope="row" className={cn('py-1 pr-4 text-left font-normal', r.strong ? 'pt-2 font-semibold text-ink' : r.quiet ? 'text-ink3' : 'text-ink2')}>
              {r.label}
            </th>
            <td className={cn('num py-1 text-right whitespace-nowrap', r.strong ? 'pt-2 text-md font-bold text-ink' : r.quiet ? 'text-ink3' : 'text-ink')}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface DocSheetProps {
  /** The heading: "Quotation", "Tax invoice", "Invoice". */
  title: string;
  from: SheetFrom;
  /** "Bill to" on an invoice, "Prepared for" on a quotation. */
  partyLabel: string;
  party: DocParty;
  /** Number, dates and the like, beside the heading. */
  meta: Array<{ label: string; value: ReactNode } | false | null | undefined>;
  doc: SheetDoc;
  /** Invoices print the SAC code of each service line. */
  showSac?: boolean;
  /** What has been received against an approved invoice, and what is left. */
  payment?: { received: number; balance: number } | null;
  /** One line under the total: the rate and the base-currency equivalent of a foreign invoice. */
  baseNote?: ReactNode;
  bank?: string;
  notes?: string;
  terms?: string;
  signatory?: string;
  /** A word across the top of anything that is not a live document: "Draft", "Cancelled". */
  stamp?: string | null;
  className?: string;
}

export function DocSheet({ title, from, partyLabel, party, meta, doc, showSac, payment, baseNote, bank, notes, terms, signatory, stamp, className }: DocSheetProps) {
  const totals = docTotals(doc);
  const cur = doc.currency;
  const services = doc.items.filter((i) => i.kind !== 'reimbursement');
  const passed = doc.items.filter((i) => i.kind === 'reimbursement');
  const rows = [...services, ...passed];
  const facts = meta.filter((m): m is { label: string; value: ReactNode } => !!m);
  return (
    <article data-doc-sheet aria-label={title} className={cn('mx-auto w-full max-w-[794px] rounded-card border border-line bg-white p-5 text-ink sm:p-10', className)}>
      <style>{PRINT_CSS}</style>

      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-[360px]">
          {from.logoUrl ? (
            <img src={from.logoUrl} alt={from.name} className="mb-2 h-10 w-auto" />
          ) : (
            <div className="mb-1 text-xl leading-tight font-bold tracking-tight">
              {from.wordmark[0]} <span className="text-action">{from.wordmark[1]}</span>
            </div>
          )}
          <div className="text-base font-semibold">{from.legalName || from.name}</div>
          {from.address ? <div className="text-sm whitespace-pre-line text-ink2">{from.address}</div> : null}
          {from.gstin ? (
            <div className="text-sm text-ink2">
              GSTIN <span className="num font-medium text-ink">{from.gstin}</span>
              {from.stateCode ? ` · ${stateName(from.stateCode)}` : ''}
            </div>
          ) : null}
          <div className="text-sm text-ink2">{[showPhone(from.phone), from.email, from.website].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="min-w-[200px] sm:text-right">
          <h2 className="text-2xl leading-tight font-bold">{title}</h2>
          {stamp ? <div className="mt-1 inline-block rounded-tag border border-ink3 px-2 py-0.5 text-xs font-bold tracking-[0.14em] text-ink2 uppercase">{stamp}</div> : null}
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm sm:justify-end">
            {facts.map((m) => (
              <div key={m.label} className="contents">
                <dt className="text-ink3 sm:text-right">{m.label}</dt>
                <dd className="num font-medium sm:text-right">{m.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      <section aria-label={partyLabel} className="mt-6 rounded-kcard bg-bg px-4 py-3">
        <div className="h-sec mb-1 text-ink3">{partyLabel}</div>
        <div className="text-md font-semibold">{party.company || party.name}</div>
        {party.company && party.name ? <div className="text-sm text-ink2">{party.name}</div> : null}
        {party.address ? <div className="text-sm whitespace-pre-line text-ink2">{party.address}</div> : null}
        <div className="text-sm text-ink2">
          {[party.gstin ? `GSTIN ${party.gstin}` : '', party.stateCode ? stateName(party.stateCode) : '', !party.stateCode && party.country ? party.country : ''].filter(Boolean).join(' · ')}
        </div>
      </section>

      <table aria-label="Lines" className="mt-6 w-full border-collapse text-base">
        <thead>
          <tr className="border-b border-ink text-left text-xs font-semibold text-ink2">
            <th scope="col" className="w-7 py-2 pr-2 font-semibold">
              #
            </th>
            <th scope="col" className="py-2 pr-3 font-semibold">
              Description
            </th>
            <th scope="col" className="w-14 py-2 pr-3 text-right font-semibold">
              Qty
            </th>
            <th scope="col" className="w-24 py-2 pr-3 text-right font-semibold">
              Rate
            </th>
            <th scope="col" className="w-28 py-2 text-right font-semibold">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-6 text-center text-sm text-ink3">
                No lines yet.
              </td>
            </tr>
          ) : (
            rows.map((it, n) => (
              <tr key={it.id} className="border-b border-line align-top">
                <td className="num py-2 pr-2 text-ink3">{n + 1}</td>
                <td className="py-2 pr-3">
                  <div className="break-words whitespace-pre-line">{it.description}</div>
                  {it.kind === 'reimbursement' ? <div className="text-xs text-ink3">Reimbursement: passed on at cost, not taxed</div> : showSac && it.sac ? <div className="num text-xs text-ink3">SAC {it.sac}</div> : null}
                </td>
                <td className="num py-2 pr-3 text-right">{fmtNum(it.quantity)}</td>
                <td className="num py-2 pr-3 text-right whitespace-nowrap">{fmtMoney(it.rate, cur)}</td>
                <td className="num py-2 text-right whitespace-nowrap">{fmtMoney(lineAmount(it), cur)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <div className="sheet-keep mt-4 flex flex-wrap justify-end gap-6">
        <div className="w-full sm:w-[320px]">
          <TotalRows doc={doc} totals={totals} payment={payment} />
          {baseNote ? <div className="mt-2 text-right text-xs text-ink2">{baseNote}</div> : null}
        </div>
      </div>

      <div className="sheet-keep mt-3 text-sm text-ink2">
        <span className="text-ink3">Amount in words: </span>
        {amountInWords(totals.total, cur)}
      </div>

      {bank || notes || terms ? (
        <div className="mt-6 grid gap-x-8 gap-y-4 border-t border-line pt-4 text-sm sm:grid-cols-2">
          {bank ? (
            <section className="sheet-keep">
              <div className="h-sec mb-1 text-ink3">Bank details</div>
              <div className="whitespace-pre-line text-ink2">{bank}</div>
            </section>
          ) : null}
          {terms ? (
            <section className="sheet-keep">
              <div className="h-sec mb-1 text-ink3">Terms</div>
              <div className="whitespace-pre-line text-ink2">{terms}</div>
            </section>
          ) : null}
          {notes ? (
            <section className="sheet-keep sm:col-span-2">
              <div className="h-sec mb-1 text-ink3">Notes</div>
              <div className="whitespace-pre-line text-ink2">{notes}</div>
            </section>
          ) : null}
        </div>
      ) : null}

      {signatory ? (
        <div className="sheet-keep mt-10 flex justify-end">
          <div className="min-w-[200px] text-right text-sm">
            <div className="text-ink2">For {from.legalName || from.name}</div>
            <div className="mt-10 border-t border-line pt-1 font-medium">{signatory}</div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
