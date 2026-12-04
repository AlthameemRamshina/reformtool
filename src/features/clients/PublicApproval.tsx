/**
 * /a/:token — the page a client opens from an approval link. No account, no shell.
 *
 * It shows one piece of work and nothing else of the workspace: no internal notes, no
 * names of the team, no money. Everything on it comes from `approvalByToken`, which hands
 * over only what a client may see. Built for a phone first.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, CircleAlert, CircleCheck, ExternalLink, Hourglass, MessageSquareText } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { errorMessage } from '@/data';
import { approvalByToken, decideApprovalByToken, openApprovalLink, type PublicApproval as Approval } from '@/data/actions';
import { fmtDate } from '@/lib/dates';
import { fmtStamp } from '@/lib/when';
import { applyBrand, Button, Card, Field, Icon, Input, Pill, Tag, Textarea, type IconType } from '@/ui';

/** A client reads times in their own timezone; the page does not know the agency's. */
function viewerZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function Wordmark({ workspace }: { workspace: Approval['workspace'] }) {
  if (workspace.logoUrl) return <img src={workspace.logoUrl} alt={workspace.name} className="h-8 w-auto" />;
  return (
    <span className="text-[17px] font-bold tracking-[0.04em] text-ink" aria-label={workspace.name}>
      {workspace.wordmark[0]} <span className="text-action">{workspace.wordmark[1]}</span>
    </span>
  );
}

function Notice({ icon, title, children, tone = 'neutral' }: { icon: IconType; title: string; children?: ReactNode; tone?: 'ok' | 'warn' | 'neutral' }) {
  return (
    <div role="status" className="flex flex-col items-center gap-2 px-2 py-6 text-center">
      <span className={`grid size-12 place-items-center rounded-full ${tone === 'ok' ? 'bg-mint text-green-d' : tone === 'warn' ? 'bg-butter text-amber' : 'bg-line2 text-ink2'}`}>
        <Icon icon={icon} size={22} />
      </span>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children ? <div className="max-w-[420px] text-md leading-[1.5] text-ink2">{children}</div> : null}
    </div>
  );
}

const DECISION_WORDS = { approved: 'Approved', changes: 'Changes asked for' } as const;

