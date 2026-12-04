/**
 * Boards and stages: each team's board and the steps a task takes across it.
 *
 * A board's stages decide whose turn a task is, so the rules that keep a board workable are
 * written out on the page, and each control that a rule stops says so before it is clicked.
 */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ArrowRight, Lock, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { archiveBoard, archiveStage, reorderBoards, reorderStages, saveBoard, saveStage, STAGE_TEMPLATES } from '@/data/actions';
import type { Board, Stage, StageKind, StepRole } from '@/domain/types';
import { fmtDuration, plural } from '@/lib/dates';
import { cn, sortBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Banner, BoardChip, Button, Card, Combobox, confirm, Dialog, Dot, DurationInput, EmptyState, Field, Icon, IconButton, Input, linkClass, LinkButton, PageHeader, Pill, Segmented, Select, Switch } from '@/ui';
import { ColorInput, Explain, HEX6, Section, SortableRows, tintOf } from './common';

// ---------------------------------------------------------------- what the kinds mean

type PillTone = 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'pur' | 'sky' | 'yellow' | 'ink';

export const KINDS: Array<{ kind: StageKind; label: string; tone: PillTone; means: string; who: string }> = [
  { kind: 'todo', label: 'To do', tone: 'neutral', means: 'Waiting to start. A task sits here, in the queue of whoever has its first step, until they pick it up.', who: 'Nobody’s turn yet' },
  { kind: 'active', label: 'Being made', tone: 'info', means: 'Someone is doing the work. The time it takes counts against that person’s day.', who: 'The owner, or the copywriter' },
  { kind: 'review', label: 'Internal review', tone: 'pur', means: 'It goes to the task’s reviewer, who passes it on or sends it back with a reason.', who: 'The reviewer' },
  { kind: 'client', label: 'Client approval', tone: 'warn', means: 'With the client. The client’s account manager sends it for approval and records the answer. One per board.', who: 'The client’s account manager' },
  { kind: 'scheduled', label: 'Scheduled', tone: 'sky', means: 'Approved and waiting for its date, such as a post set to publish. Nobody’s turn.', who: 'Nobody' },
  { kind: 'done', label: 'Done', tone: 'ok', means: 'Finished. A task that reaches it counts as delivered. Always the last stage of a board.', who: 'Nobody' },
];
const kindOf = (kind: StageKind) => KINDS.find((k) => k.kind === kind)!;

const STEP_ROLE: Record<StepRole, string> = { owner: 'Owner', copy: 'Copywriter', reviewer: 'Reviewer', contact: 'Account manager' };

const SWATCHES = ['#2F6FED', '#0E9F6E', '#C2410C', '#7C3AED', '#0891B2', '#BE185D', '#4D7C0F', '#B45309'];

const RULES = [
  'The last stage is where work is done. It keeps its place and a board always has one.',
  'At least one stage comes before it.',
  'A board has one client approval stage at most.',
  'One stage is the main one: where the deliverable is made, and where work returns when a review or the client asks for changes.',
  'A stage’s kind is fixed once a task has passed through it. Add a new stage instead.',
  'A stage with tasks in it is removed only by moving them to another stage of the same kind, so no task changes state without anyone deciding it.',
  'A board with open tasks, or one a client’s plan still creates work on, cannot be archived.',
];

const openOn = (v: View, boardId: string) => v.tasks.filter((t) => t.boardId === boardId && !t.completedAt && !t.cancelledAt).length;
const sitsIn = (v: View, stageId: string) => v.tasks.filter((t) => t.stageId === stageId && !t.cancelledAt).length;
const passedThrough = (v: View, stageId: string) => v.tasks.some((t) => t.stageId === stageId || t.steps.some((s) => s.stageId === stageId));

/** A client's current plan still has lines on this board. Counted from the plans this person can see. */
function inPlans(v: View, boardId: string): boolean {
  return v.planVersions.some((p) => p.lines.some((l) => l.boardId === boardId && l.count > 0) && !v.planVersions.some((q) => q.clientId === p.clientId && q.effectiveMonth > p.effectiveMonth));
}

// ---------------------------------------------------------------- board dialog

interface BoardForm {
  name: string;
  color: string;
  tint: string;
  leadId: string | null;
  template: keyof typeof STAGE_TEMPLATES;
}

