/**
 * A client's deliverables, month by month: what each month gets, who does each stage, and
 * whether a deliverable comes every month or one time. Beside the editor sits what saving
 * would do — the tasks it would create, the ones it would leave over, and the hours it puts
 * on each person.
 *
 * A plan is versioned by month. A month with no plan of its own follows the latest one
 * before it, without that one's one-time deliverables. Saving never rewrites a month that
 * has passed.
 *
 *   ?month=YYYY-MM   the month being planned (the first month the plan matters when absent)
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Minus, Package as PackageIcon, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { cancelTasks, createMonth, retainerFor, savePlan } from '@/data/actions';
import { capacityFor, clientMonth, previewMonth } from '@/data/select';
import { canEditPlan } from '@/domain/access';
import { fitOf } from '@/domain/capacity';
import { planFor, planLoad, rhythmLabel, workStages } from '@/domain/plans';
import type { Client, ID, MonthKey, PlanLine, PlanVersion, Rhythm, StepRole } from '@/domain/types';
import { addMonths, eachDay, fmtDate, fmtDuration, fmtMonth, isMonthKey, monthEnd, monthKey, monthName, monthStart, plural } from '@/lib/dates';
import { cn, firstName, sortBy, sumBy, uniq } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { Avatar, Banner, BoardChip, Button, Card, CardHeader, Combobox, confirm, DurationInput, EmptyState, Field, Icon, IconButton, Input, LinkButton, linkClass, Menu, NumberInput, Pill, Select, Table, TBody, Td, Th, THead, Who, type PillTone } from '@/ui';
import { previewSurplus } from './month';
import { lineIcon } from './parts';

interface DraftLine extends PlanLine {
  /** Steady for the life of the row on screen. A line not saved yet has an empty `key`. */
  uid: string;
  once: boolean;
}

const DUE: Array<{ value: Rhythm['kind']; label: string }> = [
  { value: 'weekly', label: 'Spread over the month' },
  { value: 'anytime', label: 'Any time in the month' },
  { value: 'with_creative', label: 'With the creative' },
  { value: 'by_day', label: 'All by day' },
  { value: 'on_day', label: 'All on day' },
];

type Often = 'monthly' | 'once';
const OFTEN: Array<{ value: Often; label: string }> = [
  { value: 'monthly', label: 'Every month' },
  { value: 'once', label: 'One time' },
];

const PLATFORMS = ['IG', 'FB', 'YT', 'LI', 'X', 'WA', 'Web'];

const ROLE_WORDS: Record<StepRole, string> = { owner: 'Owner', copy: 'Copy', reviewer: 'Reviewer', contact: 'Client contact' };

const FIT: Record<'fits' | 'tight' | 'over', { label: string; tone: PillTone }> = { fits: { label: 'Fits', tone: 'ok' }, tight: { label: 'Tight', tone: 'warn' }, over: { label: 'Over', tone: 'bad' } };

/** One row of the editor: deliverable, board, type, how many, due, owner, remove. The heading row uses the same columns. */
const ROW = 'grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_124px_116px_minmax(0,1.45fr)_minmax(0,1.1fr)_32px] gap-2';

const total = (lines: ReadonlyArray<Pick<PlanLine, 'count'>>) => sumBy(lines, (l) => l.count);

/** "28 deliverables a month", "28 a month and 1 one time", "3 deliverables, one time". */
function countWords(lines: ReadonlyArray<Pick<PlanLine, 'count' | 'once'>>, repeats = true): string {
  const all = total(lines);
  const single = repeats ? total(lines.filter((l) => l.once)) : all;
  const monthly = all - single;
  if (!single) return `${plural(monthly, 'deliverable')} a month`;
  if (!monthly) return `${plural(single, 'deliverable')}, one time`;
  return `${monthly} a month and ${single} one time`;
}

