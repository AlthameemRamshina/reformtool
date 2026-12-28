/**
 * The task drawer's other tabs: what was said, time spent, the client's approval, links to
 * files, and the history. Each one shows only what this person may see and offers only what
 * they may do; the actions refuse on their own as well.
 */
import { useMemo, useState } from 'react';
import { Copy, ExternalLink, Send, Trash2 } from 'lucide-react';
import { isRemote, useAct, useNow, useView } from '@/data';
import { addFileLink, addTaskComment, deleteTaskComment, deleteTime, logTime, recordApproval, removeFileLink, sendForApproval } from '@/data/actions';
import { canEditClient, canEditTask, canSeeTime, mayLogTime } from '@/domain/access';
import { fmtSpans } from '@/domain/spans';
import { liveMinutes, timerState } from '@/domain/timer';
import type { FileLink, ISODate, Task, TaskEvent } from '@/domain/types';
import { fmtDate, fmtDayMonth, fmtDuration, fmtRelative, plural } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { fmtStamp, timeAgo } from '@/lib/when';
import { TimerPanel } from '@/widgets/TaskTimer';
import { TimeEntryFields, TimeEntrySwitch, useTimeEntry } from '@/widgets/TimeEntry';
import { Avatar, Banner, Button, confirm, DateInput, EmptyState, Field, IconButton, Input, Meter, Pill, SectionLabel, Select, Textarea, Timeline, toast, type TimelineItem } from '@/ui';

// ---------------------------------------------------------------- comments

