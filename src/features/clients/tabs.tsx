/**
 * The quieter tabs of a client's page: Overview, Tasks, Files, Notes and Billing.
 * Deliverables, Plan and Retainer have files of their own.
 */
import { useMemo, useState } from 'react';
import { ArrowUpRight, ExternalLink, FolderOpen, Link2, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { isLive, useAct, useNow, useView } from '@/data';
import { addClientNote, addFileLink, deleteClientNote, removeFileLink, updateClient, updateClientNote } from '@/data/actions';
import { currentRetainer, invoiceInfo, taskInfo } from '@/data/select';
import { canEditClient, canEditInvoice } from '@/domain/access';
import { suggestGstMode, unallocated, type InvoiceState } from '@/domain/billing';
import { waitingDays } from '@/domain/tasks';
import type { Client, FileLink, Task } from '@/domain/types';
import { addDays, dateOfTs, fmtDate, fmtMonth, fmtMonthShort, plural } from '@/lib/dates';
import { byCurrency, CURRENCIES, fmtMoney } from '@/lib/money';
import { fmtPhone, normalizePhone, sortBy } from '@/lib/util';
import { timeAgo } from '@/lib/when';
import NewTaskDialog from '@/features/projects/NewTaskDialog';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { Avatar, BoardChip, Button, buttonClass, Card, CardHeader, Checkbox, confirm, DL, DueChip, EmptyState, Field, IconButton, Input, LinkButton, linkClass, ListRow, Pagination, Pill, promptText, Segmented, Select, Spacer, StatStrip, Table, TBody, Td, Textarea, Th, THead, Timeline, toast, Toolbar, Tr, usePaged, Who, type PillTone } from '@/ui';
import { MonthGlance, NextUp, useClientMonth } from './Deliverables';
import { lastDayOf } from './month';
import { RetainerPill } from './parts';

const GST_WORDS = { cgst_sgst: 'With GST: CGST + SGST', igst: 'With GST: IGST', none: 'Without GST' } as const;

// ---------------------------------------------------------------- overview

export function Overview({ client }: { client: Client }) {
  const v = useView();
  const now = useNow();
  const openTask = useOpenTask();
  const money = v.can('clients.money');
  const cm = useClientMonth(v, client.id, v.month);
  const info = currentRetainer(v, client.id);
  const tasks = useMemo(() => v.tasks.filter((t) => t.clientId === client.id), [v, client.id]);

  const waiting = useMemo(
    () =>
      sortBy(
        tasks.flatMap((t) => {
          const days = waitingDays(t, v.kindOf(t.stageId), v.today, v.tz);
          return days == null ? [] : [{ task: t, days }];
        }),
        { by: (x) => x.days, desc: true },
      ),
    [tasks, v],
  );
  const openRound = useMemo(() => new Map(v.approvals.filter((a) => !a.decidedAt).map((a) => [a.taskId, a])), [v]);
  const events = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    return sortBy(
      v.taskEvents.filter((e) => byId.has(e.taskId)),
      { by: (e) => e.at, desc: true },
    )
      .slice(0, 8)
      .map((e) => ({ event: e, task: byId.get(e.taskId)! }));
  }, [tasks, v]);

  const manager = v.person(client.accountManagerId);
  const industry = v.industries.find((i) => i.id === client.industryId)?.name;
  const gst = suggestGstMode(v.tenant, { country: client.country, stateCode: client.stateCode }, client.billsWithGst);
  const r = info?.retainer;
  const pause = r?.pauses.find((p) => p.from <= v.today && (p.to == null || p.to >= v.today));
  const billing = (money || v.can('invoices.view')) && isLive('/clients/invoices');

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-4">
      <div className="flex min-w-0 flex-col gap-4">
        <Card aria-label="About this client">
          <CardHeader title="About" />
          <DL
            cols={3}
            items={[
              { label: 'Contact', value: client.contactName || 'Not set' },
              { label: 'Phone', value: client.contactPhone ? <span className="num">{fmtPhone(normalizePhone(client.contactPhone))}</span> : 'Not set' },
              {
                label: 'Email',
                value: client.contactEmail ? (
                  <a href={`mailto:${client.contactEmail}`} className={linkClass({})}>
                    {client.contactEmail}
                  </a>
                ) : (
                  'Not set'
                ),
              },
              { label: 'Account manager', value: manager ? <Who name={manager.name} tone={manager.tone} size="sm" sub={manager.title} /> : 'Nobody yet' },
              { label: 'Client since', value: fmtDate(client.since) },
              { label: 'Industry', value: industry ?? 'Not set' },
              { label: 'Where', value: [client.city, client.country].filter(Boolean).join(', ') || 'Not set' },
              // How the client is billed is for the people who handle its money or its invoices.
              billing ? { label: 'Billed in', value: `${CURRENCIES[client.currency].name} · ${GST_WORDS[gst]}` } : null,
              billing && client.gstin ? { label: 'GSTIN', value: <span className="num">{client.gstin}</span> } : null,
              billing && client.billingAddress ? { label: 'Billing address', value: client.billingAddress, wide: true } : null,
            ]}
          />
        </Card>

        <Card pad={false} aria-label="Waiting on the client">
          <CardHeader
            className="px-[18px] pt-[18px]"
            title="Waiting on the client"
            sub={waiting.length ? `${plural(waiting.length, 'piece')} of work ${waiting.length === 1 ? 'is' : 'are'} with ${client.contactName || 'the client'} · the oldest for ${plural(waiting[0].days, 'day')}` : 'Nothing is with the client right now.'}
            action={
              waiting.length && isLive('/clients/approvals') ? (
                <Link to={`/clients/approvals?client=${client.id}`} className={linkClass({})}>
                  Approvals
                </Link>
              ) : undefined
            }
          />
          {waiting.length ? (
            <div role="list">
              {waiting.slice(0, 8).map(({ task, days }) => {
                const round = openRound.get(task.id);
                return (
                  <div role="listitem" key={task.id}>
                    <ListRow onClick={() => openTask(task.id)} className="gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{task.title}</span>
                        <span className="block truncate text-xs text-ink3">{round ? `Round ${round.round} · ${round.openedAt ? `opened ${timeAgo(round.openedAt, now, v.tz)}` : 'link not opened yet'}` : 'No approval link was sent'}</span>
                      </span>
                      <DueChip tone={days >= 3 ? 'bad' : 'warn'}>{days === 0 ? 'Sent today' : `Waiting ${plural(days, 'day')}`}</DueChip>
                    </ListRow>
                  </div>
                );
              })}
            </div>
          ) : null}
        </Card>

        <Card aria-label="Recent activity">
          <CardHeader title="Recent activity" sub="The latest on this client’s tasks" />
          {events.length ? (
            <Timeline
              items={events.map(({ event, task }) => ({
                title: event.text,
                meta: [task.title, v.person(event.actorId)?.name, timeAgo(event.at, now, v.tz)].filter(Boolean).join(' · '),
                tone: event.kind === 'cancelled' ? ('bad' as const) : event.kind === 'approval_decided' ? ('ok' as const) : undefined,
              }))}
            />
          ) : (
            <p className="text-sm text-ink3">Nothing has happened on this client’s tasks yet.</p>
          )}
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <Card aria-label="Retainer">
          <CardHeader
            title="Retainer"
            action={
              <Link to={`/clients/${client.id}?tab=retainer`} className={linkClass({})}>
                Open
              </Link>
            }
            className="mb-2"
          />
          {r && info ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <b className="min-w-0 flex-1 truncate text-base font-semibold">{r.name}</b>
                <RetainerPill info={info} />
              </div>
              <div className="num text-sm text-ink2">
                {fmtDate(r.startOn)} to {fmtDate(lastDayOf(r))}
                {money ? (r.amount > 0 ? ` · ${fmtMoney(r.amount, r.currency)}${r.cycle === 'monthly' ? ' a month' : ' once'}` : ' · fee not set') : ''}
              </div>
              {info.state === 'lapsed' ? <p className="text-sm text-action-ink">Its last day has passed and it has not been renewed. No tasks are created until it is.</p> : null}
              {info.state === 'paused' && pause ? (
                <p className="text-sm text-ink2">
                  Paused since {fmtDate(pause.from)}
                  {pause.to ? `, back on ${fmtDate(addDays(pause.to, 1))}` : ', with no end date yet'}
                  {pause.reason ? `: ${pause.reason}` : '.'}
                </p>
              ) : null}
              {info.state === 'active' && info.renewalDue ? <p className="text-sm text-ink2">Inside the {v.tenant.settings.renewalReminderDays}-day reminder window: time to talk about renewing.</p> : null}
              {info.state === 'upcoming' ? <p className="text-sm text-ink2">Nothing is owed until it starts.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-ink3">No retainer yet. Nothing is owed and no tasks are created.</p>
          )}
        </Card>

        {cm ? (
          <MonthGlance
            m={cm.m}
            cover={cm.cover}
            action={
              <Link to={`/clients/${client.id}?tab=deliverables`} className={linkClass({})}>
                Deliverables
              </Link>
            }
          />
        ) : null}
        {cm && cm.m.carry.stillOpen > 0 ? (
          <Card aria-label="Carried over">
            <p className="text-base">
              <b className="font-semibold text-action-ink">{plural(cm.m.carry.stillOpen, 'task')}</b> from earlier months {cm.m.carry.stillOpen === 1 ? 'is' : 'are'} still open.{' '}
              <Link to={`/clients/${client.id}?tab=deliverables`} className={linkClass({})}>
                See what happened to each
              </Link>
            </p>
          </Card>
        ) : null}
        <NextUp client={client} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tasks

