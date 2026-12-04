/**
 * Boards and stages: each team's board, who is on it, and the steps a task takes across it.
 *
 * A board's stages decide whose turn a task is, and the people on it decide whose "team's
 * work" it is. The rules that keep a board workable are written out on the page, and each
 * control that a rule stops says so before it is clicked. Archiving and deleting are decided
 * on counts taken across the whole workspace (`boardUsageFor`), not on what the viewer can see.
 */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ArrowRight, Lock, Pencil, Plus, Star, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { archiveBoard, archiveStage, boardUsageFor, deleteBoard, reorderBoards, reorderStages, saveBoard, saveStage, setBoardPeople, STAGE_TEMPLATES, type BoardUsage } from '@/data/actions';
import { scopeOf, withCustom, type Scope } from '@/domain/permissions';
import type { Board, Member, Stage, StageKind, StepRole } from '@/domain/types';
import { fmtDuration, plural } from '@/lib/dates';
import { cn, sortBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Banner, BoardChip, Button, Card, Combobox, confirm, Dialog, Dot, DurationInput, EmptyState, Field, Icon, IconButton, Input, linkClass, LinkButton, PageHeader, Pill, Segmented, Select, Switch, Who } from '@/ui';
import { Checks, ColorInput, Explain, HEX6, Section, SortableRows, tintOf, type CheckItem } from './common';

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
  'A board that has ever held a task, or that a client’s plan or a package names, is archived and never deleted, so no history is left pointing at nothing. Only a board that has held no work can be deleted.',
  'Who is on a board is changed by someone who manages people, or by someone who runs boards and can see that board’s work themselves.',
];

const sitsIn = (v: View, stageId: string) => v.tasks.filter((t) => t.stageId === stageId && !t.cancelledAt).length;
const passedThrough = (v: View, stageId: string) => v.tasks.some((t) => t.stageId === stageId || t.steps.some((s) => s.stageId === stageId));

// ---------------------------------------------------------------- what a board holds

/** A board's counts as far as this person can see: the fallback when the whole-workspace counts cannot be asked for. */
function seenUsage(v: View, boardId: string): BoardUsage {
  const tasks = v.tasks.filter((t) => t.boardId === boardId);
  const naming = v.planVersions.filter((p) => p.lines.some((l) => l.boardId === boardId));
  const live = v.planVersions.filter((p) => p.lines.some((l) => l.boardId === boardId && l.count > 0) && !v.planVersions.some((q) => q.clientId === p.clientId && q.effectiveMonth > p.effectiveMonth));
  return {
    tasks: tasks.length,
    openTasks: tasks.filter((t) => !t.completedAt && !t.cancelledAt).length,
    planClients: new Set(naming.map((p) => p.clientId)).size,
    livePlanClients: new Set(live.map((p) => p.clientId)).size,
    packages: v.packages.filter((p) => p.lines.some((l) => l.boardId === boardId)).map((p) => p.name),
    services: v.services.filter((s) => s.boardId === boardId).map((s) => s.name),
    openings: v.openings.filter((o) => o.boardId === boardId).length,
    people: v.members.filter((m) => m.status !== 'deactivated' && m.boardIds.includes(boardId)).length,
  };
}

/**
 * What a board holds, counted across the whole workspace and read again whenever the data
 * changes. `exact` is false only when those counts could not be asked for and the figures are
 * what this person can see.
 */
function useBoardUsage(boardId: string): { usage: BoardUsage; exact: boolean } {
  const v = useView();
  return useMemo(() => {
    const whole = boardUsageFor(boardId);
    return whole ? { usage: whole, exact: true } : { usage: seenUsage(v, boardId), exact: false };
  }, [v, boardId]);
}

/** Why a board cannot be archived, in the action's words. Null when it can. */
export function archiveBlockOf(board: Board, u: Pick<BoardUsage, 'openTasks' | 'livePlanClients'>): string | null {
  if (u.openTasks) return `${board.name} still has ${plural(u.openTasks, 'open task')}. Finish or drop them first.`;
  if (u.livePlanClients) return `A client’s plan still creates work on ${board.name}. Move those lines to another board first.`;
  return null;
}

