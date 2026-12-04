/**
 * The task drawer: one task, opened over any page by `?task=<id>`.
 *
 * Every stage that is someone's turn has an owner, and moving the task on hands it to the
 * next one. What a person can change here is what the actions would accept from them:
 * a control that would be refused is not drawn.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Ban, Check, Ellipsis, History, Link2, Lock, MessageSquareWarning, Pencil, Undo2, UserRoundPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView } from '@/data';
import { assignTask, cancelTasks, restoreTask, scheduleStep, setHelpers, setTaskDue, updateTask, type TaskPatch } from '@/data/actions';
import { taskInfo } from '@/data/select';
import { canAssignTask, canEditTask, canRunApproval, canSeeTime } from '@/domain/access';
import { isOpen } from '@/domain/months';
import { nextStage, reworkStage, ROLE_LABEL, stepAt, stepDay } from '@/domain/tasks';
import type { ID, ISODate, Stage, Task } from '@/domain/types';
import { dateOfTs, fmtDate, fmtDayMonth, fmtDuration, fmtMonth, fmtWeekdayDate, plural, timeOfTs, tsOf } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { cn, sortBy, uniq } from '@/lib/util';
import { useKeep, useOpenTask, type GlobalDrawerProps } from '@/shell/drawers';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import {
  AvatarStack,
  Banner,
  BoardChip,
  Button,
  Checkbox,
  Checklist,
  ChecklistItem,
  Combobox,
  DateInput,
  DL,
  Drawer,
  DueChip,
  DurationInput,
  EmptyState,
  Field,
  IconButton,
  Input,
  LinkButton,
  linkClass,
  Menu,
  MoneyInput,
  Pill,
  promptText,
  SectionLabel,
  Select,
  Tabs,
  Tag,
  Textarea,
  TimeInput,
  toast,
  Who,
  type ComboOption,
} from '@/ui';
import { ApprovalTab, canLogTime, CommentsTab, FilesTab, HistoryTab, TimeTab } from './drawerTabs';
import { ORIGIN_LABEL } from './filter';
import { ClientBadge, fromLabel, useTaskMover } from './parts';

type TabKey = 'task' | 'comments' | 'time' | 'approval' | 'files' | 'history';
const PRIORITY: Record<Task['priority'], string> = { low: 'Low', normal: 'Normal', high: 'High' };
const EXTRA_STATE: Record<NonNullable<Task['extra']>['state'], string> = { quoted: 'Quoted', approved: 'Approved by the client', billed: 'Billed' };

/** A text box that saves when it is left, if it changed. */
function SavedText({ value, onSave, multiline, placeholder, label }: { value: string; onSave: (text: string) => void; multiline?: boolean; placeholder?: string; label?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    if (text.trim() !== value.trim()) onSave(text.trim());
  };
  if (multiline) return <Textarea aria-label={label} rows={3} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} />;
  return <Input aria-label={label} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

// ---------------------------------------------------------------- stages

function StageMark({ state }: { state: 'done' | 'now' | 'next' | 'off' }) {
  return (
    <span aria-hidden="true" className={cn('mt-0.5 grid size-[18px] flex-none place-items-center rounded-full border-[1.5px]', state === 'done' ? 'border-green bg-green text-white' : state === 'now' ? 'border-ink bg-here' : 'border-[#cfc7cc] bg-white')}>
      {state === 'done' ? <Check size={11} strokeWidth={3} /> : null}
    </span>
  );
}

