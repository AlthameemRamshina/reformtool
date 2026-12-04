/**
 * /clients/approvals — everything that is with a client: how long it has waited, whether
 * the link was opened, when the link stops working, and what came back.
 *
 *   ?tab=back        what clients answered in the last thirty days
 *   ?client= ?manager= ?age=   filters (age: waiting at least that many days)
 */
import { useMemo, useState } from 'react';
import { Check, Copy, Ellipsis, Hand, MessageSquareReply, Send } from 'lucide-react';
import { useAct, useNow, useView } from '@/data';
import { recordApproval, sendForApproval } from '@/data/actions';
import { dateOfTs, fmtDate, fmtDayMonth, plural } from '@/lib/dates';
import { fmtStamp, timeAgo } from '@/lib/when';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, Card, Combobox, Dialog, DueChip, EmptyState, Field, IconButton, Input, Menu, PageHeader, Pagination, Pill, Segmented, Spacer, StatStrip, Table, Tabs, TBody, Td, Textarea, Th, THead, toast, Toolbar, Tr, usePaged, type ComboOption } from '@/ui';
import { applyWaitingFilters, decidedRows, RECENT_DAYS, waitingRows, type WaitingRow } from './filter';

type TabKey = 'waiting' | 'back';

const AGES: Array<{ value: string; label: string }> = [
  { value: '1', label: 'A day or more' },
  { value: '3', label: '3 days or more' },
  { value: '7', label: 'A week or more' },
];

export function linkFor(token: string): string {
  return `${window.location.origin}/a/${token}`;
}