/** Why a board cannot be deleted, in the action's words. Null when it can. */
export function deleteBlockOf(board: Board, u: Pick<BoardUsage, 'tasks' | 'planClients' | 'packages'>): string | null {
  if (u.tasks) return `${board.name} has held ${plural(u.tasks, 'task')}, so it cannot be deleted. Archive it instead: its history stays whole.`;
  if (u.planClients) return `${u.planClients} client${u.planClients === 1 ? '’s plan names' : 's’ plans name'} ${board.name}, so it cannot be deleted. Archive it instead.`;
  if (u.packages.length) return `${u.packages.length === 1 ? 'The package' : 'The packages'} ${u.packages.join(', ')} ${u.packages.length === 1 ? 'has' : 'have'} lines on ${board.name}. Move those lines to another board first.`;
  return null;
}

/** Why an archived board cannot be restored, in the action's words. Null when it can. */
export function restoreBlockOf(v: View, board: Board): string | null {
  return v.activeBoards.some((b) => b.id !== board.id && b.name.toLowerCase() === board.name.toLowerCase()) ? `Another board is called ${board.name} now. Rename that one before restoring this.` : null;
}

// ---------------------------------------------------------------- who is on a board

/** How far a person's sight of tasks reaches: their role, with anything set for them alone laid over it. */
function taskReach(v: View, m: Member): Scope {
  const role = v.role(m.roleId);
  return role ? scopeOf(withCustom(role, m.custom), 'tasks.view') : 'none';
}

/** What being on a board gives a person, by how far their sight of tasks reaches. */
const REACH: Record<Scope, string> = {
  all: 'Sees every board anyway',
  team: 'Sees all of this board’s work',
  own: 'Sees only the tasks they are on here',
  none: 'Their role cannot see tasks',
};

/** Why this person may not change who is on a board, in the action's words. Null when they may. */
export function placeBlockOf(v: View, board: Board): string | null {
  if (v.can('people.manage')) return null;
  if (v.can('settings.boards') && (v.scope('tasks.view') === 'all' || v.session.member.boardIds.includes(board.id))) return null;
  return `You can change who is on ${board.name} only if you can see its work yourself.`;
}

const onBoard = (v: View, boardId: string) => v.members.filter((m) => m.status !== 'deactivated' && m.boardIds.includes(boardId));
const personOption = (v: View, m: Member) => ({ value: m.userId, label: v.name(m.userId), sub: [m.title, m.status === 'invited' ? 'Invited' : ''].filter((x) => x !== '').join(' · ') || undefined, avatar: true, tone: v.user(m.userId)?.tone });

// ---------------------------------------------------------------- board dialog

interface BoardForm {
  name: string;
  color: string;
  tint: string;
  leadId: string | null;
  template: keyof typeof STAGE_TEMPLATES;
  /** For a new board: who starts on it. */
  peopleIds: string[];
}

const NAME_MAX = 40;