type Show = 'open' | 'done' | 'dropped' | 'all';
const isShow = (s: string): s is Show => s === 'open' || s === 'done' || s === 'dropped' || s === 'all';
/** Where the work came from: the plan, or asked for on top of it (extras and one-offs). */
type From = '' | 'plan' | 'extra';
const isFrom = (s: string): s is From => s === 'plan' || s === 'extra';

export function TasksTab({ client }: { client: Client }) {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const [adding, setAdding] = useState(false);
  const raw = q.get('show');
  const show: Show = isShow(raw) ? raw : 'open';
  const fromRaw = q.get('from');
  const from: From = isFrom(fromRaw) ? fromRaw : '';

  const mine = useMemo(() => v.tasks.filter((t) => t.clientId === client.id), [v, client.id]);
  const all = useMemo(() => (from ? mine.filter((t) => (t.origin === 'plan') === (from === 'plan')) : mine), [mine, from]);
  const groups = useMemo(() => {
    const open = sortBy(
      all.filter((t) => !t.completedAt && !t.cancelledAt),
      (t) => t.dueOn,
      (t) => t.title,
    );
    const done = sortBy(
      all.filter((t) => t.completedAt && !t.cancelledAt),
      { by: (t) => t.completedAt ?? '', desc: true },
    );
    const dropped = sortBy(
      all.filter((t) => t.cancelledAt),
      { by: (t) => t.cancelledAt ?? '', desc: true },
    );
    return { open, done, dropped, all: sortBy(all, { by: (t) => t.workMonth, desc: true }, (t) => t.dueOn) };
  }, [all]);
  const rows: Task[] = groups[show];
  const pg = usePaged(rows, 25);

  return (
    <>
      <Toolbar>
        <Segmented<Show>
          aria-label="Which tasks"
          size="sm"
          value={show}
          onChange={(s) => q.set({ show: s === 'open' ? null : s })}
          options={[
            { value: 'open', label: 'Open', count: groups.open.length },
            { value: 'done', label: 'Done', count: groups.done.length },
            { value: 'dropped', label: 'Dropped', count: groups.dropped.length },
            { value: 'all', label: 'All', count: groups.all.length },
          ]}
        />
        <Segmented<From>
          aria-label="Where the work came from"
          size="sm"
          value={from}
          onChange={(x) => q.set({ from: x || null })}
          options={[
            { value: '', label: 'All work' },
            { value: 'plan', label: 'From the plan' },
            { value: 'extra', label: 'Extras' },
          ]}
        />
        <Spacer />
        <Link to={`/projects?client=${client.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
          Open in Projects
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
        {v.can('tasks.create') && !client.archivedAt ? (
          <Button variant="outline" size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Add an extra
          </Button>
        ) : null}
      </Toolbar>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            compact
            title={mine.length === 0 ? `No tasks for ${client.name} yet` : all.length === 0 ? (from === 'extra' ? 'No extras for this client' : 'Nothing from the plan yet') : show === 'open' ? `Nothing ${from === 'extra' ? 'extra ' : ''}is open for this client` : `No ${show === 'all' ? '' : `${show} `}${from === 'extra' ? 'extras' : 'tasks'}`}
            body={mine.length === 0 ? 'Tasks are created from the plan each month, or added as extras.' : undefined}
          />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label={`Tasks for ${client.name}`}>
            <THead>
              <tr>
                <Th>Task</Th>
                <Th width="15%">Board</Th>
                <Th width="16%">Stage</Th>
                <Th width="18%">With</Th>
                <Th width={132}>Due</Th>
                <Th width={128}>Month</Th>
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((t) => {
                const info = taskInfo(v, t);
                return (
                  <Tr key={t.id} onClick={() => openTask(t.id)}>
                    <Td>
                      <span className="block truncate text-base font-semibold">{t.title}</span>
                      <span className="block truncate text-xs text-ink3">{[t.type, t.origin === 'plan' ? 'From the plan' : t.origin === 'extra' ? 'Extra' : 'One-off'].filter(Boolean).join(' · ')}</span>
                    </Td>
                    <Td>{info.board ? <BoardChip color={info.board.color}>{info.board.name}</BoardChip> : null}</Td>
                    <Td>{t.cancelledAt ? <Pill tone="neutral">Dropped</Pill> : t.completedAt ? <Pill tone="ok">Done</Pill> : <span className="truncate">{info.stage?.name ?? ''}</span>}</Td>
                    <Td>{info.responsible ? <Who name={info.responsible.name} tone={info.responsible.tone} size="sm" /> : info.unassigned ? <Pill tone="warn">Nobody has it</Pill> : <span className="text-ink3">—</span>}</Td>
                    <Td>
                      <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
                    </Td>
                    <Td>
                      <span className="num">{fmtMonthShort(t.workMonth)}</span>
                      {info.carried ? (
                        <Pill tone="bad" className="ml-1.5">
                          Carried
                        </Pill>
                      ) : null}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="tasks" />
        </Card>
      )}

      <NewTaskDialog open={adding} onOpenChange={setAdding} defaults={{ clientId: client.id, origin: 'extra', workMonth: v.month }} lockClient />
    </>
  );
}

// ---------------------------------------------------------------- files

const KIND_LABEL: Record<FileLink['kind'], string> = { drive: 'Drive folder', final: 'Final file', reference: 'Reference', screenshot: 'Screenshot', bill: 'Bill' };
const KIND_OPTIONS = (Object.keys(KIND_LABEL) as Array<FileLink['kind']>).map((k) => ({ value: k, label: KIND_LABEL[k] }));

export function FilesTab({ client }: { client: Client }) {
  const v = useView();
  const run = useAct();
  const now = useNow();
  const openTask = useOpenTask();
  const mayEdit = canEditClient(v.access, client);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<FileLink['kind']>('reference');
  const [tried, setTried] = useState(false);

  const files = useMemo(
    () =>
      sortBy(
        v.fileLinks.filter((f) => f.clientId === client.id),
        { by: (f) => f.at, desc: true },
      ),
    [v, client.id],
  );
  const taskTitle = useMemo(() => new Map(v.tasks.map((t) => [t.id, t.title])), [v]);
  const badUrl = !/^https?:\/\//i.test(url.trim());

  const add = async () => {
    setTried(true);
    if (!name.trim() || badUrl) return;
    const row = await run(() => addFileLink({ clientId: client.id, taskId: null, name, url, kind }), 'Link added');
    if (row) {
      setName('');
      setUrl('');
      setTried(false);
    }
  };
  const remove = async (f: FileLink) => {
    if (!(await confirm({ title: `Remove “${f.name}”?`, body: 'Only the link is removed here. The file itself stays where it is.', confirmLabel: 'Remove', danger: true }))) return;
    await run(() => removeFileLink(f.id), 'Link removed');
  };
  const setDrive = async () => {
    const next = await promptText({ title: 'Drive folder', label: 'Link to the folder', initial: client.driveUrl ?? '', placeholder: 'https://', confirmLabel: 'Save link' });
    if (next == null) return;
    if (next && !/^https?:\/\//i.test(next)) {
      toast.error('Paste the full link, starting with https://');
      return;
    }
    await run(() => updateClient(client.id, { driveUrl: next || null }), next ? 'Drive folder linked' : 'Drive link removed');
  };

  return (
    <>
      <Card className="flex flex-row items-center gap-3.5" aria-label="Drive folder">
        <span className="grid size-10 flex-none place-items-center rounded-[11px] bg-line2 text-ink2">
          <FolderOpen size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-md font-semibold">Drive folder</div>
          <div className="truncate text-sm text-ink3">{client.driveUrl ?? 'No folder is linked. Files live in Drive; this page keeps the links to them.'}</div>
        </div>
        {client.driveUrl ? (
          <a href={client.driveUrl} target="_blank" rel="noreferrer noopener" className={buttonClass({ variant: 'dark', size: 'sm' })}>
            Open the folder
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        ) : null}
        {mayEdit ? (
          <Button variant="outline" size="sm" icon={Link2} onClick={setDrive}>
            {client.driveUrl ? 'Change link' : 'Link a folder'}
          </Button>
        ) : null}
      </Card>

      {mayEdit ? (
        <Card aria-label="Add a link">
          <form
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_160px_auto] items-start gap-2.5"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <Field label="Name" error={tried && !name.trim() ? 'Give the file a name.' : undefined}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Brand guidelines" />
            </Field>
            <Field label="Link" error={tried && badUrl ? 'Paste the full link, starting with https://' : undefined}>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
            </Field>
            <Field label="Kind">
              <Select value={kind} onChange={setKind} options={KIND_OPTIONS} />
            </Field>
            <div className="pt-[22px]">
              <Button type="submit" variant="dark" icon={Plus} loading={run.pending}>
                Add link
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {files.length === 0 ? (
        <Card>
          <EmptyState compact title="No links yet" body="Links added here, and files attached to this client’s tasks, are listed together." />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label={`Files for ${client.name}`}>
            <THead>
              <tr>
                <Th>File</Th>
                <Th width={128}>Kind</Th>
                <Th width="26%">On</Th>
                <Th width="18%">Added by</Th>
                <Th width={112}>When</Th>
                <Th width={52} />
              </tr>
            </THead>
            <TBody>
              {files.map((f) => (
                <tr key={f.id} className="border-b border-line2">
                  <Td>
                    <a href={f.url} target="_blank" rel="noreferrer noopener" className={linkClass({ className: 'max-w-full' })}>
                      <span className="truncate">{f.name}</span>
                      <ExternalLink size={12} aria-hidden="true" className="flex-none" />
                    </a>
                  </Td>
                  <Td>
                    <Pill tone={f.kind === 'final' ? 'ok' : 'neutral'}>{KIND_LABEL[f.kind]}</Pill>
                  </Td>
                  <Td>{f.taskId ? taskTitle.has(f.taskId) ? <LinkButton onClick={() => openTask(f.taskId!)}>{taskTitle.get(f.taskId)}</LinkButton> : <span className="text-ink3">A task you cannot open</span> : <span className="text-ink3">The client</span>}</Td>
                  <Td>{v.person(f.addedBy)?.name ?? '—'}</Td>
                  <Td className="text-ink3">{timeAgo(f.at, now, v.tz)}</Td>
                  <Td align="right">{f.addedBy === v.me || mayEdit ? <IconButton icon={Trash2} label={`Remove ${f.name}`} size="xs" variant="ghost" onClick={() => void remove(f)} /> : null}</Td>
                </tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------- notes

export function NotesTab({ client }: { client: Client }) {
  const v = useView();
  const run = useAct();
  const now = useNow();
  const mayEdit = canEditClient(v.access, client);
  const all = v.scope('clients.edit') === 'all';
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);

  const notes = useMemo(
    () =>
      sortBy(
        v.clientNotes.filter((n) => n.clientId === client.id),
        { by: (n) => (n.pinned ? 1 : 0), desc: true },
        { by: (n) => n.at, desc: true },
      ),
    [v, client.id],
  );

  const add = async () => {
    if (!body.trim()) return;
    const row = await run(() => addClientNote(client.id, body, pinned), 'Note added');
    if (row) {
      setBody('');
      setPinned(false);
    }
  };

  return (
    <>
      {mayEdit ? (
        <Card aria-label="Add a note">
          <form
            className="flex flex-col gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <Field label="New note" hint="For the team only. Clients never see notes.">
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="How they like to work, who signs off, what to remember" />
            </Field>
            <div className="flex items-center gap-3">
              <Checkbox checked={pinned} onChange={setPinned} label="Pin to the top" />
              <span className="flex-1" />
              <Button type="submit" variant="dark" icon={Plus} loading={run.pending} disabled={!body.trim()}>
                Add note
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {notes.length === 0 ? (
        <Card>
          <EmptyState compact title="No notes yet" body={mayEdit ? 'Write down what the next person on this account should know.' : 'The account manager has not written any notes for this client.'} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Notes">
          {notes.map((n) => {
            const author = v.person(n.authorId);
            const mine = n.authorId === v.me;
            return (
              <li key={n.id}>
                <Card className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Avatar name={author?.name ?? null} tone={author?.tone} size="sm" title="" />
                    <b className="text-base font-semibold">{author?.name ?? 'Someone who has left'}</b>
                    <span className="text-xs text-ink3">{timeAgo(n.at, now, v.tz)}</span>
                    {n.pinned ? (
                      <Pill tone="yellow" icon={Pin}>
                        Pinned
                      </Pill>
                    ) : null}
                    <span className="flex-1" />
                    {mayEdit ? <IconButton icon={n.pinned ? PinOff : Pin} label={n.pinned ? 'Unpin this note' : 'Pin this note'} size="xs" variant="ghost" onClick={() => void run(() => updateClientNote(n.id, { pinned: !n.pinned }))} /> : null}
                    {mayEdit && mine ? (
                      <IconButton
                        icon={Pencil}
                        label="Edit this note"
                        size="xs"
                        variant="ghost"
                        onClick={async () => {
                          const next = await promptText({ title: 'Edit note', label: 'Note', initial: n.body, multiline: true, required: true });
                          if (next != null && next !== n.body) await run(() => updateClientNote(n.id, { body: next }), 'Note saved');
                        }}
                      />
                    ) : null}
                    {mayEdit && (mine || all) ? (
                      <IconButton
                        icon={Trash2}
                        label="Delete this note"
                        size="xs"
                        variant="ghost"
                        onClick={async () => {
                          if (await confirm({ title: 'Delete this note?', body: 'It cannot be brought back.', confirmLabel: 'Delete', danger: true })) await run(() => deleteClientNote(n.id), 'Note deleted');
                        }}
                      />
                    ) : null}
                  </div>
                  <p className="text-base leading-[1.5] whitespace-pre-wrap">{n.body}</p>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------- billing

const INVOICE_STATE: Record<InvoiceState, { label: string; tone: PillTone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  unpaid: { label: 'Unpaid', tone: 'info' },
  part_paid: { label: 'Part paid', tone: 'warn' },
  overdue: { label: 'Overdue', tone: 'bad' },
  paid: { label: 'Paid', tone: 'ok' },
};

/** Shown only with `invoices.view`. `v.invoices` already holds only the invoices this person may see. */
export function BillingTab({ client }: { client: Client }) {
  const v = useView();
  const navigate = useNavigate();
  const rows = useMemo(
    () =>
      sortBy(
        v.invoices.filter((i) => i.clientId === client.id),
        { by: (i) => i.invoiceDate ?? dateOfTs(i.createdAt, v.tz), desc: true },
      ).map((i) => invoiceInfo(v, i)),
    [v, client.id],
  );
  const owed = byCurrency(rows.filter((r) => r.due > 0).map((r) => ({ amount: r.due, currency: r.invoice.currency })));
  const overdue = rows.filter((r) => r.state === 'overdue');
  const overdueSum = byCurrency(overdue.map((r) => ({ amount: r.due, currency: r.invoice.currency })));
  const onAccount = byCurrency(v.receipts.filter((r) => r.clientId === client.id).map((r) => ({ amount: unallocated(r, v.allocations), currency: r.currency })));
  const words = (sums: ReturnType<typeof byCurrency>) => (sums.length ? sums.map((s) => fmtMoney(s.amount, s.currency)).join(' + ') : fmtMoney(0, client.currency));
  const drafts = rows.filter((r) => r.state === 'draft').length;

  return (
    <>
      <Toolbar>
        <span className="text-sm text-ink3">
          {plural(rows.length, 'invoice')}
          {drafts ? ` · ${plural(drafts, 'draft')} waiting to be approved` : ''}
        </span>
        <Spacer />
        <Link to={`/clients/invoices?client=${client.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
          All invoices
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
        {canEditInvoice(v.access, { clientId: client.id }) && !client.archivedAt ? (
          <Link to={`/clients/invoices/new?clientId=${client.id}`} className={buttonClass({ variant: 'outline', size: 'sm' })}>
            <Plus size={15} aria-hidden="true" />
            New invoice
          </Link>
        ) : null}
      </Toolbar>

      <StatStrip
        items={[
          { label: 'Outstanding', value: <span data-testid="billing-outstanding">{words(owed)}</span>, sub: owed.length ? `on ${plural(rows.filter((r) => r.due > 0).length, 'invoice')}` : 'nothing is owed' },
          { label: 'Overdue', value: words(overdueSum), sub: overdue.length ? `${plural(overdue.length, 'invoice')} past the due date` : 'nothing is late', tone: overdue.length ? 'bad' : undefined },
          { label: 'Money on account', value: words(onAccount), sub: onAccount.length ? 'received and not yet set against an invoice' : 'every receipt is applied' },
        ]}
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState compact title="No invoices for this client yet" body="A retainer’s invoice is drafted each month on its billing day." />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label={`Invoices for ${client.name}`}>
            <THead>
              <tr>
                <Th>Invoice</Th>
                <Th width={124}>Date</Th>
                <Th width="20%">For</Th>
                <Th width={132} align="right">
                  Total
                </Th>
                <Th width={132} align="right">
                  Still due
                </Th>
                <Th width={148}>State</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const inv = r.invoice;
                const s = INVOICE_STATE[r.state];
                return (
                  <Tr key={inv.id} onClick={() => navigate(`/clients/invoices/${inv.id}`)}>
                    <Td>
                      <span className="num font-semibold">{inv.number ?? 'Not numbered yet'}</span>
                    </Td>
                    <Td num>{inv.invoiceDate ? fmtDate(inv.invoiceDate) : <span className="text-ink3">On approval</span>}</Td>
                    <Td className="text-ink2">{inv.period ? `Retainer · ${fmtMonth(inv.period)}` : inv.origin === 'extra' ? 'Extra work' : inv.origin === 'quotation' ? 'From a quotation' : 'Raised by hand'}</Td>
                    <Td num align="right">
                      {fmtMoney(r.totals.total, inv.currency)}
                    </Td>
                    <Td num align="right">
                      {r.due > 0 ? <b className="font-semibold">{fmtMoney(r.due, inv.currency)}</b> : <span className="text-ink3">—</span>}
                    </Td>
                    <Td>
                      <Pill tone={s.tone}>{r.state === 'overdue' ? `Overdue · ${plural(r.daysOverdue, 'day')}` : s.label}</Pill>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}
