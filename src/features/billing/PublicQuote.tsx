/**
 * /q/:token — the quotation as the client sees it, from a link. No sign-in, no shell.
 *
 * The agency's colours are put on this page's own element, never on the document root, so
 * a signed-in tab that opens a link from another workspace keeps its own brand.
 *
 * The first time the page shows a quotation that is still waiting for an answer it tells
 * the agency the link was opened. `?preview=1` (the agency looking at its own link) reads
 * the same page without counting as an open and without the answer form.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Check, FileQuestion, Printer, X } from 'lucide-react';
import { errorMessage, store, useNow } from '@/data';
import { decideQuoteByToken, openQuoteLink, quoteByToken } from '@/data/actions';
import { dateOfTs, fmtDate } from '@/lib/dates';
import { showPhone } from '@/lib/util';
import { applyBrand, Banner, Button, EmptyState, Field, Input, Textarea } from '@/ui';
import { DocSheet } from './DocSheet';

const version = () => store.getState().version;

/** The page is given no timezone for the agency, so a moment is shown as a date where the reader is. */
function readerZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export default function PublicQuotePage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const preview = params.get('preview') === '1';
  // The quotation is read again whenever the data changes (the agency edits it, the answer lands) and when the day turns.
  const rev = useSyncExternalStore(store.subscribe, version, version);
  const ts = useNow(60_000);
  const found = useMemo(() => quoteByToken(token), [token, rev, ts]); // eslint-disable-line react-hooks/exhaustive-deps

  const root = useRef<HTMLDivElement>(null);
  const brand = found?.workspace.brand;
  useEffect(() => {
    if (brand) applyBrand(brand, root.current);
  }, [brand]);

  useEffect(() => {
    if (!found) return;
    const before = document.title;
    document.title = `Quotation ${found.quote.number} · ${found.workspace.name}`;
    return () => {
      document.title = before;
    };
  }, [found?.quote.number, found?.workspace.name]); // eslint-disable-line react-hooks/exhaustive-deps

  // One open per visit, and only while the quotation is waiting for an answer.
  const told = useRef(false);
  const waiting = found?.state === 'open';
  useEffect(() => {
    if (!waiting || preview || told.current) return;
    told.current = true;
    openQuoteLink(token);
  }, [waiting, preview, token]);

  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'accepted' | 'rejected' | null>(null);
  const [nameError, setNameError] = useState('');
  const [problem, setProblem] = useState('');
  const [answered, setAnswered] = useState<'accepted' | 'rejected' | null>(null);

  if (!found) {
    return (
      <div ref={root} className="grid min-h-screen place-items-center bg-bg p-5">
        <EmptyState icon={FileQuestion} title="This link does not open a quotation" body="It may have been mistyped, or the quotation was withdrawn. Ask whoever sent it for a new link." />
      </div>
    );
  }

  const { workspace, quote, state } = found;
  const said = { name: quote.decidedByName, comment: quote.decisionNote };
  const decidedOn = quote.decidedAt ? fmtDate(dateOfTs(quote.decidedAt, readerZone())) : '';

  const answer = async (decision: 'accepted' | 'rejected') => {
    if (!name.trim()) {
      setNameError('Please enter your name.');
      return;
    }
    setBusy(decision);
    setNameError('');
    setProblem('');
    try {
      await decideQuoteByToken(token, decision, name, comment);
      setAnswered(decision);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={root} className="min-h-screen bg-bg px-3 py-4 text-ink sm:px-6 sm:py-8">
      <div className="mx-auto flex w-full max-w-[794px] flex-col gap-4">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm text-ink2">Quotation from</div>
            <div className="truncate text-lg font-semibold">{workspace.name}</div>
          </div>
          <Button icon={Printer} onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        </div>

        {preview ? (
          <Banner tone="info" title="This is a preview">
            You are looking at the client’s page. Opening it this way is not counted, and the answer buttons are left off.
          </Banner>
        ) : null}

        {state === 'accepted' ? (
          <Banner tone="ok" title={answered === 'accepted' ? 'Thank you. Your acceptance has been recorded.' : 'This quotation has been accepted'}>
            {said.name ? `Accepted by ${said.name}` : 'Accepted'}
            {decidedOn ? ` on ${decidedOn}` : ''}. {workspace.name} has been told and will be in touch about the next step.
            {said.comment ? <span className="mt-1 block">Your note: “{said.comment}”</span> : null}
          </Banner>
        ) : null}
        {state === 'rejected' ? (
          <Banner tone="neutral" title={answered === 'rejected' ? 'Thank you. Your answer has been recorded.' : 'This quotation was declined'}>
            {said.name ? `Declined by ${said.name}` : 'Declined'}
            {decidedOn ? ` on ${decidedOn}` : ''}. If that was a mistake, ask {workspace.name} for a new quotation.
            {said.comment ? <span className="mt-1 block">Your note: “{said.comment}”</span> : null}
          </Banner>
        ) : null}
        {state === 'expired' ? (
          <Banner tone="warn" title="This quotation has expired">
            It was valid until {fmtDate(quote.validUntil)} and can no longer be accepted from this page. Ask {workspace.name} for a new one{workspace.phone ? ` on ${showPhone(workspace.phone)}` : ''}.
          </Banner>
        ) : null}

        <DocSheet
          title="Quotation"
          from={workspace}
          partyLabel="Prepared for"
          party={quote.party}
          meta={[
            { label: 'Number', value: quote.number },
            { label: 'Date', value: fmtDate(quote.quoteDate) },
            { label: 'Valid until', value: fmtDate(quote.validUntil) },
          ]}
          doc={quote}
          showSac={quote.gstMode !== 'none'}
          notes={quote.notes}
          terms={quote.terms}
          signatory={workspace.signatory}
          stamp={state === 'expired' ? 'Expired' : state === 'rejected' ? 'Declined' : state === 'accepted' ? 'Accepted' : null}
        />

        {state === 'open' && !preview ? (
          <section aria-label="Your answer" className="no-print rounded-card border border-line bg-white p-5 sm:p-6">
            <h2 className="text-md font-semibold">Your answer</h2>
            <p className="mt-1 text-sm text-ink2">
              Valid until {fmtDate(quote.validUntil)}. Accepting tells {workspace.name} to go ahead on these terms.
            </p>
            <div className="mt-4 flex flex-col gap-3">
              <Field label="Your name" required error={nameError || undefined}>
                <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
              </Field>
              <Field label="A note for the agency" hint="Optional: a question, a start date, a reason.">
                <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={300} />
              </Field>
              {problem ? (
                <Banner tone="bad" title="Your answer was not recorded">
                  {problem}
                </Banner>
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="primary" icon={Check} className="sm:flex-1" onClick={() => answer('accepted')} loading={busy === 'accepted'} disabled={busy != null}>
                  Accept quotation
                </Button>
                <Button icon={X} onClick={() => answer('rejected')} loading={busy === 'rejected'} disabled={busy != null}>
                  Decline
                </Button>
              </div>
            </div>
          </section>
        ) : null}

        <p className="no-print pb-4 text-center text-xs text-ink3">
          {[workspace.legalName || workspace.name, showPhone(workspace.phone), workspace.email].filter(Boolean).join(' · ')}
        </p>
      </div>
    </div>
  );
}