function BoardDialog({ board, onClose, onSaved }: { board: Board | null; onClose: () => void; onSaved: (b: Board) => void }) {
  const v = useView();
  const run = useAct();
  const firstFree = SWATCHES.find((c) => !v.boards.some((b) => b.color.toUpperCase() === c)) ?? SWATCHES[0]!;
  const [f, setF] = useState<BoardForm>(() => (board ? { name: board.name, color: board.color, tint: board.tint, leadId: board.leadId, template: 'approval', peopleIds: [] } : { name: '', color: firstFree, tint: tintOf(firstFree), leadId: null, template: 'approval', peopleIds: [] }));
  const [ownTint, setOwnTint] = useState(!!board && board.tint.toUpperCase() !== tintOf(board.color));
  const [tried, setTried] = useState(false);

  const name = f.name.trim();
  const taken = v.boards.some((b) => b.id !== board?.id && !b.archivedAt && b.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the board.' : taken ? `A board called ${name} already exists.` : name.length > NAME_MAX ? `Keep the board’s name to ${NAME_MAX} characters: it has to fit the sidebar.` : undefined;
  // A name that is taken or too long is said at once; an empty one only after trying to save.
  const showNameError = tried || (name !== '' && !!nameError);
  const sameAsArchived = !nameError && v.boards.some((b) => b.id !== board?.id && !!b.archivedAt && b.name.toLowerCase() === name.toLowerCase());
  const colorError = !HEX6.test(f.color) ? 'Write the colour as #RRGGBB.' : undefined;
  const tintError = !HEX6.test(f.tint) ? 'Write the colour as #RRGGBB.' : undefined;

  const save = async () => {
    setTried(true);
    if (nameError || colorError || tintError) return;
    const row = await run(
      () => saveBoard({ id: board?.id, name, color: f.color.toUpperCase(), tint: f.tint.toUpperCase(), leadId: f.leadId, template: board ? undefined : f.template, peopleIds: board ? undefined : f.peopleIds }),
      board ? `${name} saved` : f.peopleIds.length ? `Board ${name} added with ${plural(f.peopleIds.length, 'person', 'people')} on it` : `Board ${name} added`,
    );
    if (row) onSaved(row);
  };

  const people = sortBy(v.activeMembers, (m) => v.name(m.userId)).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title || undefined, avatar: true, tone: v.user(m.userId)?.tone }));
  const starters = sortBy(
    v.members.filter((m) => m.status !== 'deactivated'),
    (m) => v.name(m.userId),
  ).map((m) => personOption(v, m));
  const leadNotOn = !board && !!f.leadId && f.peopleIds.length > 0 && !f.peopleIds.includes(f.leadId);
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
        <Field
          label="Board name"
          required
          error={showNameError ? nameError : undefined}
          hint={sameAsArchived ? `An archived board is also called ${name}. Restoring that one later will need one of the two renamed.` : undefined}
          labelRight={name.length >= NAME_MAX - 8 ? <span className="num text-xs text-ink3">{`${name.length} of ${NAME_MAX}`}</span> : undefined}
        >
          <Input autoFocus value={f.name} maxLength={NAME_MAX} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Motion graphics" />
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
          <Field
            label="People on this board"
            hint={
              leadNotOn
                ? `${v.name(f.leadId)} leads this board but is not among the people on it. Leading a board does not put someone on it.`
                : 'Who works on it. Someone whose role reaches their team’s work sees everything on the boards they are on. This can be changed afterwards.'
            }
          >
            <Combobox multiple searchable value={f.peopleIds} onChange={(peopleIds) => setF({ ...f, peopleIds })} options={starters} placeholder="Nobody yet" />
          </Field>
        )}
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

// ---------------------------------------------------------------- the people on a board