const joinAnd = (words: string[]) => (words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/**
 * The month the Plan tab opens on when the address names none: this month when a plan is in
 * force, otherwise the month the plan (or the work) starts. So a client who begins next
 * month is planned from next month, not from a month that owes nothing.
 */
export function planStartMonth(v: View, clientId: ID, versions: PlanVersion[]): MonthKey {
  const last = addMonths(v.month, 12);
  if (planFor(versions, v.month)) return v.month;
  const coming = versions.map((p) => p.effectiveMonth).filter((m) => m > v.month && m <= last).sort()[0];
  if (coming) return coming;
  const retainers = v.retainers.filter((r) => r.clientId === clientId);
  if (retainerFor(retainers, v.month, v.cal)) return v.month;
  const starts = retainers.filter((r) => r.status !== 'ended').map((r) => monthKey(r.startOn)).filter((m) => m > v.month && m <= last).sort()[0];
  return starts ?? v.month;
}

// ---------------------------------------------------------------- the tab

export function PlanTab({ client }: { client: Client }) {
  const v = useView();
  const q = useQuery();
  const versions = useMemo(
    () =>
      sortBy(
        v.planVersions.filter((p) => p.clientId === client.id),
        { by: (p) => p.effectiveMonth, desc: true },
        { by: (p) => p.createdAt, desc: true },
      ),
    [v, client.id],
  );
  const mayEdit = canEditPlan(v.access, client) && !client.archivedAt;
  // A month that has passed cannot be planned: its plan is read in the history below.
  const asked = q.get('month');
  const month = isMonthKey(asked) && asked >= v.month && asked <= addMonths(v.month, 12) ? asked : planStartMonth(v, client.id, versions);
  const setMonth = (m: MonthKey) => q.set({ month: m });
  const shown = planFor(versions, month);
  return (
    <>
      {mayEdit ? (
        <PlanEditor key={month} client={client} versions={versions} month={month} onMonth={setMonth} />
      ) : (
        <Card pad={false} aria-label="The plan" className="flex flex-col">
          <CardHeader className="mb-0 px-[18px] pt-[18px]" title="Deliverable plan" sub={`${client.name} · you can read the plan but not change it`} />
          <div className="px-[18px] py-3.5">
            <MonthStrip versions={versions} month={month} onPick={setMonth} />
          </div>
          {shown && shown.lines.length ? (
            <Table aria-label="Plan lines">
              <THead>
                <tr>
                  <Th>Deliverable</Th>
                  <Th width="16%">Board</Th>
                  <Th width={96} align="right">
                    How many
                  </Th>
                  <Th width="18%">Due</Th>
                  <Th width={96} align="right">
                    Time for one
                  </Th>
                  <Th width="18%">Owner</Th>
                </tr>
              </THead>
              <TBody>
                {shown.lines.map((l) => {
                  const board = v.board(l.boardId);
                  const owner = v.person(l.ownerId);
                  const once = l.once || !shown.repeats;
                  return (
                    <tr key={l.key} className="border-b border-line2">
                      <Td>
                        <span className="flex items-center gap-2.5">
                          <span className="grid size-[30px] flex-none place-items-center rounded-[9px]" style={{ background: board?.tint ?? 'var(--color-line2)' }}>
                            <Icon icon={lineIcon(l.icon)} size={15} />
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-base font-semibold">{l.name}</span>
                              {once ? <Pill tone="pur">One time</Pill> : null}
                            </span>
                            <span className="block truncate text-xs text-ink3">{l.description || l.type}</span>
                          </span>
                        </span>
                      </Td>
                      <Td>{board ? <BoardChip color={board.color}>{board.name}</BoardChip> : null}</Td>
                      <Td num align="right">
                        <b className="font-semibold">{l.count}</b>
                      </Td>
                      <Td className="text-ink2">{rhythmLabel({ ...l, once })}</Td>
                      <Td num align="right">
                        {fmtDuration(l.estimateMin)}
                      </Td>
                      <Td>{owner ? <Who name={owner.name} tone={owner.tone} size="sm" /> : <Pill tone="warn">No owner</Pill>}</Td>
                    </tr>
                  );
                })}
              </TBody>
            </Table>
          ) : (
            <EmptyState compact title={`Nothing is planned for ${fmtMonth(month)}`} body="The account manager sets what the client gets each month. Tasks are created from it." />
          )}
        </Card>
      )}
      <PlanHistory versions={versions} />
    </>
  );
}

// ---------------------------------------------------------------- the months

/**
 * The months that can be planned, as tabs: this month, the two after it, any later month
 * that already has a plan of its own, and whichever month is open. "Add month" reaches the
 * rest of the coming year. A month with no plan of its own is "carried forward": it owes
 * what the plan in force before it owes every month.
 */
function MonthStrip({ versions, month, onPick }: { versions: PlanVersion[]; month: MonthKey; onPick: (m: MonthKey) => void }) {
  const v = useView();
  const own = new Set(versions.map((p) => p.effectiveMonth));
  const months = uniq([v.month, addMonths(v.month, 1), addMonths(v.month, 2), ...versions.map((p) => p.effectiveMonth).filter((m) => m > v.month), month]).sort();
  const more = Array.from({ length: 12 }, (_, i) => addMonths(v.month, i + 1)).filter((m) => !months.includes(m));
  const words = (m: MonthKey): string => {
    const p = planFor(versions, m);
    if (!p) return m === v.month ? 'This month · nothing set' : 'Nothing set';
    const how = m === v.month ? 'this month' : own.has(m) ? 'its own plan' : 'carried forward';
    // A month after a plan of one-time work alone: the plan reaches it and asks for nothing.
    if (total(p.lines) === 0 && !own.has(m)) return m === v.month ? 'This month · nothing owed' : 'Nothing owed';
    return `${plural(total(p.lines), 'deliverable')} · ${how}`;
  };
  return (
    <div className="flex flex-wrap items-stretch gap-2">
      <div role="tablist" aria-label="Month being planned" className="flex flex-wrap items-stretch gap-2">
        {months.map((m) => {
          const on = m === month;
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onPick(m)}
              className={cn('ui-press flex min-w-[168px] flex-col items-start rounded-[12px] border px-3.5 py-2 text-left transition-colors duration-150', on ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-[#dcd5da] hover:bg-bg')}
            >
              <span className="text-base font-semibold">{fmtMonth(m)}</span>
              <span className={cn('text-xs', on ? 'text-white/75' : 'text-ink3')}>{words(m)}</span>
            </button>
          );
        })}
      </div>
      {more.length ? (
        <Menu
          align="start"
          trigger={
            <button type="button" className="ui-press flex items-center gap-1.5 rounded-[12px] border border-dashed border-line px-3.5 text-base font-semibold text-ink2 hover:border-[#dcd5da] hover:bg-bg hover:text-ink">
              <Icon icon={Plus} size={15} />
              Add month
            </button>
          }
          items={more.map((m) => ({ label: fmtMonth(m), hint: words(m), onSelect: () => onPick(m) }))}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- the editor

interface Saved {
  month: MonthKey;
  created: number;
  surplus: ID[];
  onBoards: boolean;
  later: MonthKey[];
}

function PlanEditor({ client, versions, month, onMonth }: { client: Client; versions: PlanVersion[]; month: MonthKey; onMonth: (m: MonthKey) => void }) {
  const v = useView();
  const run = useAct();
  const openTask = useOpenTask();
  const seq = useRef(0);
  const base = useMemo(() => planFor(versions, month), [versions, month]);
  // A plan saved as one batch (`repeats` off) is a month of one-time deliverables.
  const toDraft = (p: Pick<PlanVersion, 'lines' | 'repeats'> | null): DraftLine[] => (p?.lines ?? []).map((l) => ({ ...l, platforms: [...l.platforms], once: !!l.once || !p!.repeats, uid: l.key || `new_${++seq.current}` }));

  const [lines, setLines] = useState<DraftLine[]>(() => toDraft(base));
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [fresh, setFresh] = useState<string | null>(null);

  // The plan changed underneath (someone else saved it) and nothing is in hand: show it as it is now.
  useEffect(() => {
    if (dirty) return;
    setLines(toDraft(base));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base?.id, base?.createdAt]);

  const touch = () => {
    setDirty(true);
    setSaved(null);
  };
  const patch = (uid: string, change: Partial<DraftLine>) => {
    touch();
    setLines((cur) => cur.map((l) => (l.uid === uid ? { ...l, ...change } : l)));
  };
  const remove = (uid: string) => {
    touch();
    setLines((cur) => cur.filter((l) => l.uid !== uid));
  };
  const add = () => {
    touch();
    const uid = `new_${++seq.current}`;
    setFresh(uid);
    setLines((cur) => [...cur, { uid, key: '', name: '', description: '', boardId: v.activeBoards[0]?.id ?? '', type: '', count: 4, rhythm: { kind: 'weekly' }, ownerId: null, reviewerId: null, copyId: null, estimateMin: 60, platforms: [], icon: 'file', once: false }]);
  };
  const toggle = (uid: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  const discard = () => {
    setLines(toDraft(base));
    setNote('');
    setDirty(false);
    setTried(false);
  };
  const pick = async (m: MonthKey) => {
    if (m === month) return;
    if (dirty && !(await confirm({ title: `Leave ${fmtMonth(month)} without saving?`, body: 'The changes on screen have not been saved, and are lost if you open another month.', confirmLabel: 'Discard them', danger: true }))) return;
    onMonth(m);
  };

  const fromPackage = async (packageId: ID) => {
    const pkg = v.packages.find((p) => p.id === packageId);
    if (!pkg) return;
    if (lines.length && !(await confirm({ title: `Start again from ${pkg.name}?`, body: 'The lines on screen are replaced by the package’s. A line with the same name on the same board keeps its people and its tasks. Nothing is saved until you save the plan.', confirmLabel: 'Replace the lines' }))) return;
    touch();
    setLines((cur) =>
      pkg.lines.map((pl) => {
        const same = cur.find((l) => l.boardId === pl.boardId && l.name.trim().toLowerCase() === pl.name.trim().toLowerCase());
        return { ...pl, platforms: [...pl.platforms], key: same?.key ?? '', ownerId: same?.ownerId ?? null, reviewerId: same?.reviewerId ?? null, copyId: same?.copyId ?? null, once: pkg.cycle === 'one_time', uid: same?.uid ?? `new_${++seq.current}` };
      }),
    );
  };

  // The draft as plan lines. A new line borrows its row id as a key so the preview can tell lines apart; it is saved with none.
  const draft = useMemo<PlanLine[]>(() => lines.map(({ uid, ...l }) => ({ ...l, key: l.key || uid })), [lines]);
  const count = total(lines);
  const single = total(lines.filter((l) => l.once));
  const byBoard = useMemo(() => {
    const n = new Map<ID, number>();
    for (const l of lines) n.set(l.boardId, (n.get(l.boardId) ?? 0) + l.count);
    return [...n].map(([boardId, units]) => ({ board: v.board(boardId), units })).sort((a, b) => b.units - a.units);
  }, [lines, v]);

  const thisMonth = month === v.month;
  const name = monthName(month);
  const full = fmtMonth(month);
  const ownPlan = versions.some((p) => p.effectiveMonth === month);
  const later = versions.map((p) => p.effectiveMonth).filter((m) => m > month).sort();
  // A month's tasks are on the boards from its first day, or sooner when someone created them ahead.
  const onBoards = thisMonth || v.ledger.some((t) => t.clientId === client.id && t.workMonth === month && t.origin === 'plan');
  const proposal = useMemo(() => previewMonth(v, client.id, month, draft), [v, client.id, month, draft]);
  const surplus = useMemo(() => (proposal && onBoards ? previewSurplus(v, client.id, proposal) : []), [proposal, onBoards, v, client.id]);
  const creates = proposal?.lines.filter((l) => l.tasks.length > 0) ?? [];
  const surplusByLine = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of surplus) n.set(t.planLineKey ?? '', (n.get(t.planLineKey ?? '') ?? 0) + 1);
    return [...n].map(([key, units]) => ({ name: draft.find((l) => l.key === key)?.name ?? base?.lines.find((l) => l.key === key)?.name ?? 'A line no longer in the plan', units }));
  }, [surplus, draft, base]);

  // Hours: what this plan asks of each person in the month, beside what the other plans they are on already ask.
  const load = useMemo(() => planLoad(draft, v.stagesOf, client.accountManagerId), [draft, v, client.accountManagerId]);
  const others = useMemo(() => {
    const out = new Map<ID | 'unassigned', number>();
    for (const c of v.clients) {
      if (c.id === client.id || c.archivedAt) continue;
      const cm = clientMonth(v, c.id, month);
      if (!cm?.retainer || !cm.version) continue;
      for (const [who, min] of planLoad(cm.version.lines, v.stagesOf, c.accountManagerId)) out.set(who, (out.get(who) ?? 0) + min);
    }
    return out;
  }, [v, client.id, month]);
  const capacity = useMemo(() => {
    const days = eachDay(monthStart(month), monthEnd(month));
    const out = new Map<ID, number>();
    for (const who of load.keys()) {
      const member = who === 'unassigned' ? undefined : v.member(who);
      if (member) out.set(member.userId, sumBy(days, (d) => capacityFor(v, member, d).minutes));
    }
    return out;
  }, [load, v, month]);
  const people = [...load].filter(([who]) => who !== 'unassigned').sort((a, b) => b[1] - a[1]);
  const unassigned = load.get('unassigned') ?? 0;
  const planMinutes = sumBy([...load.values()], (n) => n);
  const sold = clientMonth(v, client.id, month)?.retainer?.hoursPerMonth ?? null;

  const problems = lines.flatMap((l, i) => {
    const out: string[] = [];
    if (!l.name.trim()) out.push(`Line ${i + 1} needs a name.`);
    if (!v.board(l.boardId)) out.push(`${l.name.trim() || `Line ${i + 1}`}: choose a board.`);
    else if (v.board(l.boardId)?.archivedAt) out.push(`${l.name.trim() || `Line ${i + 1}`}: ${v.board(l.boardId)?.name} is archived. Choose another board.`);
    if ((l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day') && !(l.rhythm.day >= 1 && l.rhythm.day <= 31)) out.push(`${l.name.trim() || `Line ${i + 1}`}: the day of the month is from 1 to 31.`);
    return out;
  });

  const save = async () => {
    setTried(true);
    if (problems.length) return;
    const res = await run(
      () => savePlan(client.id, { effectiveMonth: month, lines: lines.map(({ uid: _uid, ...l }) => l), note }),
      () => `Plan saved for ${full}`,
    );
    if (!res) return;
    // The saved lines carry the keys the new ones were given: edit those from here on, or a second save would add them again.
    setLines(toDraft(res.version));
    setNote('');
    setDirty(false);
    setTried(false);
    setFresh(null);
    setSaved({ month, created: res.created, surplus: res.surplus, onBoards: res.onBoards, later: res.later });
  };

  const left = saved ? saved.surplus.map((id) => v.tasks.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => t != null && !t.cancelledAt && !t.completedAt) : [];
  const dropLeft = async () => {
    if (!saved || !left.length) return;
    if (!(await confirm({ title: `Drop ${plural(left.length, 'task')}?`, body: 'Nobody has started them. They stay in the month’s record as dropped, and the month stops owing them.', confirmLabel: 'Drop them', danger: true }))) return;
    await run(
      () =>
        cancelTasks(
          left.map((t) => t.id),
          `The plan was lowered from ${fmtMonth(saved.month)}`,
        ),
      `${plural(left.length, 'task')} dropped`,
    );
  };
  // A month to come can be put on the boards ahead of its first day, up to two months out.
  const ahead = saved && !saved.onBoards && saved.month <= addMonths(v.month, 2) ? (proposal?.tasks.length ?? 0) : 0;
  const createNow = () => run(() => createMonth(client.id, month), (n) => (n ? `${plural(n, 'task')} created for ${full}` : `${full} already has every task its plan asks for`));

  const packages = v.packages.filter((p) => !p.archivedAt && p.lines.length > 0);
  const lastMonth = fmtMonth(addMonths(v.month, -1));
  const laterWords = later.length ? `${joinAnd(later.map(fmtMonth))} ${later.length === 1 ? 'has a plan of its own and does' : 'have plans of their own and do'} not follow a change made here.` : '';

  return (
    <div className="grid grid-cols-1 items-start gap-4 min-[1560px]:grid-cols-[minmax(0,1fr)_330px]">
      <Card className="flex flex-col gap-4" aria-label="Plan editor">
        <CardHeader
          title="Deliverable plan"
          sub={`What ${client.name} gets, month by month. Each month’s tasks are created from it, on the board each deliverable names.`}
          className="mb-0"
          action={
            packages.length ? (
              <Menu
                align="end"
                trigger={
                  <Button variant="outline" size="sm" icon={PackageIcon}>
                    Start from a package
                  </Button>
                }
                items={packages.map((p) => ({ label: p.name, hint: p.cycle === 'monthly' ? `${total(p.lines)} a month` : `${total(p.lines)}, once`, onSelect: () => void fromPackage(p.id) }))}
              />
            ) : undefined
          }
        />

        <div className="flex flex-col gap-2">
          <MonthStrip versions={versions} month={month} onPick={(m) => void pick(m)} />
          <p className="text-sm text-ink2" data-testid="plan-month">
            {thisMonth ? `${name} is this month: saving adds what is missing to the boards straight away.` : ownPlan ? `${full} has a plan of its own.` : base ? `${full} carries on with the monthly deliverables of the months before it, until you save a change here.` : `Nothing is set for ${full} yet.`}
            {!thisMonth ? ` Nothing changes before ${fmtDate(monthStart(month))}.` : ''}
            {laterWords ? ` ${laterWords}` : ''}
          </p>
        </div>

        {saved ? (
          <Banner
            tone="ok"
            title={`Saved: ${fmtMonth(saved.month)}’s deliverables`}
            action={
              ahead > 0 ? (
                <Button size="sm" variant="dark" icon={Sparkles} onClick={createNow} loading={run.pending}>
                  Create {name}’s tasks now
                </Button>
              ) : undefined
            }
          >
            <span data-testid="plan-result">
              {saved.onBoards ? (saved.created ? `${plural(saved.created, 'task')} created for ${fmtMonth(saved.month)}.` : `No new tasks were needed for ${fmtMonth(saved.month)}.`) : `Its tasks are created on ${fmtDate(monthStart(saved.month))}; nothing changed in ${fmtMonth(v.month)}.`}{' '}
              {saved.surplus.length ? `${plural(saved.surplus.length, 'task')} not yet started ${saved.surplus.length === 1 ? 'is' : 'are'} now more than the plan asks for. ` : ''}
              {saved.later.length ? `${joinAnd(saved.later.map(fmtMonth))} ${saved.later.length === 1 ? 'keeps its own plan' : 'keep their own plans'}. ` : ''}
              {saved.month === v.month ? `Past months are never rewritten: ${lastMonth} and every month before it keep the plan they ran under.` : ''}
            </span>
            {left.length ? (
              <div className="mt-2 flex flex-col gap-1.5">
                <ul className="flex flex-col gap-0.5" aria-label="Tasks beyond the plan">
                  {left.map((t) => (
                    <li key={t.id}>
                      <LinkButton onClick={() => openTask(t.id)}>{t.title}</LinkButton>
                    </li>
                  ))}
                </ul>
                {v.can('tasks.cancel') ? (
                  <div>
                    <Button size="xs" variant="outline" onClick={dropLeft} loading={run.pending}>
                      Drop {left.length === 1 ? 'this task' : `these ${left.length} tasks`}
                    </Button>
                  </div>
                ) : (
                  <span className="text-sm">Someone who can drop tasks needs to drop them, or the month keeps owing them.</span>
                )}
              </div>
            ) : null}
          </Banner>
        ) : null}

        {lines.length === 0 ? (
          <EmptyState compact title={`No deliverables for ${full} yet`} body={base ? 'Every line has been taken out. Saving this leaves the client with nothing owed from this month.' : packages.length ? 'Add the first one, or start from a package.' : 'Add the first one: what it is, which board it goes on, how many, and when it is due.'} />
        ) : (
          <div>
            <div className={cn(ROW, 'border-b border-line pb-2 text-xs font-medium text-ink3')} aria-hidden="true">
              <span>Deliverable</span>
              <span>Board</span>
              <span>Type</span>
              <span>How many</span>
              <span>Due</span>
              <span>Owner</span>
              <span />
            </div>
            <ol aria-label="Plan lines">
              {lines.map((l, i) => {
                const board = v.board(l.boardId);
                const roles = new Map<StepRole, string[]>();
                for (const s of workStages(v.stagesOf(l.boardId))) roles.set(s.role, [...(roles.get(s.role) ?? []), s.name]);
                const label = l.name.trim() || `Line ${i + 1}`;
                const boardOptions = [...v.activeBoards, ...(board && board.archivedAt ? [board] : [])].map((b) => ({ value: b.id, label: b.archivedAt ? `${b.name} (archived)` : b.name }));
                const isOpen = open.has(l.uid);
                const reviewer = v.person(l.reviewerId);
                const copy = v.person(l.copyId);
                // What the row keeps folded away, in a line, so nothing set there goes unseen.
                const folded = [
                  `${fmtDuration(l.estimateMin)} each`,
                  l.rhythm.kind === 'weekly' && !l.once && l.count >= 4 ? `about ${rhythmLabel(l)}` : '',
                  roles.has('reviewer') ? (reviewer ? `reviewed by ${firstName(reviewer.name)}` : 'no reviewer yet') : '',
                  roles.has('copy') && copy ? `copy by ${firstName(copy.name)}` : '',
                  l.platforms.length ? l.platforms.join(', ') : '',
                ].filter(Boolean);
                return (
                  <li key={l.uid} className="border-b border-line2 py-2.5 last:border-b-0" aria-label={label}>
                    <div className={cn(ROW, 'items-center')}>
                      <Input aria-label="Deliverable" value={l.name} onChange={(e) => patch(l.uid, { name: e.target.value })} placeholder="Posters" invalid={tried && !l.name.trim()} autoFocus={fresh === l.uid} left={<Icon icon={lineIcon(l.icon)} size={15} className="text-ink3" />} />
                      <Select aria-label={`Board for ${label}`} value={board ? l.boardId : ''} onChange={(x) => patch(l.uid, { boardId: x })} options={boardOptions} placeholder="Choose" invalid={tried && !board} />
                      <Select<Often> aria-label={`How often ${label} is owed`} value={l.once ? 'once' : 'monthly'} onChange={(x) => patch(l.uid, { once: x === 'once' })} options={OFTEN} />
                      <span className="flex items-center gap-1">
                        <IconButton icon={Minus} label={`One fewer ${label}`} size="xs" variant="soft" tooltip={false} disabled={l.count <= 0} onClick={() => patch(l.uid, { count: Math.max(0, l.count - 1) })} />
                        <NumberInput value={l.count} onChange={(n) => patch(l.uid, { count: Math.max(0, Math.min(300, Math.round(n ?? 0))) })} min={0} max={300} aria-label={`How many ${label}`} className="num w-[48px] px-1 [&_input]:text-center" />
                        <IconButton icon={Plus} label={`One more ${label}`} size="xs" variant="soft" tooltip={false} disabled={l.count >= 300} onClick={() => patch(l.uid, { count: Math.min(300, l.count + 1) })} />
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Select
                          value={l.rhythm.kind}
                          onChange={(kind) => patch(l.uid, { rhythm: kind === 'by_day' || kind === 'on_day' ? { kind, day: 'day' in l.rhythm ? l.rhythm.day : kind === 'by_day' ? 20 : 28 } : { kind } })}
                          options={DUE}
                          aria-label={`When ${label} is due`}
                          className="min-w-0 flex-1"
                        />
                        {l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day' ? (
                          <NumberInput
                            value={l.rhythm.day}
                            onChange={(n) => patch(l.uid, { rhythm: { kind: l.rhythm.kind as 'by_day' | 'on_day', day: Math.round(n ?? 1) } })}
                            min={1}
                            max={31}
                            aria-label={`Day of the month for ${label}`}
                            className="num w-[46px] flex-none px-1 [&_input]:text-center"
                          />
                        ) : null}
                      </span>
                      <AssigneePicker label={`Owner of ${label}`} value={l.ownerId} onChange={(id) => patch(l.uid, { ownerId: id })} boardId={l.boardId} clientId={client.id} clearable placeholder="Unassigned" />
                      <IconButton icon={Trash2} label={`Remove ${label}`} size="sm" variant="ghost" onClick={() => remove(l.uid)} />
                    </div>
                    <button type="button" onClick={() => toggle(l.uid)} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} the details of ${label}`} className="mt-1.5 flex max-w-full items-center gap-1 text-xs text-ink3 hover:text-ink">
                      <Icon icon={isOpen ? ChevronDown : ChevronRight} size={13} className="flex-none" />
                      <span className="font-medium text-ink2">Details</span>
                      <span className="truncate">· {folded.join(' · ')}</span>
                    </button>
                    {isOpen ? (
                      <div className="mt-2 rounded-[12px] bg-bg p-3">
                        <div className="grid grid-cols-4 items-start gap-2.5">
                          <Field label="Called on a card" hint="One of them, as a task is titled.">
                            <Input value={l.type} onChange={(e) => patch(l.uid, { type: e.target.value })} placeholder={l.name.trim() || 'Poster'} />
                          </Field>
                          <Field label="Time for one">
                            <DurationInput value={l.estimateMin} onChange={(n) => patch(l.uid, { estimateMin: Math.max(0, n ?? 0) })} aria-label={`Time for one of ${label}`} />
                          </Field>
                          {(['copy', 'reviewer'] as const).map((role) =>
                            roles.has(role) ? (
                              <Field key={role} label={`${ROLE_WORDS[role]} · ${roles.get(role)!.join(', ')}`}>
                                <AssigneePicker value={role === 'copy' ? l.copyId : l.reviewerId} onChange={(id) => patch(l.uid, role === 'copy' ? { copyId: id } : { reviewerId: id })} boardId={l.boardId} clientId={client.id} clearable placeholder={role === 'copy' ? 'The owner' : 'Unassigned'} />
                              </Field>
                            ) : null,
                          )}
                          <Field label="Goes out on" className="col-span-2">
                            <Combobox multiple value={l.platforms} onChange={(x) => patch(l.uid, { platforms: x })} options={[...new Set([...PLATFORMS, ...l.platforms])].map((p) => ({ value: p, label: p }))} placeholder="No platform" />
                          </Field>
                          <Field label="Description" className="col-span-2">
                            <Input value={l.description} onChange={(e) => patch(l.uid, { description: e.target.value })} placeholder="Optional. Copied into each task." />
                          </Field>
                        </div>
                        {roles.has('contact') ? (
                          <p className="mt-2 text-xs text-ink3">
                            The client stage ({roles.get('contact')!.join(', ')}) goes to {v.person(client.accountManagerId)?.name ?? 'the account manager, once there is one'}.
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        <div>
          <Button variant="outline" size="sm" icon={Plus} onClick={add} className="border-dashed">
            Add deliverable
          </Button>
        </div>

        {tried && problems.length ? (
          <Banner tone="bad" title="The plan cannot be saved yet">
            {problems.join(' ')}
          </Banner>
        ) : null}

        <div className="flex items-end gap-3 border-t border-line pt-4">
          <Field label="Note for the history (optional)" className="min-w-0 flex-1">
            <Input
              value={note}
              onChange={(e) => {
                touch();
                setNote(e.target.value);
              }}
              placeholder="Why the plan changed"
              maxLength={160}
            />
          </Field>
          {dirty ? (
            <Button variant="ghost" onClick={discard}>
              Discard changes
            </Button>
          ) : null}
          <Button variant="primary" onClick={save} loading={run.pending} disabled={!dirty}>
            Save plan
          </Button>
        </div>
      </Card>

      <aside className="grid grid-cols-3 items-start gap-4 rounded-card bg-focus p-5 text-on-focus min-[1560px]:flex min-[1560px]:flex-col min-[1560px]:items-stretch" aria-label="What saving does">
        <div>
          <div className="text-xs font-semibold tracking-[0.08em] uppercase opacity-80">{full}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="num text-[44px] leading-none font-semibold tracking-[-0.03em]" data-testid="plan-total">
              {count}
            </span>
            <span className="text-md opacity-90">{count === 1 ? 'deliverable' : 'deliverables'}</span>
          </div>
          <div className="mt-1 text-sm opacity-80">{count === 0 ? 'Nothing is owed.' : single === 0 ? 'Every month, until the plan changes.' : single === count ? `One time: ${name} only.` : `${count - single} every month · ${single} one time, ${name} only.`}</div>
          <ul className="mt-3.5 flex flex-col gap-2">
            {byBoard.map(({ board, units }) => (
              <li key={board?.id ?? 'none'} className="flex items-center gap-2.5 text-base">
                <span aria-hidden="true" className="size-[9px] flex-none rounded-[3px] shadow-[0_0_0_2px_rgba(255,255,255,.25)]" style={{ background: board?.color ?? '#9C9299' }} />
                <span className="w-[96px] flex-none truncate">{board?.name ?? 'No board'}</span>
                <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
                  <span className="block h-full rounded-full bg-white" style={{ width: `${byBoard[0].units > 0 ? (units / byBoard[0].units) * 100 : 0}%` }} />
                </span>
                <b className="num w-6 flex-none text-right font-semibold">{units}</b>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-[14px] bg-white p-3.5 text-ink" aria-label={`What saving does in ${full}`}>
          <div className="text-base font-semibold">{onBoards ? `In ${full}, saving would` : `Until ${name} begins`}</div>
          {!proposal ? (
            <p className="mt-1 text-sm text-ink2">
              Create nothing: no retainer covers {full}, so the month owes no work.{' '}
              <Link to={`/clients/${client.id}?tab=retainer`} className={linkClass({})}>
                Open the retainer
              </Link>
            </p>
          ) : !onBoards ? (
            <p className="mt-1 text-sm text-ink2" data-testid="plan-later">
              Saving changes nothing on the boards yet. {proposal.tasks.length ? `${plural(proposal.tasks.length, 'task')} ${proposal.tasks.length === 1 ? 'is' : 'are'} created on ${fmtDate(monthStart(month))}: ${creates.map((c) => `${c.tasks.length} ${c.line.name.trim() || 'new line'}`).join(', ')}.` : `${full} owes no tasks by this plan.`}
              {proposal.tasks.length && month <= addMonths(v.month, 2) ? ' Once saved, you can create them sooner.' : ''}
            </p>
          ) : (
            <div className="mt-1 flex flex-col gap-2 text-sm text-ink2">
              <div>
                <b className="font-semibold text-ink" data-testid="plan-creates">
                  Create {plural(proposal.tasks.length, 'task')}
                </b>
                {creates.length ? <span>: {creates.map((c) => `${c.tasks.length} ${c.line.name.trim() || 'new line'}`).join(', ')}.</span> : <span>. The boards already hold everything this plan asks for.</span>}
              </div>
              <div>
                <b className="font-semibold text-ink" data-testid="plan-surplus">
                  Leave {plural(surplus.length, 'task')} over
                </b>
                {surplus.length ? <span>: {surplusByLine.map((s) => `${s.units} ${s.name}`).join(', ')}. Nobody has started them; you can drop them once the plan is saved.</span> : <span>. Nothing already on the boards goes beyond it.</span>}
              </div>
              {proposal.coverage.fraction < 1 ? (
                <div>
                  The retainer covers {proposal.coverage.days.length} of {proposal.coverage.total} working days this month{v.tenant.settings.prorateMonth ? ', so each monthly line owes its share.' : '; the plan is owed in full.'}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="rounded-[14px] bg-white p-3.5 pb-2 text-ink" aria-label={`Hours in ${name}`}>
          <div className="text-base font-semibold">Hours in {name}</div>
          <div className="mb-1 text-xs text-ink3">Against each person’s working hours and the other plans you can see</div>
          {people.length === 0 && !unassigned ? <p className="py-2 text-sm text-ink3">Nothing yet.</p> : null}
          <ul>
            {people.map(([who, minutes]) => {
              const p = v.person(who);
              const cap = capacity.get(who) ?? 0;
              const other = others.get(who) ?? 0;
              const fit = FIT[fitOf(other, minutes, cap)];
              return (
                <li key={who} className="flex min-h-[44px] items-center gap-2.5 py-1">
                  <Avatar name={p?.name ?? null} tone={p?.tone} size={26} title="" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-medium">{p ? firstName(p.name) : 'Someone'}</span>
                    <span className="num block truncate text-xs text-ink3">
                      {fmtDuration(other)} elsewhere · {fmtDuration(cap)} available
                    </span>
                  </span>
                  <b className="num text-base font-semibold">+{fmtDuration(minutes)}</b>
                  <span className="flex w-[52px] justify-end">
                    <Pill tone={fit.tone}>{fit.label}</Pill>
                  </span>
                </li>
              );
            })}
            {unassigned ? (
              <li className="flex min-h-[44px] items-center gap-2.5 py-1">
                <Avatar name={null} size={26} title="" />
                <span className="min-w-0 flex-1 truncate text-base font-medium">Nobody yet</span>
                <b className="num text-base font-semibold">+{fmtDuration(unassigned)}</b>
                <span className="flex w-[52px] justify-end">
                  <Pill tone="warn">Open</Pill>
                </span>
              </li>
            ) : null}
          </ul>
          {sold != null ? (
            <p className={cn('mt-1 mb-1.5 rounded-[10px] px-2.5 py-2 text-xs leading-[1.45]', planMinutes > sold * 60 ? 'bg-here text-on-here' : 'bg-bg text-ink2')}>
              The retainer sells {sold}h a month. This plan takes {fmtDuration(planMinutes)}
              {planMinutes > sold * 60 ? `, ${fmtDuration(planMinutes - sold * 60)} more than was sold.` : '.'}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- history

/** What changed between one version and the one before it, in words. */
function changes(now: PlanVersion, before: PlanVersion | undefined): string[] {
  if (!before) return [];
  const out: string[] = [];
  for (const l of now.lines) {
    const old = before.lines.find((x) => x.key === l.key);
    if (!old) out.push(`${l.name} added (${l.count}${l.once ? ', one time' : ''})`);
    else if (old.count !== l.count) out.push(`${l.name} ${old.count} → ${l.count}`);
  }
  // A one-time line ends with its month: the next version leaving it out removed nothing.
  for (const old of before.lines) if (!old.once && !now.lines.some((l) => l.key === old.key)) out.push(`${old.name} removed`);
  return out;
}

function PlanHistory({ versions }: { versions: PlanVersion[] }) {
  const v = useView();
  const [open, setOpen] = useState<string | null>(null);
  if (versions.length === 0) return null;
  const inForce = planFor(versions, v.month);
  return (
    <Card pad={false} aria-label="Plan history">
      <CardHeader className="px-[18px] pt-[18px]" title="Version history" sub="Each version applies from its month until the next one starts. A month that has passed keeps the version it ran under." />
      <ol>
        {versions.map((p, i) => {
          const before = versions[i + 1];
          const next = versions[i - 1];
          const diff = changes(p, before);
          const isOpen = open === p.id;
          const until = !p.repeats ? p.effectiveMonth : next ? addMonths(next.effectiveMonth, -1) : null;
          return (
            <li key={p.id} className="border-t border-line2">
              <button type="button" onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen} className="ui-press flex w-full items-center gap-3 px-[18px] py-3 text-left hover:bg-bg">
                <Icon icon={isOpen ? ChevronDown : ChevronRight} size={14} className="flex-none text-ink3" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <b className="text-base font-semibold">From {fmtMonth(p.effectiveMonth)}</b>
                    {inForce?.id === p.id ? <Pill tone="ok">In force now</Pill> : p.effectiveMonth > v.month ? <Pill tone="info">Starts {fmtMonth(p.effectiveMonth)}</Pill> : <Pill tone="neutral">{until && until >= p.effectiveMonth ? (until === p.effectiveMonth ? `Ran ${fmtMonth(until)} only` : `Ran until ${fmtMonth(until)}`) : 'Replaced'}</Pill>}
                    {!p.repeats ? <Pill tone="neutral">One batch</Pill> : null}
                  </span>
                  <span className="block truncate text-xs text-ink3">
                    {countWords(p.lines, p.repeats)} across {plural(p.lines.length, 'line')} · saved {fmtStamp(p.createdAt, v.tz)} by {v.person(p.createdBy)?.name ?? 'the system'}
                    {diff.length ? ` · ${diff.join(', ')}` : ''}
                  </span>
                  {p.note ? <span className="block truncate text-xs text-ink2">“{p.note}”</span> : null}
                </span>
              </button>
              {isOpen ? (
                <ul className="flex flex-col gap-1 px-[46px] pb-3.5 text-sm" aria-label={`Lines from ${fmtMonth(p.effectiveMonth)}`}>
                  {p.lines.map((l) => (
                    <li key={l.key} className="flex items-center gap-2">
                      <b className="num w-7 flex-none text-right font-semibold">{l.count}</b>
                      <span className="truncate">
                        {l.name} · {v.board(l.boardId)?.name ?? 'Board'} · {l.once || !p.repeats ? `one time, ${monthName(p.effectiveMonth)} only` : 'every month'} · {rhythmLabel({ ...l, once: l.once || !p.repeats })} · {v.person(l.ownerId)?.name ?? 'no owner'}
                      </span>
                    </li>
                  ))}
                  {p.lines.length === 0 ? <li className="text-ink3">No lines: nothing owed.</li> : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