export function CommentsTab({ task }: { task: Task }) {
  const v = useView();
  const run = useAct();
  const now = useNow();
  const [body, setBody] = useState('');
  const list = useMemo(
    () =>
      sortBy(
        v.taskComments.filter((c) => c.taskId === task.id),
        (c) => c.at,
      ),
    [v, task.id],
  );
  const post = async () => {
    if (!body.trim()) return;
    if (await run(() => addTaskComment(task.id, body))) setBody('');
  };
  const remove = async (id: string) => {
    if (!(await confirm({ title: 'Delete this comment?', confirmLabel: 'Delete', danger: true }))) return;
    await run(() => deleteTaskComment(id), 'Comment deleted');
  };
  return (
    <section aria-label="Comments" className="flex flex-col gap-4">
      {list.length === 0 ? (
        <EmptyState compact title="No comments yet" body="Everyone on the task hears about a comment." />
      ) : (
        <ul className="flex flex-col gap-3.5">
          {list.map((c) => {
            const person = v.person(c.authorId);
            const name = person?.name ?? c.authorName ?? 'Someone';
            return (
              <li key={c.id} className="flex gap-2.5">
                <Avatar size="sm" name={name} tone={person?.tone} title="" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 text-base">
                    <b className="font-semibold">{name}</b>
                    <span className="text-xs text-ink3">{timeAgo(c.at, now, v.tz)}</span>
                    <span className="flex-1" />
                    {c.authorId === v.me ? <IconButton icon={Trash2} label="Delete this comment" size="xs" variant="ghost" onClick={() => void remove(c.id)} /> : null}
                  </div>
                  <p className="text-base break-words whitespace-pre-wrap text-ink2">{c.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col gap-2">
        <Textarea aria-label="Write a comment" placeholder="Write a comment" rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="flex justify-end">
          <Button variant="dark" size="sm" disabled={!body.trim()} loading={run.pending} onClick={post}>
            Comment
          </Button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- time

/** May this person log time on the task: the same rule the action applies. */
export function canLogTime(v: ReturnType<typeof useView>, task: Task): boolean {
  if (task.cancelledAt) return false;
  return mayLogTime(v.access, task);
}

export function TimeTab({ task }: { task: Task }) {
  const v = useView();
  const run = useAct();
  // A timer that is running has counted time its entry does not hold yet: the figures here count it.
  const now = useNow(30_000);
  const [date, setDate] = useState<ISODate>(v.today);
  const time = useTimeEntry();
  const [tried, setTried] = useState(false);
  const [note, setNote] = useState('');
  const logs = useMemo(
    () =>
      sortBy(
        v.timeLogs.filter((l) => l.taskId === task.id && canSeeTime(v.access, l.userId, task)),
        { by: (l) => l.date, desc: true },
        { by: (l) => l.at, desc: true },
      ),
    [v, task],
  );
  const total = logs.reduce((n, l) => n + liveMinutes(l, now, v.tz), 0);
  const estimate = task.steps.reduce((n, s) => n + s.estimateMin, 0) || task.estimateMin;
  const everyone = canSeeTime(v.access, '', task);
  const mayLog = canLogTime(v, task);
  const add = async () => {
    setTried(true);
    const given = time.value;
    if (!given) return;
    if (await run(() => logTime(task.id, { date, ...given, note }), `Logged ${fmtDuration(time.total)}`)) {
      time.reset();
      setTried(false);
      setNote('');
    }
  };
  return (
    <section aria-label="Time" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-2 text-base">
          <b className="num text-lg font-semibold">{fmtDuration(total)}</b>
          <span className="text-ink2">
            logged{estimate ? ` against ${fmtDuration(estimate)} estimated` : ''}
            {everyone ? '' : ' · your own entries'}
          </span>
        </div>
        {estimate > 0 ? (
          <div className="flex">
            <Meter value={total} max={estimate} label="Time logged against the estimate" />
          </div>
        ) : null}
      </div>
      <TimerPanel task={task} />
      {mayLog ? (
        <div className="flex flex-col gap-2" role="group" aria-label="Log time by hand">
          <TimeEntrySwitch t={time} className="self-start" />
          <div className="flex flex-wrap items-start gap-2">
            <Field label="Day" className="w-[150px]">
              <DateInput value={date} onChange={(d) => setDate(d || v.today)} max={v.today} />
            </Field>
            <TimeEntryFields t={time} tried={tried} width={time.mode === 'clock' ? 'w-[128px]' : 'w-[110px]'} />
            <Field label="Note" className="min-w-[160px] flex-1">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
            </Field>
            <Button variant="dark" disabled={!tried && !time.value} loading={run.pending} onClick={add} className="mt-[26px]">
              Log time
            </Button>
          </div>
        </div>
      ) : null}
      {logs.length === 0 ? (
        <EmptyState compact title="No time logged" body={mayLog ? 'Log what you spent and it counts against the estimate.' : undefined} />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {logs.map((l) => {
            const p = v.person(l.userId);
            const timer = timerState(l, v.today);
            return (
              <li key={l.id} className="flex items-center gap-2.5 py-2 text-base">
                <Avatar size="sm" name={p?.name ?? null} tone={p?.tone} title="" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p?.name ?? 'Someone'}</span>
                  <span className="block truncate text-xs text-ink3">
                    {fmtRelative(l.date, v.today)}
                    {l.spans?.length ? ` · ${fmtSpans(l.spans)}` : ''}
                    {l.note ? ` · ${l.note}` : ''}
                  </span>
                </span>
                {timer === 'running' ? (
                  <Pill tone="ok" dot>
                    Running
                  </Pill>
                ) : timer === 'paused' ? (
                  <Pill tone="warn">Paused</Pill>
                ) : timer === 'left' ? (
                  <Pill tone="warn">Left running</Pill>
                ) : null}
                <b className="num font-semibold">{fmtDuration(liveMinutes(l, now, v.tz))}</b>
                {l.userId === v.me ? <IconButton icon={Trash2} label={`Remove your ${fmtDuration(liveMinutes(l, now, v.tz))} entry`} size="xs" variant="ghost" onClick={() => void run(() => deleteTime(l.id), 'Time entry removed')} /> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- client approval

export function ApprovalTab({ task, canRun }: { task: Task; canRun: boolean }) {
  const v = useView();
  const run = useAct();
  const now = useNow();
  const [byName, setByName] = useState('');
  const [comment, setComment] = useState('');
  const [tried, setTried] = useState<'' | 'approved' | 'changes'>('');
  const rounds = useMemo(
    () =>
      sortBy(
        v.approvals.filter((a) => a.taskId === task.id),
        { by: (a) => a.round, desc: true },
      ),
    [v, task.id],
  );
  const open = rounds.find((a) => !a.decidedAt);
  const live = !task.cancelledAt && !task.completedAt;
  const hasStage = v.stagesOf(task.boardId).some((s) => s.kind === 'client');
  const client = v.clientLabel(task.clientId)?.name ?? 'the client';
  const link = open ? `${window.location.origin}/a/${open.token}` : '';
  const expired = open ? open.expiresAt < now : false;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy it. Select the link and copy it by hand.');
    }
  };
  const decide = async (decision: 'approved' | 'changes') => {
    setTried(decision);
    if (!byName.trim() || (decision === 'changes' && !comment.trim())) return;
    if (await run(() => recordApproval(task.id, decision, { byName, comment }), decision === 'approved' ? 'Recorded: approved' : 'Recorded: changes asked for')) {
      setByName('');
      setComment('');
      setTried('');
    }
  };

  const history: TimelineItem[] = rounds.map((a) => ({
    title: (
      <span className="flex flex-wrap items-center gap-1.5">
        <b className="font-semibold">Round {a.round}</b>
        {a.decision === 'approved' ? <Pill tone="ok">Approved</Pill> : a.decision === 'changes' ? <Pill tone="bad">Changes asked for</Pill> : <Pill tone="warn">Waiting for {client}</Pill>}
        {a.decidedByName ? <span className="text-ink2">by {a.decidedByName}</span> : null}
      </span>
    ),
    body: a.comment ? <span className="whitespace-pre-wrap">“{a.comment}”</span> : undefined,
    meta: [
      `Sent ${fmtStamp(a.sentAt, v.tz, now)}${a.sentBy ? ` by ${v.name(a.sentBy)}` : ''}`,
      a.decidedAt ? `decided ${fmtStamp(a.decidedAt, v.tz, now)}` : a.opens ? `opened ${plural(a.opens, 'time')}` : 'not opened yet',
      a.recordedBy ? `recorded by ${v.name(a.recordedBy)} on the client’s word` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    tone: a.decision === 'approved' ? 'ok' : a.decision === 'changes' ? 'bad' : 'muted',
  }));

  return (
    <section aria-label="Approval" className="flex flex-col gap-4">
      {open ? (
        <Banner tone={expired ? 'warn' : 'info'} title={`Round ${open.round} is with ${client}`}>
          Sent {fmtStamp(open.sentAt, v.tz, now)}. {expired ? 'The link has expired: send it again for a fresh one.' : `The link works until ${fmtStamp(open.expiresAt, v.tz, now)}.`} {open.opens ? `Opened ${plural(open.opens, 'time')}.` : 'Not opened yet.'}
        </Banner>
      ) : rounds.length === 0 ? (
        <p className="text-base text-ink2">This has not been sent to {client} yet.</p>
      ) : null}

      {canRun && live && !hasStage ? <Banner tone="warn">This board has no client approval stage. Add one in Settings to send work to clients.</Banner> : null}

      {canRun && open && isRemote() ? (
        // The page a client opens from the link reads this browser's own data, so it has nothing to show until it is connected to the database.
        <Banner tone="warn" title="The client’s own link is not switched on yet">
          Send the work to {client} as you do today, and record their answer below. The link that lets a client approve without signing in follows.
        </Banner>
      ) : canRun && open ? (
        <Field label="The client’s link" hint="Anyone with this link can approve the work or ask for changes, without signing in.">
          <Input readOnly value={link} onFocus={(e) => e.target.select()} right={<IconButton icon={Copy} label="Copy the link" size="xs" variant="ghost" onClick={() => void copy()} />} />
        </Field>
      ) : null}

      {canRun && live && hasStage ? (
        <div>
          <Button variant="dark" icon={Send} loading={run.pending} onClick={() => void run(() => sendForApproval(task.id), open ? 'Sent again, with a fresh link' : `Sent to ${client} for approval`)}>
            {open ? 'Send again' : rounds.length ? 'Send another round' : 'Send for approval'}
          </Button>
        </div>
      ) : null}

      {canRun && live ? (
        <div className="flex flex-col gap-3 rounded-card border border-line px-4 py-3.5">
          <SectionLabel>Record what the client said</SectionLabel>
          <p className="-mt-1 text-sm text-ink2">For an answer that came on a call or a message instead of the link.</p>
          <Field label="Who at the client" required error={tried && !byName.trim() ? 'Say who at the client decided.' : undefined}>
            <Input value={byName} onChange={(e) => setByName(e.target.value)} />
          </Field>
          <Field label="What they said" error={tried === 'changes' && !comment.trim() ? 'Write down what the client wants changed.' : undefined}>
            <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" disabled={run.pending} onClick={() => void decide('approved')}>
              They approved it
            </Button>
            <Button size="sm" disabled={run.pending} onClick={() => void decide('changes')}>
              They want changes
            </Button>
          </div>
        </div>
      ) : null}

      {history.length ? (
        <div className="flex flex-col gap-2.5">
          <SectionLabel>Rounds</SectionLabel>
          <Timeline items={history} />
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- files

const KIND: Record<FileLink['kind'], string> = { drive: 'Drive folder', final: 'Final file', reference: 'Reference', screenshot: 'Screenshot', bill: 'Bill' };
const KINDS = Object.keys(KIND) as Array<FileLink['kind']>;

export function FilesTab({ task }: { task: Task }) {
  const v = useView();
  const run = useAct();
  const now = useNow();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<FileLink['kind']>('drive');
  const [tried, setTried] = useState(false);
  const files = useMemo(
    () =>
      sortBy(
        v.fileLinks.filter((f) => f.taskId === task.id),
        { by: (f) => f.at, desc: true },
      ),
    [v, task.id],
  );
  const client = v.client(task.clientId);
  const manages = client != null && canEditClient(v.access, client);
  const badUrl = !/^https?:\/\//i.test(url.trim());
  const add = async () => {
    setTried(true);
    if (!name.trim() || badUrl) return;
    if (await run(() => addFileLink({ clientId: task.clientId, taskId: task.id, name, url, kind }), 'Link added')) {
      setName('');
      setUrl('');
      setTried(false);
    }
  };
  return (
    <section aria-label="Files" className="flex flex-col gap-4">
      {files.length === 0 ? (
        <EmptyState compact title="No files linked" body="Paste a link to the working folder or the final file. Files stay where they are; this keeps the way to them." />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2.5 py-2 text-base">
              <span className="min-w-0 flex-1">
                <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1.5 font-medium hover:underline">
                  <span className="truncate">{f.name}</span>
                  <ExternalLink size={12} aria-hidden="true" className="flex-none text-ink3" />
                </a>
                <span className="block truncate text-xs text-ink3">
                  {v.name(f.addedBy)} · {timeAgo(f.at, now, v.tz)}
                </span>
              </span>
              <Pill>{KIND[f.kind]}</Pill>
              {f.addedBy === v.me || manages ? <IconButton icon={Trash2} label={`Remove the link to ${f.name}`} size="xs" variant="ghost" onClick={() => void run(() => removeFileLink(f.id), 'Link removed')} /> : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 rounded-card border border-line px-4 py-3.5">
        <SectionLabel>Add a link</SectionLabel>
        <div className="grid grid-cols-[1fr_150px] gap-2">
          <Field label="Name" error={tried && !name.trim() ? 'Give the file a name.' : undefined}>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Kind">
            <Select value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: KIND[k] }))} />
          </Field>
        </div>
        <Field label="Link" error={tried && badUrl ? 'Paste the full link, starting with https://' : undefined}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
        <div>
          <Button size="sm" variant="dark" loading={run.pending} onClick={add}>
            Add link
          </Button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- history

/** An event's text with its raw dates said as dates. */
function eventWords(text: string, today: ISODate): string {
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => (d.slice(0, 4) === today.slice(0, 4) ? fmtDayMonth(d) : fmtDate(d)));
}

function eventTone(e: TaskEvent, doneStage: (id: string | undefined) => boolean): TimelineItem['tone'] {
  if (e.kind === 'cancelled' || e.kind === 'review') return 'bad';
  if (e.kind === 'approval_decided') return /approved/.test(e.text) ? 'ok' : 'bad';
  if (e.kind === 'stage') return doneStage(e.toStageId) ? 'ok' : undefined;
  if (e.kind === 'time' || e.kind === 'edited' || e.kind === 'approval_opened') return 'muted';
  return undefined;
}

export function HistoryTab({ task }: { task: Task }) {
  const v = useView();
  const now = useNow();
  const items = useMemo<TimelineItem[]>(
    () =>
      sortBy(
        v.taskEvents.filter((e) => e.taskId === task.id),
        { by: (e) => e.at, desc: true },
      ).map((e) => ({
        title: eventWords(e.text, v.today),
        meta: [fmtStamp(e.at, v.tz, now), e.actorId ? v.name(e.actorId) : ''].filter(Boolean).join(' · '),
        tone: eventTone(e, (id) => (id ? v.kindOf(id) === 'done' : false)),
      })),
    [v, task.id, now],
  );
  return (
    <section aria-label="History" className="flex flex-col gap-3">
      {items.length === 0 ? <EmptyState compact title="Nothing has happened to this task yet" /> : <Timeline items={items} />}
    </section>
  );
}