function BoardPeople({ board }: { board: Board }) {
  const v = useView();
  const run = useAct();
  const [picked, setPicked] = useState<string[]>([]);
  const archived = !!board.archivedAt;
  const on = sortBy(onBoard(v, board.id), (m) => v.name(m.userId));
  const ids = on.map((m) => m.userId);
  const others = sortBy(
    v.members.filter((m) => m.status !== 'deactivated' && !m.boardIds.includes(board.id)),
    (m) => v.name(m.userId),
  );
  // People who see this board without being on it, because their role (or their own permissions) shows them every task.
  const anyway = v.activeMembers.filter((m) => !m.boardIds.includes(board.id) && taskReach(v, m) === 'all').length;
  const block = archived ? `${board.name} is archived. Restore it before changing who is on it.` : placeBlockOf(v, board);
  const lead = board.leadId ? v.member(board.leadId) : undefined;
  const leadOff = !!lead && lead.status !== 'deactivated' && !ids.includes(lead.userId);
  const seesAll = v.scope('tasks.view') === 'all';

  const add = async (userIds: string[]) => {
    const names = userIds.map((id) => v.name(id));
    const done = await run(() => setBoardPeople(board.id, [...ids, ...userIds]), `${names.length <= 2 ? names.join(' and ') : plural(names.length, 'person', 'people')} added to ${board.name}`);
    if (done) setPicked([]);
  };

  const remove = async (m: Member) => {
    const name = v.name(m.userId);
    const reach = taskReach(v, m);
    const held = v.tasks.filter((t) => t.boardId === board.id && !t.completedAt && !t.cancelledAt && t.steps.some((s) => s.userId === m.userId && !s.doneAt)).length;
    const what =
      reach === 'all'
        ? `${name} sees every board anyway, so nothing changes in what they can see.`
        : reach === 'team'
          ? `${name} stops seeing the rest of ${board.name}’s work. Tasks they are on stay theirs and stay visible to them.`
          : reach === 'own'
            ? `${name} only sees the tasks they are on, so that stays the same. ${board.name} leaves their sidebar unless they have a task on it.`
            : `${name}’s role cannot see tasks, so nothing changes in what they can see.`;
    const ok = await confirm({
      title: `Take ${name} off ${board.name}?`,
      body: (
        <>
          {what}
          {held > 0 ? ` They still have ${plural(held, 'open task')} here${seesAll ? '' : ' that you can see'}: those are not moved.` : ''}
          {board.leadId === m.userId ? ` They stay the board’s lead: that is changed in Edit board.` : ''}
        </>
      ),
      confirmLabel: 'Take off',
      danger: true,
    });
    if (!ok) return;
    await run(
      () =>
        setBoardPeople(
          board.id,
          ids.filter((id) => id !== m.userId),
        ),
      `${name} taken off ${board.name}`,
    );
  };

  return (
    <Section
      title="People on this board"
      sub={`${on.length === 0 ? 'Nobody is on it' : `${plural(on.length, 'person is', 'people are')} on it`}${anyway > 0 ? ` · ${plural(anyway, 'more sees', 'more see')} it because they see every task` : ''}`}
      pad={false}
    >
      <div className="px-[18px] pb-3">
        <Explain>Being on a board decides whose team’s work it is: someone whose role reaches their team’s work sees everything on the boards they are on. It does not change what their role lets them do.</Explain>
      </div>
      {on.length ? (
        <ul aria-label={`People on ${board.name}`} className="flex flex-col">
          {on.map((m) => {
            const name = v.name(m.userId);
            return (
              <li key={m.id} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <Who name={name} tone={v.user(m.userId)?.tone} sub={m.title || undefined} />
                    {board.leadId === m.userId ? <Pill tone="ink">Lead</Pill> : null}
                    {m.status === 'invited' ? <Pill tone="warn">Invited</Pill> : null}
                  </div>
                  {/* Under the name, past the avatar: the role they hold, and what being here gives them. */}
                  <p className="mt-1 truncate pl-[37px] text-xs text-ink3">
                    <span className="font-medium text-ink2">{v.role(m.roleId)?.name ?? 'No role'}</span> · <span>{REACH[taskReach(v, m)]}</span>
                  </p>
                </div>
                <IconButton icon={UserMinus} label={block ? `${name} cannot be taken off: ${block}` : `Take ${name} off ${board.name}`} variant="ghost" size="sm" disabled={!!block || run.pending} onClick={() => void remove(m)} />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="border-t border-line2 px-[18px] py-3">
          <Explain>Nobody is on this board yet. People who see every task still see it; nobody else does until they are put on it or given a task here.</Explain>
        </div>
      )}
      {leadOff ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line2 px-[18px] py-2.5">
          <Explain>
            {v.name(lead!.userId)} leads this board but is not on it. Leading a board does not change what someone sees.
          </Explain>
          {block ? null : (
            <LinkButton tone="muted" disabled={run.pending} onClick={() => void add([lead!.userId])}>
              Put them on it
            </LinkButton>
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 border-t border-line2 px-[18px] py-3">
        <Icon icon={UserPlus} size={15} className="text-ink3" />
        <Combobox multiple searchable className="w-[280px]" label="Add people" placeholder="Add people" value={picked} onChange={setPicked} disabled={!!block || others.length === 0} options={others.map((m) => ({ ...personOption(v, m), keywords: v.role(m.roleId)?.name }))} />
        <Button size="sm" variant="dark" disabled={!!block || picked.length === 0} loading={run.pending} onClick={() => void add(picked)}>
          {picked.length ? `Add ${plural(picked.length, 'person', 'people')}` : 'Add'}
        </Button>
        {block ? (
          <Explain className="flex min-w-0 flex-1 items-start gap-1">
            <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
            {block}
          </Explain>
        ) : others.length === 0 ? (
          <Explain className="min-w-0 flex-1">Everyone in the workspace is already on this board.</Explain>
        ) : null}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- deleting a board

function DeleteBoardDialog({ board, onClose, onDeleted }: { board: Board; onClose: () => void; onDeleted: () => void }) {
  const v = useView();
  const run = useAct();
  const fresh = useBoardUsage(board.id);
  // Once the board is gone its counts are too: keep showing the ones the decision was made on.
  const [shown, setShown] = useState(fresh);
  if (shown !== fresh && v.board(board.id)) setShown(fresh);
  const { usage: u, exact } = shown;
  const stages = v.stagesOf(board.id).length;
  const archived = !!board.archivedAt;
  const block = deleteBlockOf(board, u);
  const archiveBlock = archived ? null : archiveBlockOf(board, u);
  const one = (names: string[]) => names.length === 1;

  const checks: Array<CheckItem | false> = [
    u.tasks
      ? { state: 'stop', title: `${plural(u.tasks, 'task has', 'tasks have')} been on this board`, detail: `${u.openTasks ? `${plural(u.openTasks, 'is', 'are')} still open. ` : 'All finished or dropped. '}A board that has held work is kept, so its history stays whole.` }
      : { state: 'ok', title: 'No task has ever been on it' },
    u.planClients
      ? { state: 'stop', title: `${plural(u.planClients, 'client’s plan names', 'clients’ plans name')} it`, detail: u.livePlanClients ? `${plural(u.livePlanClients, 'plan still creates', 'plans still create')} work on it every month.` : 'None of them creates work on it any more, but each client’s history still points here.' }
      : { state: 'ok', title: 'No client’s plan names it' },
    u.packages.length
      ? { state: 'stop', title: `${one(u.packages) ? 'The package' : 'The packages'} ${u.packages.join(', ')} ${one(u.packages) ? 'has' : 'have'} lines on it`, detail: 'Move those lines to another board in Services and packages first.' }
      : { state: 'ok', title: 'No package has lines on it' },
    !block && { state: 'note', title: stages ? `Its ${plural(stages, 'stage')} ${stages === 1 ? 'is' : 'are'} removed with it` : 'It has no stages to remove' },
    !block && u.people > 0 && { state: 'note', title: `${plural(u.people, 'person is', 'people are')} taken off it`, detail: 'Nothing else about them changes: their role and their other boards stay.' },
    !block && u.services.length > 0 && { state: 'note', title: `${one(u.services) ? 'The service' : 'The services'} ${u.services.join(', ')} will have no board`, detail: 'Choose another board for it in Services and packages.' },
    !block && u.openings > 0 && { state: 'note', title: `${plural(u.openings, 'open role')} in hiring will name no board` },
  ];

  const remove = async () => {
    if (block) return;
    const done = await run(() => deleteBoard(board.id), (r) => `${r.name} deleted`);
    if (done) onDeleted();
  };
  const archiveInstead = async () => {
    const row = await run(() => archiveBoard(board.id, true), `${board.name} archived`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Delete ${board.name}?`}
      description="Deleting cannot be undone, so it is only for a board that has never held work. This is what was checked."
      size="md"
      onSubmit={block ? undefined : remove}
      footer={
        block ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            {!archived && !archiveBlock ? (
              <Button variant="dark" icon={Archive} loading={run.pending} onClick={archiveInstead}>
                Archive instead
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" icon={Trash2} loading={run.pending}>
              Delete board
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3.5">
        <Checks aria-label={`Checks before deleting ${board.name}`} items={checks} />
        {!exact ? <Banner tone="info">These counts are what you can see. The delete itself checks the whole workspace and is refused if anything is in the way.</Banner> : null}
        {block ? (
          <Banner tone="warn" icon={Lock} title="This board cannot be deleted">
            {block}
            {archived
              ? ' It is already archived: out of the sidebar, the pickers and new plans, with its history kept.'
              : archiveBlock
                ? ` It cannot be archived yet either: ${archiveBlock}`
                : ' Archiving takes it out of the sidebar, the pickers and new plans, and keeps everything it has held.'}
          </Banner>
        ) : (
          <Banner tone="ok" title="Nothing is in the way">
            {board.name} has never held work, so nothing is lost but the board itself{stages ? ' and its stages' : ''}. The audit log keeps a record that it existed.
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- one board

function BoardPanel({ board, onEdit, onDelete }: { board: Board; onEdit: () => void; onDelete: () => void }) {
  const v = useView();
  const run = useAct();
  const [stageDialog, setStageDialog] = useState<Stage | 'new' | null>(null);
  const [removing, setRemoving] = useState<Stage | null>(null);
  const live = v.stagesOf(board.id);
  const movable = live.filter((s) => s.kind !== 'done');
  const fixed = live.filter((s) => s.kind === 'done');
  const seesAll = v.scope('tasks.view') === 'all';
  // Counted across the whole workspace, so the reasons below are the ones the action would give.
  const { usage, exact } = useBoardUsage(board.id);
  const open = usage.openTasks;
  const archived = !!board.archivedAt;
  const lead = v.person(board.leadId);
  const archiveBlock = archived ? null : archiveBlockOf(board, usage);
  const restoreBlock = archived ? restoreBlockOf(v, board) : null;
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
          {exact ? ` It has no open tasks${usage.tasks ? `, and its ${plural(usage.tasks, 'finished or dropped task')} stay where they are` : ''}.` : ' If it has open tasks you cannot see, the archive is refused and says how many.'}
          {usage.people ? ` The ${plural(usage.people, 'person', 'people')} on it stay on it, for when it is restored.` : ''}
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
        sub={archived ? 'Not offered for new work. Restore it to use it again.' : `${plural(live.length, 'stage')} · ${plural(open, 'open task')}${exact ? '' : ' you can see'}`}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" icon={Pencil} onClick={onEdit} disabled={archived}>
              Edit board
            </Button>
            <Button size="sm" icon={archived ? ArchiveRestore : Archive} onClick={toggleArchive} disabled={!!archiveBlock || !!restoreBlock || run.pending}>
              {archived ? 'Restore board' : 'Archive board'}
            </Button>
            <IconButton icon={Trash2} label="Delete board" variant="outline" size="sm" onClick={onDelete} disabled={run.pending} />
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
        {restoreBlock ? (
          <Explain className="mt-2 flex items-start gap-1">
            <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
            Cannot be restored yet: {restoreBlock}
          </Explain>
        ) : null}
      </Section>

      <BoardPeople board={board} />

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
  // Held here, not in the board's panel: the panel goes when its board does.
  const [deleting, setDeleting] = useState<Board | null>(null);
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
                      <span className="pl-[18px] text-xs text-ink3">
                        {plural(v.stagesOf(b.id).length, 'stage')} · {plural(onBoard(v, b.id).length, 'person', 'people')}
                      </span>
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
                  {archived.map((b) => {
                    const clash = restoreBlockOf(v, b);
                    return (
                      <li key={b.id} className="flex flex-col gap-1 border-b border-line2 px-3.5 py-2 last:border-b-0">
                        <div className="flex items-center gap-2">
                          <button type="button" aria-current={board.id === b.id ? 'true' : undefined} onClick={() => select(b.id)} className="min-w-0 flex-1 text-left">
                            <BoardChip color={b.color} className="text-ink2">
                              {b.name}
                            </BoardChip>
                          </button>
                          <Button size="xs" icon={ArchiveRestore} disabled={!!clash || run.pending} onClick={() => void run(() => archiveBoard(b.id, false), `${b.name} restored`)}>
                            Restore
                          </Button>
                        </div>
                        {clash ? <Explain>{clash}</Explain> : null}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ) : null}
          </div>
          <BoardPanel key={board.id} board={board} onEdit={() => setDialog(board)} onDelete={() => setDeleting(board)} />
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
      {deleting ? (
        <DeleteBoardDialog
          board={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            q.set({ board: null });
          }}
        />
      ) : null}
    </>
  );
}