export function Approvals() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const now = useNow();
  const openTask = useOpenTask();
  const [recording, setRecording] = useState<WaitingRow | null>(null);
  const tab: TabKey = q.get('tab') === 'back' ? 'back' : 'waiting';

  const all = useMemo(() => waitingRows(v), [v]);
  const waiting = useMemo(() => applyWaitingFilters(v, all, q.params), [v, all, q.params]);
  const back = useMemo(() => decidedRows(v, q.params), [v, q.params]);
  const pgWaiting = usePaged(waiting, 25);
  const pgBack = usePaged(back, 25);

  const clients = useMemo<ComboOption[]>(() => {
    const ids = new Map<string, string>();
    for (const r of all) if (r.clientId) ids.set(r.clientId, r.clientName);
    for (const a of v.approvals) if (!ids.has(a.clientId)) ids.set(a.clientId, v.clientLabel(a.clientId)?.name ?? 'Client');
    return [...ids].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [all, v]);
  const managers = useMemo<ComboOption[]>(() => {
    const ids = new Set(all.map((r) => r.managerId).filter((id): id is string => id != null));
    const people: ComboOption[] = [...ids].map((id) => ({ value: id, label: v.name(id), tone: v.user(id)?.tone, avatar: true })).sort((a, b) => a.label.localeCompare(b.label));
    return ids.has(v.me) ? [{ value: 'me', label: 'Me', sub: 'Clients I manage' }, ...people.filter((p) => p.value !== v.me)] : people;
  }, [all, v]);

  const copy = async (token: string) => {
    const link = linkFor(token);
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied', { description: link });
    } catch {
      // No clipboard (an older browser, or the page is not focused): show the link to copy by hand.
      toast(link, { description: 'Copy this link and send it to the client.' });
    }
  };
  const resend = (r: WaitingRow) =>
    run(
      () => sendForApproval(r.task.id),
      (a) => `Round ${a.round} sent again. The link works until ${fmtDate(dateOfTs(a.expiresAt, v.tz))}`,
    );
  const sendFirst = (r: WaitingRow) =>
    run(
      () => sendForApproval(r.task.id),
      (a) => `Round ${a.round} is ready to send. The link works until ${fmtDate(dateOfTs(a.expiresAt, v.tz))}`,
    );

  const oldest = all.reduce((n, r) => Math.max(n, r.days), 0);
  const unopened = all.filter((r) => r.approval && !r.approval.openedAt).length;
  const expired = all.filter((r) => r.approval && r.approval.expiresAt <= now).length;
  const noLink = all.filter((r) => !r.approval).length;
  const filtersOn = q.activeCount(['tab']) > 0;

  return (
    <>
      <PageHeader title="Approvals" sub={`Clients · ${plural(all.length, 'piece')} of work with clients`} />

      <StatStrip
        items={[
          { label: 'Waiting on clients', value: all.length, sub: all.length ? `oldest ${plural(oldest, 'day')}` : 'nothing is with a client' },
          { label: 'Waiting 3 days or more', value: all.filter((r) => r.days >= 3).length, sub: 'time to chase', tone: all.some((r) => r.days >= 3) ? 'bad' : undefined },
          { label: 'Link not opened', value: unopened, sub: 'the client has not looked yet', tone: unopened ? 'warn' : undefined },
          { label: 'Link expired', value: expired, sub: noLink ? `${noLink} sent without a link` : 'send again to renew', tone: expired ? 'bad' : undefined },
          { label: `Came back in ${RECENT_DAYS} days`, value: back.length, sub: `${back.filter((r) => r.approval.decision === 'changes').length} asked for changes` },
        ]}
      />

      <Tabs<TabKey>
        aria-label="Approvals"
        value={tab}
        onChange={(t) => q.set({ tab: t === 'waiting' ? null : t, age: t === 'back' ? null : q.get('age') }, { push: true })}
        tabs={[
          { value: 'waiting', label: 'Waiting on clients', count: waiting.length },
          { value: 'back', label: 'Came back', count: back.length },
        ]}
      />

      <Toolbar>
        {clients.length > 1 ? <Combobox variant="chip" label="Client" value={q.get('client') || null} onChange={(x) => q.set({ client: x })} options={clients} clearable searchable /> : null}
        {managers.length > 1 ? <Combobox variant="chip" label="Account manager" value={q.get('manager') || null} onChange={(x) => q.set({ manager: x })} options={managers} clearable /> : null}
        {tab === 'waiting' ? <Segmented aria-label="Waiting for" size="sm" value={q.get('age')} onChange={(x) => q.set({ age: x || null })} options={[{ value: '', label: 'Any wait' }, ...AGES]} /> : null}
        <Spacer />
        <SaveViewButton suggestedName={tab === 'back' ? 'Approvals that came back' : 'Waiting on clients'} />
      </Toolbar>

      {tab === 'waiting' ? (
        waiting.length === 0 ? (
          <EmptyState
            icon={Hand}
            title={all.length === 0 ? 'Nothing is waiting on a client' : 'Nothing waiting matches these filters'}
            body={all.length === 0 ? 'Work sent to a client for approval is listed here until they answer.' : 'Take a filter off to see more.'}
            action={
              filtersOn ? (
                <Button variant="outline" onClick={() => q.clear(['tab'])}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Card pad={false}>
            <Table aria-label="Waiting on clients">
              <THead>
                <tr>
                  <Th>Work</Th>
                  <Th width="16%">Client</Th>
                  <Th width={84}>Round</Th>
                  <Th width="15%">Sent</Th>
                  <Th width="15%">Opened</Th>
                  <Th width={124}>Waiting</Th>
                  <Th width="14%">Link</Th>
                  <Th width={52} />
                </tr>
              </THead>
              <TBody>
                {pgWaiting.rows.map((r) => {
                  const a = r.approval;
                  const isExpired = a != null && a.expiresAt <= now;
                  return (
                    <Tr key={r.task.id} onClick={() => openTask(r.task.id)} aria-label={r.task.title}>
                      <Td>
                        <span className="block truncate text-base font-semibold">{r.task.title}</span>
                        <span className="block truncate text-xs text-ink3">{[v.board(r.task.boardId)?.name, r.task.type].filter(Boolean).join(' · ')}</span>
                      </Td>
                      <Td>
                        <span className="block truncate">{r.clientName}</span>
                        <span className="block truncate text-xs text-ink3">{v.person(r.managerId)?.name ?? ''}</span>
                      </Td>
                      <Td num>{a ? `Round ${a.round}` : <span className="text-ink3">—</span>}</Td>
                      <Td>
                        {a ? (
                          <>
                            <span className="block truncate">{timeAgo(a.sentAt, now, v.tz)}</span>
                            <span className="block truncate text-xs text-ink3">by {v.person(a.sentBy)?.name ?? 'someone'}</span>
                          </>
                        ) : (
                          <span className="text-ink3">Moved by hand</span>
                        )}
                      </Td>
                      <Td>
                        {!a ? (
                          <span className="text-ink3">No link sent</span>
                        ) : a.openedAt ? (
                          <>
                            <Pill tone="ok">Opened</Pill>
                            <span className="block truncate text-xs text-ink3">
                              {timeAgo(a.openedAt, now, v.tz)} · {plural(a.opens, 'time')}
                            </span>
                          </>
                        ) : (
                          <Pill tone="warn">Not opened</Pill>
                        )}
                      </Td>
                      <Td>
                        <DueChip tone={r.days >= 3 ? 'bad' : 'warn'}>{r.days === 0 ? 'Sent today' : plural(r.days, 'day')}</DueChip>
                      </Td>
                      <Td>{!a ? <span className="text-ink3">—</span> : isExpired ? <Pill tone="bad">Expired {fmtDate(dateOfTs(a.expiresAt, v.tz))}</Pill> : <span className="num text-ink2" title={fmtDate(dateOfTs(a.expiresAt, v.tz))}>Works until {fmtDayMonth(dateOfTs(a.expiresAt, v.tz))}</span>}</Td>
                      <Td align="right">
                        {r.canRun ? (
                          // The menu opens in a portal, but its clicks still bubble to the row through React: stop them here, or choosing an item would also open the task.
                          <span data-row-stop onClick={(e) => e.stopPropagation()}>
                            <Menu
                              trigger={<IconButton icon={Ellipsis} label={`Actions for ${r.task.title}`} size="xs" variant="ghost" />}
                              items={[
                                a && !isExpired && { label: 'Copy the link', icon: Copy, onSelect: () => void copy(a.token) },
                                a ? { label: isExpired ? 'Send again with a new expiry' : 'Send again', icon: Send, onSelect: () => void resend(r) } : { label: 'Make an approval link', icon: Send, onSelect: () => void sendFirst(r) },
                                'separator',
                                { label: 'Record the client’s answer', icon: MessageSquareReply, onSelect: () => setRecording(r) },
                              ]}
                            />
                          </span>
                        ) : null}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <Pagination {...pgWaiting.props} noun="waiting" />
          </Card>
        )
      ) : back.length === 0 ? (
        <EmptyState
          icon={Check}
          title="Nothing has come back lately"
          body={`A client’s answer is listed here for ${RECENT_DAYS} days after it arrives.`}
          action={
            filtersOn ? (
              <Button variant="outline" onClick={() => q.clear(['tab'])}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card pad={false}>
          <Table aria-label="What came back">
            <THead>
              <tr>
                <Th>Work</Th>
                <Th width="15%">Client</Th>
                <Th width={84}>Round</Th>
                <Th width={164}>Answer</Th>
                <Th width="18%">By</Th>
                <Th width="24%">What they said</Th>
                <Th width={130}>When</Th>
              </tr>
            </THead>
            <TBody>
              {pgBack.rows.map(({ approval: a, task, clientName }) => (
                <Tr key={a.id} onClick={task ? () => openTask(task.id) : undefined} aria-label={task?.title ?? 'A task'}>
                  <Td>
                    <span className="block truncate text-base font-semibold">{task?.title ?? 'A task you cannot open'}</span>
                    <span className="block truncate text-xs text-ink3">{task ? [v.board(task.boardId)?.name, task.type].filter(Boolean).join(' · ') : ''}</span>
                  </Td>
                  <Td>{clientName}</Td>
                  <Td num>Round {a.round}</Td>
                  <Td>{a.decision === 'approved' ? <Pill tone="ok">Approved</Pill> : <Pill tone="warn">Changes asked for</Pill>}</Td>
                  <Td>
                    <span className="block truncate">{a.decidedByName || 'The client'}</span>
                    <span className="block truncate text-xs text-ink3">{a.recordedBy ? `recorded by ${v.person(a.recordedBy)?.name ?? 'the team'}` : 'on the link'}</span>
                  </Td>
                  <Td wrap className="text-ink2">
                    {a.comment || <span className="text-ink3">No comment</span>}
                  </Td>
                  <Td className="text-ink3">{a.decidedAt ? fmtStamp(a.decidedAt, v.tz, now) : ''}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination {...pgBack.props} noun="answers" />
        </Card>
      )}

      {recording ? <RecordDialog row={recording} onClose={() => setRecording(null)} /> : null}
    </>
  );
}

/** The client answered on a call or a message: write it down for them. */
function RecordDialog({ row, onClose }: { row: WaitingRow; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const contact = v.client(row.clientId)?.contactName ?? '';
  const [decision, setDecision] = useState<'approved' | 'changes'>('approved');
  const [byName, setByName] = useState(contact);
  const [comment, setComment] = useState('');
  const [tried, setTried] = useState(false);
  const needsComment = decision === 'changes' && !comment.trim();

  const submit = async () => {
    setTried(true);
    if (!byName.trim() || needsComment) return;
    const res = await run(() => recordApproval(row.task.id, decision, { byName, comment }), decision === 'approved' ? 'Recorded: approved' : 'Recorded: changes asked for');
    if (res) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Record the client’s answer"
      description={`${row.task.title} · ${row.clientName}${row.approval ? ` · round ${row.approval.round}` : ''}`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Record answer
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="What they said">
          <Segmented
            aria-label="What they said"
            value={decision}
            onChange={setDecision}
            options={[
              { value: 'approved', label: 'Approved' },
              { value: 'changes', label: 'Asked for changes' },
            ]}
          />
        </Field>
        <Field label="Who at the client" required error={tried && !byName.trim() ? 'Say who at the client decided.' : undefined}>
          <Input value={byName} onChange={(e) => setByName(e.target.value)} />
        </Field>
        <Field label={decision === 'changes' ? 'What they want changed' : 'Anything they added'} required={decision === 'changes'} error={tried && needsComment ? 'Write down what the client wants changed.' : undefined}>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </Field>
        <p className="text-sm text-ink3">{decision === 'approved' ? 'The task moves on from the client stage. The round is marked as recorded by you, not answered on the link.' : 'The task goes back to its owner with the comment. The round is marked as recorded by you.'}</p>
      </div>
    </Dialog>
  );
}