function Stages({ task, canAssign, canEdit }: { task: Task; canAssign: boolean; canEdit: boolean }) {
  const v = useView();
  const run = useAct();
  const [rest, setRest] = useState(false);
  const [keepHelper, setKeepHelper] = useState(false);
  const stages = v.stagesOf(task.boardId);
  const at = stages.findIndex((s) => s.id === task.stageId);
  const canBalance = v.can('workload.balance');

  const assign = (s: Stage, userId: ID | null) => void run(() => assignTask(task.id, s.id, userId, { rest, keepHelper }), userId ? `${s.name} is now ${v.name(userId)}’s` : `${s.name} has no owner now`);
  const plan = (s: Stage, day: ISODate | '') => {
    if (day) void run(() => scheduleStep(task.id, s.id, { plannedOn: day }), `${s.name} planned for ${fmtWeekdayDate(day)}`);
  };

  return (
    <section aria-label="Stages" className="flex flex-col gap-2">
      <SectionLabel>Stages · each one has an owner</SectionLabel>
      <ol className="flex flex-col">
        {stages.map((s, i) => {
          const step = stepAt(task, s.id);
          const finished = step ? !!step.doneAt : i < at || (i === at && !!task.completedAt);
          const state = task.cancelledAt ? 'off' : finished ? 'done' : i === at ? 'now' : 'next';
          const person = step ? v.person(step.userId) : null;
          const maySchedule = !!step && !step.doneAt && !task.cancelledAt && (canAssign || (canBalance && !task.cancelledAt) || (step.userId === v.me && canEdit));
          return (
            <li key={s.id} aria-current={state === 'now' ? 'step' : undefined} className={cn('grid grid-cols-[18px_minmax(0,1fr)_200px_128px] items-start gap-x-2.5 border-b border-line py-2.5 last:border-b-0', state === 'now' && '-mx-2 rounded-[10px] border-b-0 bg-bg px-2')}>
              <StageMark state={state} />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-base font-medium">
                  <span className="truncate">{s.name}</span>
                  {state === 'now' ? <Pill tone="yellow">Now</Pill> : null}
                </div>
                <div className="truncate text-xs text-ink3">{step ? ROLE_LABEL[s.role] : s.kind === 'todo' ? 'Waiting to start' : s.kind === 'scheduled' ? 'Ready to go out' : s.kind === 'done' ? 'Finished' : 'No step on this task'}</div>
              </div>
              <div className="min-w-0">
                {!step ? null : canAssign ? (
                  <AssigneePicker value={step.userId} onChange={(userId) => assign(s, userId)} clearable label={`Who does ${s.name}`} date={stepDay(step, task, v.today)} minutes={step.estimateMin} boardId={task.boardId} clientId={task.clientId} align="end" />
                ) : !step.userId && canEdit && !step.doneAt ? (
                  <Button size="xs" icon={UserRoundPlus} onClick={() => assign(s, v.me)}>
                    Take it
                  </Button>
                ) : (
                  <Who size="sm" name={person?.name} tone={person?.tone} />
                )}
              </div>
              <div className="min-w-0 text-xs text-ink2">
                {!step ? null : step.doneAt ? (
                  <span className="inline-flex h-[34px] items-center">Done {fmtDayMonth(dateOfTs(step.doneAt, v.tz))}</span>
                ) : maySchedule ? (
                  <DateInput variant="chip" label="Day" value={step.plannedOn ?? ''} min={v.today} onChange={(d) => plan(s, d)} />
                ) : (
                  <span className="inline-flex h-[34px] items-center">{step.plannedOn ? fmtWeekdayDate(step.plannedOn) : 'No day yet'}</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {canAssign ? (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
          <Checkbox checked={rest} onChange={setRest} label="Hand over their later stages too" />
          <Checkbox checked={keepHelper} onChange={setKeepHelper} label="Keep whoever is replaced as a helper" />
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- details

function Details({ task, canEdit, canAssign }: { task: Task; canEdit: boolean; canAssign: boolean }) {
  const v = useView();
  const run = useAct();
  const openTask = useOpenTask();
  const save = (patch: TaskPatch, done = 'Saved') => void run(() => updateTask(task.id, patch), done);
  // Someone doing the work may ask for time; a planned deliverable's date is the lead's or the account manager's to move.
  const canDue = canEdit && (task.origin !== 'plan' || v.scope('tasks.assign') !== 'none' || (task.clientId != null && v.access.managed.has(task.clientId)));
  const outOn = task.publishAt ? dateOfTs(task.publishAt, v.tz) : '';
  const outAt = task.publishAt ? timeOfTs(task.publishAt, v.tz) : '';
  const [time, setTime] = useState(outAt);
  useEffect(() => setTime(outAt), [outAt]);
  const waitsOn = task.dependsOnId ? v.tasks.find((t) => t.id === task.dependsOnId) : undefined;

  const platforms = useMemo<ComboOption[]>(() => {
    const known = uniq([...v.tasks.flatMap((t) => t.platforms), ...v.planVersions.flatMap((p) => p.lines.flatMap((l) => l.platforms)), ...task.platforms]);
    return sortBy(known, (x) => x.toLowerCase()).map((x) => ({ value: x, label: x }));
  }, [v, task.platforms]);
  const others = useMemo<ComboOption[]>(() => {
    const pool = v.tasks.filter((t) => t.id !== task.id && (t.id === task.dependsOnId || (isOpen(t) && (task.clientId ? t.clientId === task.clientId : t.boardId === task.boardId))));
    return sortBy(pool, (t) => t.dueOn).map((t) => ({ value: t.id, label: t.title, sub: [v.board(t.boardId)?.name, v.stage(t.stageId)?.name].filter(Boolean).join(' · '), dot: v.board(t.boardId)?.color }));
  }, [v, task]);
  const helpers = useMemo<ComboOption[]>(
    () =>
      sortBy(
        v.activeMembers.filter((m) => !task.steps.some((s) => s.userId === m.userId) || task.helperIds.includes(m.userId)),
        (m) => v.name(m.userId),
      ).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title, tone: v.user(m.userId)?.tone, avatar: true })),
    [v, task],
  );

  const moveDue = async (d: ISODate | '') => {
    if (!d || d === task.dueOn) return;
    const reason = await promptText({
      title: `Move the due date to ${fmtDate(d)}?`,
      label: 'Why',
      placeholder: 'Optional',
      body: `It is due ${fmtDate(task.dueOn)} now${task.dueMoves ? ` and has been moved ${plural(task.dueMoves, 'time')} already` : ''}. The stages still to do are laid out again before the new date. The month it counts toward stays ${fmtMonth(task.workMonth)}.`,
      confirmLabel: 'Move the date',
    });
    if (reason == null) return;
    await run(() => setTaskDue(task.id, d, { reason }), `Due ${fmtDate(d)} now`);
  };
  const setOut = (date: ISODate | '', at: string) => save({ publishAt: date ? tsOf(date, at || task.dueTime || '10:00', v.tz) : null }, date ? 'Publish time saved' : 'Publish time cleared');
  const moved = task.dueMoves ? `Moved ${plural(task.dueMoves, 'time')}` : 'Never moved';

  return (
    <section aria-label="Details" className="flex flex-col gap-3.5">
      <SectionLabel>Details</SectionLabel>
      {canEdit ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Due date" hint={canDue ? moved : `${moved} · a lead or the account manager moves a planned date`}>
            <DateInput value={task.dueOn} onChange={(d) => void moveDue(d)} disabled={!canDue} />
          </Field>
          <Field label="Counts toward" hint="The month it was promised for. This never changes.">
            <Input readOnly value={fmtMonth(task.workMonth)} />
          </Field>
          <Field label="Estimate" hint="For the main stage">
            <DurationInput value={task.estimateMin} onChange={(m) => m != null && m !== task.estimateMin && save({ estimateMin: m })} />
          </Field>
          <Field label="Priority">
            <Select value={task.priority} onChange={(p) => p !== task.priority && save({ priority: p })} options={(['low', 'normal', 'high'] as const).map((p) => ({ value: p, label: PRIORITY[p] }))} />
          </Field>
          <Field label="Goes out on">
            <DateInput value={outOn} onChange={(d) => setOut(d, time)} clearable placeholder="Not published" />
          </Field>
          <Field label="At">
            <TimeInput value={time} disabled={!outOn} onChange={setTime} onBlur={() => outOn && time && time !== outAt && setOut(outOn, time)} />
          </Field>
          <Field label="Platforms" className="col-span-2">
            <Combobox multiple options={platforms} value={task.platforms} onChange={(list) => save({ platforms: list })} placeholder="None" />
          </Field>
          <Field label="Waits on" hint={waitsOn ? (isOpen(waitsOn) ? `Still open, in ${v.stage(waitsOn.stageId)?.name ?? 'its stage'}` : waitsOn.cancelledAt ? 'That task was dropped' : 'That task is done') : task.dependsOnId ? 'A task you cannot see' : 'Another task this one cannot start without'} className="col-span-2">
            <Combobox options={others} value={task.dependsOnId} onChange={(id) => save({ dependsOnId: id })} clearable searchable placeholder="Nothing" />
          </Field>
        </div>
      ) : (
        <DL
          items={[
            { label: 'Due date', value: `${fmtDate(task.dueOn)}${task.dueMoves ? ` · moved ${plural(task.dueMoves, 'time')}` : ''}` },
            { label: 'Counts toward', value: fmtMonth(task.workMonth) },
            { label: 'Estimate', value: fmtDuration(task.estimateMin) },
            { label: 'Priority', value: PRIORITY[task.priority] },
            task.publishAt ? { label: 'Goes out', value: `${fmtDate(outOn)} at ${outAt}` } : null,
            task.platforms.length ? { label: 'Platforms', value: task.platforms.join(', ') } : null,
            task.dependsOnId ? { label: 'Waits on', value: waitsOn ? <LinkButton onClick={() => openTask(waitsOn.id)}>{waitsOn.title}</LinkButton> : 'A task you cannot see', wide: true } : null,
          ]}
        />
      )}
      {canEdit && waitsOn ? (
        <div>
          <LinkButton onClick={() => openTask(waitsOn.id)}>Open “{waitsOn.title}”</LinkButton>
        </div>
      ) : null}
      {canAssign || canEdit ? (
        <Field label="Helpers" hint="People lending a hand. They see the task and hear about its comments.">
          <Combobox multiple searchable options={helpers} value={task.helperIds} onChange={(ids) => void run(() => setHelpers(task.id, ids), 'Helpers saved')} placeholder="Nobody" />
        </Field>
      ) : task.helperIds.length ? (
        <DL cols={1} items={[{ label: 'Helpers', value: <AvatarStack people={task.helperIds.map((id) => ({ name: v.name(id), tone: v.user(id)?.tone }))} /> }]} />
      ) : null}
    </section>
  );
}

function ChecklistSection({ task, canEdit }: { task: Task; canEdit: boolean }) {
  const run = useAct();
  const [text, setText] = useState('');
  const items = task.checklist;
  const ticked = items.filter((x) => x.done).length;
  const put = (next: Task['checklist']) => run(() => updateTask(task.id, { checklist: next }));
  const add = async () => {
    if (!text.trim()) return;
    if (await put([...items, { id: '', text, done: false }])) setText('');
  };
  if (!canEdit && items.length === 0) return null;
  return (
    <section aria-label="Checklist" className="flex flex-col gap-1.5">
      <SectionLabel>Checklist{items.length ? ` · ${ticked} of ${items.length} done` : ''}</SectionLabel>
      {items.length ? (
        <Checklist>
          {items.map((it) => (
            <ChecklistItem key={it.id} checked={it.done} disabled={!canEdit} label={it.text} onChange={(done) => void put(items.map((x) => (x.id === it.id ? { ...x, done } : x)))} onRemove={canEdit ? () => void put(items.filter((x) => x.id !== it.id)) : undefined} />
          ))}
        </Checklist>
      ) : null}
      {canEdit ? (
        <Input
          aria-label="Add a checklist item"
          placeholder="Add an item and press Enter"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            }
          }}
        />
      ) : null}
    </section>
  );
}

function PrSection({ task, canEdit }: { task: Task; canEdit: boolean }) {
  const v = useView();
  const run = useAct();
  const pr = task.pr;
  if (!pr) return null;
  const may = canEdit && v.can('pr.edit');
  const save = (patch: Partial<NonNullable<Task['pr']>>) => void run(() => updateTask(task.id, { pr: { ...pr, ...patch } }), 'Saved');
  return (
    <section aria-label="PR" className="flex flex-col gap-3.5">
      <SectionLabel>Pitch and coverage</SectionLabel>
      {may ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Publication">
            <SavedText value={pr.publication} onSave={(publication) => save({ publication })} />
          </Field>
          <Field label="Journalist">
            <SavedText value={pr.journalist} onSave={(journalist) => save({ journalist })} />
          </Field>
          <Field label="Pitched on">
            <DateInput value={pr.pitchedOn ?? ''} onChange={(d) => save({ pitchedOn: d || null })} clearable max={v.today} />
          </Field>
          <Field label="Published on">
            <DateInput value={pr.publishedOn ?? ''} onChange={(d) => save({ publishedOn: d || null })} clearable max={v.today} />
          </Field>
          <Field label="Link to the piece" className="col-span-2">
            <SavedText value={pr.url} onSave={(url) => save({ url })} placeholder="https://" />
          </Field>
          <Field label="Link to the screenshot" className="col-span-2">
            <SavedText value={pr.screenshotUrl} onSave={(screenshotUrl) => save({ screenshotUrl })} placeholder="https://" />
          </Field>
        </div>
      ) : (
        <DL
          items={[
            { label: 'Publication', value: pr.publication || 'Not set' },
            { label: 'Journalist', value: pr.journalist || 'Not set' },
            { label: 'Pitched on', value: pr.pitchedOn ? fmtDate(pr.pitchedOn) : 'Not pitched yet' },
            { label: 'Published on', value: pr.publishedOn ? fmtDate(pr.publishedOn) : 'Not published yet' },
            pr.url
              ? {
                  label: 'The piece',
                  wide: true,
                  value: (
                    <a href={pr.url} target="_blank" rel="noreferrer" className={linkClass({ tone: 'ink' })}>
                      {pr.url}
                    </a>
                  ),
                }
              : null,
          ]}
        />
      )}
    </section>
  );
}

/** What an extra is worth. Drawn only for people who may see client money. */
function ExtraSection({ task, canEdit }: { task: Task; canEdit: boolean }) {
  const run = useAct();
  const extra = task.extra;
  const [amount, setAmount] = useState<number | null>(extra?.amount ?? null);
  useEffect(() => setAmount(extra?.amount ?? null), [extra?.amount]);
  if (!extra) return null;
  const save = (patch: Partial<NonNullable<Task['extra']>>) => void run(() => updateTask(task.id, { extra: { ...extra, ...patch } }), 'Saved');
  return (
    <section aria-label="Extra" className="flex flex-col gap-3.5">
      <SectionLabel>Extra · outside the plan</SectionLabel>
      {canEdit ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Worth">
            <MoneyInput value={amount} currency={extra.currency} onChange={setAmount} onBlur={() => amount != null && amount !== extra.amount && save({ amount })} />
          </Field>
          <Field label="Where it stands">
            <Select value={extra.state} onChange={(state) => state !== extra.state && save({ state })} options={(['quoted', 'approved', 'billed'] as const).map((s) => ({ value: s, label: EXTRA_STATE[s] }))} />
          </Field>
        </div>
      ) : (
        <DL
          items={[
            { label: 'Worth', value: fmtMoney(extra.amount, extra.currency) },
            { label: 'Where it stands', value: EXTRA_STATE[extra.state] },
          ]}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the panel

function TaskPanel({ task, open, onClose }: { task: Task; open: boolean; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const mover = useTaskMover();
  const [tab, setTab] = useState<TabKey>('task');
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(task.title);
  const info = taskInfo(v, task);
  const stages = v.stagesOf(task.boardId);
  const at = stages.findIndex((s) => s.id === task.stageId);
  const dropped = !!task.cancelledAt;
  const canEdit = canEditTask(v.access, task) && !dropped;
  const canAssign = canAssignTask(v.access, task) && !dropped;
  const canApprove = canRunApproval(v.access, task);
  const canDrop = v.can('tasks.cancel');
  const next = task.completedAt ? null : nextStage(task, stages);
  const backTo = at > 0 ? (reworkStage(task, stages) ?? stages[at - 1]) : null;
  const client = v.client(task.clientId);
  const comments = v.taskComments.filter((c) => c.taskId === task.id).length;
  const files = v.fileLinks.filter((f) => f.taskId === task.id).length;
  const rounds = v.approvals.filter((a) => a.taskId === task.id).length;
  const lastAsk = task.changesRequested ? sortBy(v.taskEvents.filter((e) => e.taskId === task.id && e.kind === 'review'), { by: (e) => e.at, desc: true })[0] : undefined;

  const rename = async () => {
    setRenaming(false);
    if (!title.trim() || title.trim() === task.title) return setTitle(task.title);
    if (!(await run(() => updateTask(task.id, { title }), 'Renamed'))) setTitle(task.title);
  };
  const drop = async () => {
    const reason = await promptText({ title: 'Drop this task?', label: 'Why', body: `It stays in ${fmtMonth(task.workMonth)}’s book, marked dropped with this reason, and can be brought back.`, required: true, multiline: true, confirmLabel: 'Drop task', danger: true });
    if (reason == null) return;
    await run(() => cancelTasks(task.id, reason), 'Task dropped');
  };
  const restore = () => void run(() => restoreTask(task.id), 'Brought back');
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/projects?task=${task.id}`);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link.');
    }
  };

  const tabs: Array<{ value: TabKey; label: ReactNode; count?: number }> = [
    { value: 'task', label: 'Task' },
    { value: 'comments', label: 'Comments', count: comments || undefined },
    ...(canSeeTime(v.access, v.me, task) || canLogTime(v, task) ? [{ value: 'time' as const, label: 'Time' }] : []),
    ...(task.clientId && (canApprove || rounds > 0) ? [{ value: 'approval' as const, label: 'Approval', count: rounds || undefined }] : []),
    { value: 'files', label: 'Files', count: files || undefined },
    { value: 'history', label: 'History' },
  ];
  const shown = tabs.some((t) => t.value === tab) ? tab : 'task';

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={(o) => !o && onClose()}
        width={600}
        title={
          renaming ? (
            <Input aria-label="Task title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => void rename()} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          ) : (
            <span className="flex items-start gap-1.5">
              <span className="min-w-0 break-words">{task.title}</span>
              {canEdit ? <IconButton icon={Pencil} label="Rename" size="xs" variant="ghost" tooltip={false} onClick={() => setRenaming(true)} /> : null}
            </span>
          )
        }
        sub={
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {client ? (
              <Link to={`/clients/${client.id}`} className="hover:underline">
                <ClientBadge client={info.client} />
              </Link>
            ) : (
              <ClientBadge client={info.client} />
            )}
            {info.board ? <BoardChip color={info.board.color}>{info.board.name}</BoardChip> : null}
            <span>{task.type}</span>
          </span>
        }
        headerRight={
          <>
            {dropped ? <Pill>Dropped</Pill> : task.completedAt ? <Pill tone="ok">Done</Pill> : <Pill tone="info">{info.stage?.name ?? 'No stage'}</Pill>}
            <Menu
              trigger={<IconButton icon={Ellipsis} label="More for this task" variant="ghost" size="sm" tooltip={false} />}
              items={[{ label: 'Copy a link to this task', icon: Link2, onSelect: () => void copyLink() }, canDrop && isOpen(task) && { label: 'Drop this task', icon: Ban, danger: true, onSelect: () => void drop() }, canDrop && dropped && { label: 'Bring it back', icon: Undo2, onSelect: restore }]}
            />
          </>
        }
        headerBelow={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <DueChip tone={info.due.tone}>{info.due.kind === 'upcoming' ? `Due ${info.due.label}` : info.due.label}</DueChip>
              <Tag>{fmtDuration(task.estimateMin)}</Tag>
              {task.priority === 'normal' ? null : <Pill tone={task.priority === 'high' ? 'warn' : 'neutral'}>{PRIORITY[task.priority]} priority</Pill>}
              <Tag>{task.origin === 'plan' && task.seq ? `${ORIGIN_LABEL.plan} · no. ${task.seq}` : ORIGIN_LABEL[task.origin]}</Tag>
              <Tag>Counts toward {fmtMonth(task.workMonth)}</Tag>
              {info.carried ? (
                <Pill tone="warn" icon={History}>
                  Carried over from {fromLabel(task.workMonth, v.month)}
                </Pill>
              ) : null}
              {task.changesRequested ? (
                <Pill tone="bad" icon={MessageSquareWarning}>
                  Changes asked for
                </Pill>
              ) : null}
              {info.unassigned ? <Pill tone="bad">Nobody to do it</Pill> : null}
            </div>
            <Tabs aria-label="Task sections" value={shown} onChange={setTab} tabs={tabs} className="-mb-4" />
          </div>
        }
        footer={
          canEdit && (next || backTo) ? (
            <>
              {backTo ? (
                <Button variant="outline" onClick={() => void mover.sendBack(task, backTo)}>
                  {task.completedAt ? 'Reopen' : 'Send back'}
                </Button>
              ) : null}
              <span className="flex-1" />
              {next ? (
                <Button variant="primary" iconRight={ArrowRight} onClick={() => void mover.move(task, next)}>
                  Move to {next.name}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        {shown === 'task' ? (
          <>
            {dropped ? (
              <Banner
                tone="warn"
                title={`Dropped on ${fmtDate(dateOfTs(task.cancelledAt!, v.tz))}`}
                action={
                  canDrop ? (
                    <Button size="sm" icon={Undo2} onClick={restore}>
                      Bring it back
                    </Button>
                  ) : undefined
                }
              >
                {task.cancelReason || 'No reason was given.'}
              </Banner>
            ) : null}
            {lastAsk && !dropped ? (
              <Banner tone="bad" title="Changes were asked for">
                {lastAsk.text}
              </Banner>
            ) : null}
            <Stages task={task} canAssign={canAssign} canEdit={canEdit} />
            <Details task={task} canEdit={canEdit} canAssign={canAssign} />
            <ChecklistSection task={task} canEdit={canEdit} />
            <section aria-label="Description" className="flex flex-col gap-2">
              <SectionLabel>Description</SectionLabel>
              {canEdit ? <SavedText multiline label="Description" value={task.description} placeholder="What is wanted, and anything the next person needs to know" onSave={(description) => void run(() => updateTask(task.id, { description }), 'Saved')} /> : <p className="text-base whitespace-pre-wrap text-ink2">{task.description || 'No description.'}</p>}
            </section>
            <PrSection task={task} canEdit={canEdit} />
            {task.origin === 'extra' && v.can('clients.money') ? <ExtraSection task={task} canEdit={canEdit} /> : null}
          </>
        ) : shown === 'comments' ? (
          <CommentsTab task={task} />
        ) : shown === 'time' ? (
          <TimeTab task={task} />
        ) : shown === 'approval' ? (
          <ApprovalTab task={task} canRun={canApprove} />
        ) : shown === 'files' ? (
          <FilesTab task={task} />
        ) : (
          <HistoryTab task={task} />
        )}
      </Drawer>
      {mover.element}
    </>
  );
}

export default function TaskDrawer({ id, onClose }: GlobalDrawerProps) {
  const v = useView();
  const kept = useKeep(id);
  // Only what this person's view holds: a task they may not see is not found, and nothing about it is shown.
  const task = kept ? v.tasks.find((t) => t.id === kept) : undefined;
  if (!task) {
    return (
      <Drawer open={id != null} onOpenChange={(o) => !o && onClose()} title="Task" width={600}>
        <EmptyState icon={Lock} title="This task is not available to you" body="It may have been removed, or it is work you are not part of. Whoever sent you the link can add you to it." />
      </Drawer>
    );
  }
  return <TaskPanel key={task.id} task={task} open={id != null} onClose={onClose} />;
}