function BoardDialog({ board, onClose, onSaved }: { board: Board | null; onClose: () => void; onSaved: (b: Board) => void }) {
  const v = useView();
  const run = useAct();
  const firstFree = SWATCHES.find((c) => !v.boards.some((b) => b.color.toUpperCase() === c)) ?? SWATCHES[0]!;
  const [f, setF] = useState<BoardForm>(() => (board ? { name: board.name, color: board.color, tint: board.tint, leadId: board.leadId, template: 'approval' } : { name: '', color: firstFree, tint: tintOf(firstFree), leadId: null, template: 'approval' }));
  const [ownTint, setOwnTint] = useState(!!board && board.tint.toUpperCase() !== tintOf(board.color));
  const [tried, setTried] = useState(false);

  const name = f.name.trim();
  const taken = v.boards.some((b) => b.id !== board?.id && !b.archivedAt && b.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the board.' : taken ? `A board called ${name} already exists.` : undefined;
  const colorError = !HEX6.test(f.color) ? 'Write the colour as #RRGGBB.' : undefined;
  const tintError = !HEX6.test(f.tint) ? 'Write the colour as #RRGGBB.' : undefined;

  const save = async () => {
    setTried(true);
    if (nameError || colorError || tintError) return;
    const row = await run(() => saveBoard({ id: board?.id, name, color: f.color.toUpperCase(), tint: f.tint.toUpperCase(), leadId: f.leadId, template: board ? undefined : f.template }), board ? `${name} saved` : `Board ${name} added`);
    if (row) onSaved(row);
  };

  const people = sortBy(v.activeMembers, (m) => v.name(m.userId)).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title || undefined, avatar: true, tone: v.user(m.userId)?.tone }));
  const template = STAGE_TEMPLATES[f.template];

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={board ? `Edit ${board.name}` : 'New board'}
      description={board ? 'Its address and its stages stay as they are.' : 'A board is one team’s lane of work. It appears in the sidebar for everyone who can see all tasks, and for the people who work on it.'}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {board ? 'Save board' : 'Add board'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field label="Board name" required error={tried ? nameError : undefined}>
          <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Motion graphics" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Colour" error={tried ? colorError : undefined} hint="The dot beside the board’s name, and its progress bars.">
            <ColorInput value={f.color} onChange={(color) => setF({ ...f, color, tint: ownTint ? f.tint : tintOf(color) })} />
          </Field>
          <Field
            label="Tint"
            error={tried ? tintError : undefined}
            hint="The pale background behind the colour."
            labelRight={
              ownTint ? (
                <LinkButton
                  tone="muted"
                  onClick={() => {
                    setOwnTint(false);
                    setF({ ...f, tint: tintOf(f.color) });
                  }}
                >
                  Match the colour
                </LinkButton>
              ) : undefined
            }
          >
            <ColorInput
              value={f.tint}
              onChange={(tint) => {
                setOwnTint(true);
                setF({ ...f, tint });
              }}
            />
          </Field>
        </div>
        <div className="flex items-center gap-3 rounded-pop bg-bg px-3 py-2">
          <span className="text-xs text-ink3">Looks like</span>
          <span className="inline-flex h-[24px] items-center gap-2 rounded-full px-2.5 text-xs font-semibold" style={{ background: HEX6.test(f.tint) ? f.tint : undefined, color: HEX6.test(f.color) ? f.color : undefined }}>
            <Dot color={HEX6.test(f.color) ? f.color : '#999999'} />
            {name || 'Board name'}
          </span>
        </div>
        <Field label="Board lead" hint="The person who runs this board. Shown on the board; it does not change what they can see.">
          <Combobox value={f.leadId} onChange={(leadId) => setF({ ...f, leadId })} options={people} clearable placeholder="Nobody yet" />
        </Field>
        {board ? null : (
          <Field label="Stages to start with" hint="You can rename, add, reorder and remove stages afterwards.">
            <Select value={f.template} onChange={(template) => setF({ ...f, template })} options={(Object.keys(STAGE_TEMPLATES) as Array<keyof typeof STAGE_TEMPLATES>).map((k) => ({ value: k, label: STAGE_TEMPLATES[k].label }))} />
          </Field>
        )}
        {board ? null : (
          <ol aria-label="Stages this board starts with" className="flex flex-wrap items-center gap-1.5">
            {template.stages.map((s, i) => (
              <li key={s.name} className="flex items-center gap-1.5">
                {i > 0 ? <Icon icon={ArrowRight} size={12} className="text-ink3" /> : null}
                <Pill tone={kindOf(s.kind).tone}>{s.name}</Pill>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- stage dialog

interface StageForm {
  name: string;
  kind: StageKind;
  role: 'owner' | 'copy';
  main: boolean;
  estimateMin: number | null;
}

function StageDialog({ board, stage, onClose }: { board: Board; stage: Stage | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const live = v.stagesOf(board.id);
  const [f, setF] = useState<StageForm>(() => (stage ? { name: stage.name, kind: stage.kind, role: stage.role === 'copy' ? 'copy' : 'owner', main: stage.main, estimateMin: stage.estimateMin } : { name: '', kind: 'active', role: 'owner', main: false, estimateMin: 30 }));
  const [tried, setTried] = useState(false);

  const name = f.name.trim();
  const taken = live.some((s) => s.id !== stage?.id && s.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the stage.' : taken ? `This board already has a stage called ${name}.` : undefined;
  const kindFixed = !!stage && passedThrough(v, stage.id);
  const otherClient = live.find((s) => s.kind === 'client' && s.id !== stage?.id);
  const currentMain = live.find((s) => s.main && s.id !== stage?.id);
  const last = live[live.length - 1];
  const turn = f.kind === 'active' || f.kind === 'review' || f.kind === 'client';
  const k = kindOf(f.kind);

  const save = async () => {
    setTried(true);
    if (nameError) return;
    const row = await run(
      () => saveStage({ id: stage?.id, boardId: board.id, name, kind: f.kind, role: f.kind === 'active' ? f.role : undefined, main: f.kind === 'active' && f.main, estimateMin: turn && !(f.kind === 'active' && f.main) ? (f.estimateMin ?? 0) : 0 }),
      stage ? `${name} saved` : `Stage ${name} added`,
    );
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={stage ? `Edit ${stage.name}` : `New stage on ${board.name}`}
      description={stage ? undefined : last ? `It is added just before ${last.name}. Move it to where it belongs afterwards.` : undefined}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {stage ? 'Save stage' : 'Add stage'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field label="Stage name" required error={tried ? nameError : undefined}>
          <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Colour grade" />
        </Field>
        <Field label="Kind" hint={kindFixed ? undefined : k.means} error={undefined}>
          <Select
            value={f.kind}
            disabled={kindFixed}
            onChange={(kind) => setF({ ...f, kind, main: kind === 'active' ? f.main : false })}
            options={KINDS.map((x) => ({ value: x.kind, label: x.kind === 'client' && otherClient ? `${x.label} (this board already has ${otherClient.name})` : x.label, disabled: x.kind === 'client' && !!otherClient }))}
          />
        </Field>
        {kindFixed ? (
          <Banner tone="neutral" icon={Lock}>
            Tasks have already passed through this stage, so its kind stays. Add a new stage instead. {k.means}
          </Banner>
        ) : null}
        {f.kind === 'active' ? (
          <Field label="Who does this stage" hint={f.role === 'copy' ? 'The task’s copywriter. A task with no copywriter gives this step to its owner.' : 'The task’s owner: the person the deliverable is assigned to.'}>
            <Segmented
              aria-label="Who does this stage"
              value={f.role}
              onChange={(role) => setF({ ...f, role })}
              options={[
                { value: 'owner', label: 'Owner' },
                { value: 'copy', label: 'Copywriter' },
              ]}
            />
          </Field>
        ) : (
          <div className="rounded-pop bg-bg px-3 py-2 text-sm text-ink2">
            Whose turn: <b className="font-semibold text-ink">{k.who}</b>
          </div>
        )}
        {f.kind === 'active' ? (
          <div className="flex flex-col gap-1">
            <Switch checked={f.main} onChange={(main) => setF({ ...f, main })} label="This is the main stage: where the deliverable is made" />
            <Explain className="pl-[42px]">
              The main stage takes each task’s own estimate, and it is where work returns when a review or the client asks for changes.
              {f.main && currentMain ? ` Saving moves this from ${currentMain.name}: a board has one.` : ''}
            </Explain>
          </div>
        ) : null}
        {turn ? (
          <Field label="Time this stage takes" hint={f.kind === 'active' && f.main ? 'The main stage uses each task’s own estimate, so there is nothing to set here.' : 'Booked on that person’s day for every task that passes through. Write it as 15m, 1h or 1h 30m.'}>
            <DurationInput value={f.kind === 'active' && f.main ? null : f.estimateMin} onChange={(estimateMin) => setF({ ...f, estimateMin })} disabled={f.kind === 'active' && f.main} max={24 * 60} placeholder={f.kind === 'active' && f.main ? 'From the task' : '15m'} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- removing a stage

/** Why a stage cannot be removed at all. Null when it can. */
export function stageRemoveBlock(live: Stage[], stage: Stage): string | null {
  if (stage.kind === 'done' && live.filter((s) => s.kind === 'done').length <= 1) return 'A board needs a stage where work is done.';
  if (stage.kind !== 'done' && live.filter((s) => s.kind !== 'done').length <= 1) return 'A board needs at least one stage before done.';
  if (live[live.length - 1]?.id === stage.id && live[live.length - 2]?.kind !== 'done') return 'The last stage of a board is where work is done.';
  return null;
}

function RemoveStageDialog({ board, stage, onClose }: { board: Board; stage: Stage; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const live = v.stagesOf(board.id);
  const seesAll = v.scope('tasks.view') === 'all';
  const here = sitsIn(v, stage.id);
  const targets = live.filter((s) => s.id !== stage.id && s.kind === stage.kind);
  const [to, setTo] = useState('');
  const [tried, setTried] = useState(false);
  const needTarget = here > 0;
  const stuck = needTarget && targets.length === 0;
  const k = kindOf(stage.kind);

  const remove = async () => {
    setTried(true);
    if (stuck || (needTarget && !to)) return;
    const row = await run(() => archiveStage(stage.id, to || undefined), here && to ? `${stage.name} removed. ${plural(here, 'task')} moved to ${v.stage(to)?.name ?? 'the other stage'}` : `${stage.name} removed`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Remove ${stage.name} from ${board.name}?`}
      size="md"
      onSubmit={remove}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={run.pending} disabled={stuck}>
            Remove stage
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <p className="text-base text-ink2">The stage leaves the board for new and open work. Finished tasks keep it in their history, so nothing that happened is rewritten.</p>
        {stuck ? (
          <Banner tone="warn" title={`${plural(here, 'task is', 'tasks are')} in ${stage.name}, and there is nowhere to move ${here === 1 ? 'it' : 'them'}`}>
            Tasks only move to a stage of the same kind ({k.label.toLowerCase()}), so no task changes state without anyone deciding it. This board has no other one. Add one first, or move the tasks on the board.
          </Banner>
        ) : needTarget ? (
          <Field label={`Move its ${plural(here, 'task')} to`} required error={tried && !to ? 'Choose where its tasks go.' : undefined} hint={`Only stages of the same kind (${k.label.toLowerCase()}) are offered, so no task changes state without anyone deciding it. Each task’s history says it was moved.`}>
            <Select value={to} onChange={setTo} placeholder="Choose a stage" options={targets.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
        ) : seesAll ? (
          <Banner tone="ok">No task is in this stage, so nothing needs moving.</Banner>
        ) : targets.length ? (
          <Field label="If tasks are in it, move them to" hint="You cannot see every task. If some you cannot see are in this stage, they need somewhere to go, or the removal is refused.">
            <Select value={to} onChange={setTo} options={[{ value: '', label: 'Nowhere' }, ...targets.map((s) => ({ value: s.id, label: s.name }))]} />
          </Field>
        ) : (
          <Banner tone="info">No task you can see is in this stage. If one you cannot see is, the removal is refused and says so.</Banner>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- one board

function BoardPanel({ board, onEdit }: { board: Board; onEdit: () => void }) {
  const v = useView();
  const run = useAct();
  const [stageDialog, setStageDialog] = useState<Stage | 'new' | null>(null);
  const [removing, setRemoving] = useState<Stage | null>(null);
  const live = v.stagesOf(board.id);
  const movable = live.filter((s) => s.kind !== 'done');
  const fixed = live.filter((s) => s.kind === 'done');
  const seesAll = v.scope('tasks.view') === 'all';
  const open = openOn(v, board.id);
  const planned = inPlans(v, board.id);
  const archived = !!board.archivedAt;
  const lead = v.person(board.leadId);
  const archiveBlock = archived ? null : open > 0 ? `${board.name} still has ${plural(open, 'open task')}${seesAll ? '' : ' that you can see'}. Finish or drop them first.` : planned ? `A client’s plan still creates work on ${board.name}. Move those lines to another board first.` : null;
  const locked = archived;

  const toggleArchive = async () => {
    if (archived) {
      await run(() => archiveBoard(board.id, false), `${board.name} restored`);
      return;
    }
    const ok = await confirm({
      title: `Archive ${board.name}?`,
      body: (
        <>
          It leaves the sidebar, the board pickers and new plans. Its finished tasks stay in every report and in each client’s history. Nothing is deleted, and it can be restored from this page.
          {seesAll ? ' It has no open tasks.' : ' If it has open tasks you cannot see, the archive is refused and says how many.'}
        </>
      ),
      confirmLabel: 'Archive board',
      danger: true,
    });
    if (ok) await run(() => archiveBoard(board.id, true), `${board.name} archived`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section
        title={
          <span className="flex items-center gap-2">
            <BoardChip color={board.color}>{board.name}</BoardChip>
            {archived ? <Pill tone="neutral">Archived</Pill> : null}
          </span>
        }
        sub={archived ? 'Not offered for new work. Restore it to use it again.' : `${plural(live.length, 'stage')} · ${plural(open, 'open task')}${seesAll ? '' : ' you can see'}`}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" icon={Pencil} onClick={onEdit} disabled={archived}>
              Edit board
            </Button>
            <Button size="sm" icon={archived ? ArchiveRestore : Archive} onClick={toggleArchive} disabled={!!archiveBlock || run.pending}>
              {archived ? 'Restore board' : 'Archive board'}
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-sm text-ink2">
          <span>
            Lead: <b className="font-semibold text-ink">{lead?.name ?? 'Nobody yet'}</b>
          </span>
          <span className="flex items-center gap-1.5">
            Colour <Dot color={board.color} /> <span className="num">{board.color}</span>
          </span>
          <span className="flex items-center gap-1.5">
            Tint <Dot color={board.tint} /> <span className="num">{board.tint}</span>
          </span>
          {archived ? null : (
            <Link to={`/projects/board/${board.slug}`} className={linkClass({ tone: 'muted' })}>
              Open the board
            </Link>
          )}
        </div>
        {archiveBlock ? (
          <Explain className="mt-2 flex items-start gap-1">
            <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
            Cannot be archived yet: {archiveBlock}
          </Explain>
        ) : null}
      </Section>

      <Section
        title="Stages"
        sub="In the order a task crosses the board. Drag a stage, or use the arrows, to move it"
        pad={false}
        action={
          <Button size="sm" variant="dark" icon={Plus} disabled={locked} onClick={() => setStageDialog('new')}>
            Add stage
          </Button>
        }
      >
        {live.length ? (
          <SortableRows
            aria-label={`Stages of ${board.name}`}
            items={movable}
            fixed={fixed}
            nameOf={(s) => s.name}
            onReorder={locked ? undefined : (ids) => void run(() => reorderStages(board.id, ids), 'Stage order saved')}
            className="border-t border-line2"
          >
            {(s) => {
              const k = kindOf(s.kind);
              const n = sitsIn(v, s.id);
              const turn = s.kind === 'active' || s.kind === 'review' || s.kind === 'client';
              const block = stageRemoveBlock(live, s);
              return (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold">{s.name}</span>
                      <Pill tone={k.tone}>{k.label}</Pill>
                      {s.main ? (
                        <Pill tone="ink" icon={Star}>
                          Main stage
                        </Pill>
                      ) : null}
                      {s.kind === 'done' ? (
                        <span className="flex items-center gap-1 text-xs text-ink3">
                          <Icon icon={Lock} size={11} />
                          Stays last
                        </span>
                      ) : null}
                    </div>
                    <Explain className="truncate">
                      {turn ? `${STEP_ROLE[s.role]}’s turn · ${s.main ? 'takes the task’s own estimate' : s.estimateMin ? fmtDuration(s.estimateMin) : 'no time booked'}` : k.who} · {n === 0 ? 'no tasks in it' : `${plural(n, 'task')} in it`}
                      {seesAll ? '' : ' that you can see'}
                    </Explain>
                  </div>
                  <span className="flex flex-none items-center gap-1">
                    <IconButton icon={Pencil} label={`Edit ${s.name}`} variant="ghost" size="sm" disabled={locked} onClick={() => setStageDialog(s)} />
                    <IconButton icon={Trash2} label={block ? `${s.name} cannot be removed: ${block}` : `Remove ${s.name}`} variant="ghost" size="sm" disabled={locked || !!block} onClick={() => setRemoving(s)} />
                  </span>
                </>
              );
            }}
          </SortableRows>
        ) : (
          <EmptyState compact title="This board has no stages" body="Add one to give its tasks somewhere to be." />
        )}
      </Section>

      <div className="grid grid-cols-2 gap-4">
        <Section title="What each kind means" sub="The kind decides whose turn a task is while it sits in a stage">
          <dl className="flex flex-col gap-2.5">
            {KINDS.map((k) => (
              <div key={k.kind} className="grid grid-cols-[116px_minmax(0,1fr)] gap-3">
                <dt>
                  <Pill tone={k.tone}>{k.label}</Pill>
                </dt>
                <dd className="text-sm text-ink2">{k.means}</dd>
              </div>
            ))}
          </dl>
        </Section>
        <Section title="Rules every board keeps" sub="A change that would break one is refused, and says which">
          <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm text-ink2">
            {RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Section>
      </div>

      {stageDialog ? <StageDialog board={board} stage={stageDialog === 'new' ? null : stageDialog} onClose={() => setStageDialog(null)} /> : null}
      {removing ? <RemoveStageDialog board={board} stage={removing} onClose={() => setRemoving(null)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- the page

export default function Boards() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const [dialog, setDialog] = useState<Board | 'new' | null>(null);
  const active = v.activeBoards;
  const archived = useMemo(() => v.boards.filter((b) => b.archivedAt), [v.boards]);
  const board = v.board(q.get('board')) ?? active[0] ?? archived[0] ?? null;
  const select = (id: string) => q.set({ board: id }, { push: true });

  return (
    <>
      <PageHeader
        title="Boards and stages"
        sub={`${plural(active.length, 'board')}${archived.length ? ` · ${archived.length} archived` : ''}`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setDialog('new')}>
            New board
          </Button>
        }
      />
      {board ? (
        <div className="grid grid-cols-[288px_minmax(0,1fr)] items-start gap-4">
          <div className="sticky top-0 flex flex-col gap-4">
            <Card pad={false}>
              <div className="px-3.5 pt-3 pb-1.5">
                <div className="text-md font-semibold">Boards</div>
                <Explain>In sidebar order. Drag to reorder.</Explain>
              </div>
              {active.length ? (
                <SortableRows aria-label="Boards" items={active} nameOf={(b) => b.name} onReorder={(ids) => void run(() => reorderBoards([...ids, ...archived.map((b) => b.id)]), 'Board order saved')} className="border-t border-line2">
                  {(b) => (
                    <button type="button" aria-current={board.id === b.id ? 'true' : undefined} onClick={() => select(b.id)} className={cn('ui-press -my-1 flex min-w-0 flex-1 flex-col rounded-btn px-2 py-1 text-left', board.id === b.id ? 'bg-bg' : 'hover:bg-bg')}>
                      <BoardChip color={b.color} className={board.id === b.id ? 'font-semibold' : undefined}>
                        {b.name}
                      </BoardChip>
                      <span className="pl-[18px] text-xs text-ink3">{plural(v.stagesOf(b.id).length, 'stage')}</span>
                    </button>
                  )}
                </SortableRows>
              ) : (
                <div className="px-3.5 pb-3">
                  <Explain>No live boards. Add one, or restore an archived board.</Explain>
                </div>
              )}
            </Card>
            {archived.length ? (
              <Card pad={false}>
                <div className="px-3.5 pt-3 pb-1.5">
                  <div className="text-md font-semibold">Archived</div>
                  <Explain>Kept for history. Not offered for new work.</Explain>
                </div>
                <ul aria-label="Archived boards" className="flex flex-col border-t border-line2">
                  {archived.map((b) => (
                    <li key={b.id} className="flex items-center gap-2 border-b border-line2 px-3.5 py-2 last:border-b-0">
                      <button type="button" aria-current={board.id === b.id ? 'true' : undefined} onClick={() => select(b.id)} className="min-w-0 flex-1 text-left">
                        <BoardChip color={b.color} className="text-ink2">
                          {b.name}
                        </BoardChip>
                      </button>
                      <Button size="xs" icon={ArchiveRestore} onClick={() => void run(() => archiveBoard(b.id, false), `${b.name} restored`)}>
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
          <BoardPanel key={board.id} board={board} onEdit={() => setDialog(board)} />
        </div>
      ) : (
        <EmptyState
          title="No boards yet"
          body="A board is one team’s lane of work: design, video, social. Add the first one to start giving out tasks."
          action={
            <Button variant="dark" icon={Plus} onClick={() => setDialog('new')}>
              New board
            </Button>
          }
        />
      )}
      {dialog ? (
        <BoardDialog
          board={dialog === 'new' ? null : dialog}
          onClose={() => setDialog(null)}
          onSaved={(b) => {
            setDialog(null);
            q.set({ board: b.id });
          }}
        />
      ) : null}
    </>
  );
}