export default function PublicApproval() {
  const { token = '' } = useParams();
  const root = useRef<HTMLDivElement>(null);
  const counted = useRef<string | null>(null);
  const tz = viewerZone();
  const [info, setInfo] = useState<Approval | null>(() => approvalByToken(token));
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [tried, setTried] = useState<'approved' | 'changes' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Set when the answer was given in this visit, so the thank-you is theirs and not a report of an old answer. */
  const [answered, setAnswered] = useState(false);

  // Count the visit once, and only while the round is still open.
  useEffect(() => {
    if (counted.current === token) return;
    counted.current = token;
    const first = approvalByToken(token);
    if (first?.state === 'open') openApprovalLink(token);
    setInfo(approvalByToken(token));
  }, [token]);

  // The agency's colours, on this page only: the rest of the app keeps whatever it had.
  const brand = info?.workspace.brand;
  useLayoutEffect(() => {
    if (root.current && brand) applyBrand(brand, root.current);
  }, [brand]);
  useEffect(() => {
    document.title = info ? `${info.task.title} · ${info.workspace.name}` : 'Approval';
  }, [info]);

  const decide = async (decision: 'approved' | 'changes') => {
    setTried(decision);
    setError('');
    if (!name.trim() || (decision === 'changes' && !comment.trim())) return;
    setBusy(true);
    try {
      await decideApprovalByToken(token, decision, { name, comment });
      setAnswered(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setInfo(approvalByToken(token));
    }
  };

  return (
    <div ref={root} className="min-h-screen bg-bg text-ink">
      <main className="mx-auto flex w-full max-w-[600px] flex-col gap-4 px-4 py-6 sm:py-10">
        {!info ? (
          <Card>
            <Notice icon={CircleAlert} title="This link does not open anything">
              It may have been copied with a letter missing, or the work may have been withdrawn. Ask the agency that sent it for a fresh link.
            </Notice>
          </Card>
        ) : (
          <>
            <header className="flex items-center gap-3">
              <Wordmark workspace={info.workspace} />
              <span className="flex-1" />
              <Pill tone="neutral">Round {info.round}</Pill>
            </header>

            <Card className="flex flex-col gap-3" aria-label="The work">
              <div className="flex flex-wrap items-center gap-2">
                {info.task.type ? <Tag>{info.task.type}</Tag> : null}
                <span className="text-sm text-ink3">for {info.clientName}</span>
              </div>
              <h1 className="text-xl leading-snug font-semibold tracking-[-0.015em]">{info.task.title}</h1>
              {info.task.description ? <p className="text-md leading-[1.55] whitespace-pre-wrap text-ink2">{info.task.description}</p> : null}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line pt-3 text-base">
                <div>
                  <dt className="text-xs text-ink3">{info.task.publishAt ? 'Goes out' : 'Due'}</dt>
                  <dd className="num font-medium">{info.task.publishAt ? fmtStamp(info.task.publishAt, tz) : fmtDate(info.task.dueOn)}</dd>
                </div>
                {info.task.platforms.length ? (
                  <div>
                    <dt className="text-xs text-ink3">On</dt>
                    <dd className="font-medium">{info.task.platforms.join(', ')}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-ink3">Sent to you</dt>
                  <dd className="num font-medium">{fmtStamp(info.sentAt, tz)}</dd>
                </div>
              </dl>
              {info.files.length ? (
                <ul className="flex flex-col gap-2 border-t border-line pt-3" aria-label="Files to look at">
                  {info.files.map((f) => (
                    <li key={f.id}>
                      <a href={f.url} target="_blank" rel="noreferrer noopener" className="ui-press flex min-h-[48px] items-center gap-3 rounded-[12px] border border-line bg-white px-3.5 py-2.5 hover:bg-bg">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-md font-semibold">{f.name}</span>
                          <span className="block text-xs text-ink3">{f.kind === 'final' ? 'The work to approve' : 'For reference'}</span>
                        </span>
                        <span className="inline-flex flex-none items-center gap-1 text-sm font-semibold">
                          Open <ExternalLink size={14} aria-hidden="true" />
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t border-line pt-3 text-sm text-ink3">No file is attached to this link. {info.workspace.name} will have sent the work alongside it.</p>
              )}
            </Card>

            {info.earlier.length ? (
              <Card aria-label="Earlier rounds">
                <h2 className="mb-2.5 text-md font-semibold">Earlier rounds</h2>
                <ol className="flex flex-col gap-3">
                  {info.earlier.map((e) => (
                    <li key={e.round} className="border-l-2 border-line pl-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base">
                        <b className="font-semibold">Round {e.round}</b>
                        {e.decision ? <Pill tone={e.decision === 'approved' ? 'ok' : 'warn'}>{DECISION_WORDS[e.decision]}</Pill> : <Pill tone="neutral">Not answered</Pill>}
                        {e.decidedAt ? (
                          <span className="text-xs text-ink3">
                            {e.decidedByName ? `${e.decidedByName} · ` : ''}
                            {fmtStamp(e.decidedAt, tz)}
                          </span>
                        ) : null}
                      </div>
                      {e.comment ? <p className="mt-1 text-md leading-[1.5] whitespace-pre-wrap text-ink2">{e.comment}</p> : null}
                    </li>
                  ))}
                </ol>
              </Card>
            ) : null}

            <Card aria-label="Your answer">
              {info.state === 'open' ? (
                <form
                  className="flex flex-col gap-3.5"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void decide('approved');
                  }}
                >
                  <div>
                    <h2 className="text-md font-semibold">Your answer</h2>
                    <p className="text-sm text-ink3">This link works until {fmtStamp(info.expiresAt, tz)}.</p>
                  </div>
                  <Field label="Your name" required error={tried && !name.trim() ? 'Please enter your name.' : undefined}>
                    <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
                  </Field>
                  <Field label="Comment" hint="Needed if you are asking for changes. Optional if you approve." error={tried === 'changes' && !comment.trim() ? 'Please say what you would like changed.' : undefined}>
                    <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={4} maxLength={2000} />
                  </Field>
                  {error ? (
                    <p role="alert" className="text-base font-medium text-action-ink">
                      {error}
                    </p>
                  ) : null}
                  <div className="flex flex-col gap-2 sm:flex-row-reverse">
                    <Button type="submit" variant="primary" icon={Check} loading={busy && tried === 'approved'} disabled={busy} className="sm:flex-1">
                      Approve
                    </Button>
                    <Button variant="outline" icon={MessageSquareText} loading={busy && tried === 'changes'} disabled={busy} onClick={() => void decide('changes')} className="sm:flex-1">
                      Ask for changes
                    </Button>
                  </div>
                </form>
              ) : info.state === 'decided' ? (
                <Notice icon={CircleCheck} tone="ok" title={answered ? (info.decision === 'approved' ? 'Thank you. It is approved.' : 'Thank you. Your changes have been sent.') : 'This round has already been answered'}>
                  <p>
                    Round {info.round}: <b className="font-semibold text-ink">{info.decision ? DECISION_WORDS[info.decision] : 'Answered'}</b>
                    {info.decidedByName ? ` by ${info.decidedByName}` : ''}
                    {info.decidedAt ? ` on ${fmtStamp(info.decidedAt, tz)}` : ''}.
                  </p>
                  {info.comment ? <p className="mt-2 rounded-[10px] bg-bg px-3 py-2 text-left whitespace-pre-wrap">{info.comment}</p> : null}
                  <p className="mt-2 text-sm text-ink3">
                    {answered ? `${info.workspace.name} has been told. You can close this page.` : info.superseded ? `${info.workspace.name} has sent a newer version since. This link has been replaced: please use the latest one they sent.` : 'An answer can be given once, and this one is recorded.'}
                  </p>
                  {error ? (
                    <p role="alert" className="mt-2 text-base font-medium text-action-ink">
                      {error}
                    </p>
                  ) : null}
                </Notice>
              ) : (
                <Notice icon={Hourglass} tone="warn" title="This link has expired">
                  <p>
                    It stopped working on {fmtStamp(info.expiresAt, tz)}, and no answer was recorded. Ask {info.workspace.name} to send it again and you will get a link that works.
                  </p>
                  {error ? (
                    <p role="alert" className="mt-2 text-base font-medium text-action-ink">
                      {error}
                    </p>
                  ) : null}
                </Notice>
              )}
            </Card>

            <footer className="flex items-center justify-center gap-1.5 pb-4 text-xs text-ink3">
              <CalendarClock size={13} aria-hidden="true" />
              Sent by {info.workspace.name}. Only this piece of work is shown on this page.
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
