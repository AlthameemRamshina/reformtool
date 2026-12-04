/**
 * A client's deliverable plan: the lines, who does each stage, and from which month it
 * applies. Beside the editor sits what saving would do — the tasks it would create this
 * month, the ones it would leave over, and the hours it puts on each person.
 *
 * A plan is versioned by month. Saving never rewrites a month that has passed.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Minus, Package as PackageIcon, Plus, Trash2 } from 'lucide-react';
import { useAct, useView } from '@/data';
import { cancelTasks, savePlan } from '@/data/actions';
import { capacityFor, clientMonth, previewMonth } from '@/data/select';
import { canEditPlan } from '@/domain/access';
import { fitOf } from '@/domain/capacity';
import { planFor, planLoad, rhythmLabel, workStages } from '@/domain/plans';
import type { Client, ID, MonthKey, PlanLine, PlanVersion, Rhythm, StepRole } from '@/domain/types';
import { addMonths, eachDay, fmtDate, fmtDuration, fmtMonth, monthEnd, monthName, monthStart, plural } from '@/lib/dates';
import { firstName, sortBy, sumBy } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useOpenTask } from '@/shell/drawers';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { Avatar, Banner, BoardChip, Button, Card, CardHeader, Combobox, confirm, DurationInput, EmptyState, Field, Icon, IconButton, Input, LinkButton, Menu, MonthPicker, NumberInput, Pill, Select, Switch, Table, TBody, Td, Th, THead, Who, type PillTone } from '@/ui';
import { previewSurplus } from './month';
import { lineIcon } from './parts';

interface DraftLine extends PlanLine {
  /** Steady for the life of the row on screen. A line not saved yet has an empty `key`. */
  uid: string;
}

const RHYTHMS: Array<{ value: Rhythm['kind']; label: string }> = [
  { value: 'weekly', label: 'Spread through the month' },
  { value: 'anytime', label: 'Any time in the month' },
  { value: 'with_creative', label: 'With the creative it publishes' },
  { value: 'by_day', label: 'All by a day of the month' },
  { value: 'on_day', label: 'On a day of the month' },
];

const PLATFORMS = ['IG', 'FB', 'YT', 'LI', 'X', 'WA', 'Web'];

const ROLE_WORDS: Record<StepRole, string> = { owner: 'Owner', copy: 'Copy', reviewer: 'Reviewer', contact: 'Client contact' };

const FIT: Record<'fits' | 'tight' | 'over', { label: string; tone: PillTone }> = { fits: { label: 'Fits', tone: 'ok' }, tight: { label: 'Tight', tone: 'warn' }, over: { label: 'Over', tone: 'bad' } };

const total = (lines: ReadonlyArray<Pick<PlanLine, 'count'>>) => sumBy(lines, (l) => l.count);

// ---------------------------------------------------------------- the tab

export function PlanTab({ client }: { client: Client }) {
  const v = useView();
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
  const inForce = planFor(versions, v.month);
  const shown = inForce ?? versions.find((p) => p.effectiveMonth > v.month) ?? null;
  return (
    <>
      {mayEdit ? (
        <PlanEditor client={client} versions={versions} />
      ) : shown ? (
        <Card pad={false} aria-label="The plan">
          <CardHeader
            className="px-[18px] pt-[18px]"
            title={inForce ? `The plan for ${fmtMonth(v.month)}` : `The plan from ${fmtMonth(shown.effectiveMonth)}`}
            sub={`${plural(total(shown.lines), 'deliverable')}${shown.repeats ? ' a month' : ', once'} · you can read the plan but not change it`}
          />
          <Table aria-label="Plan lines">
            <THead>
              <tr>
                <Th>Deliverable</Th>
                <Th width="16%">Board</Th>
                <Th width={96} align="right">
                  Per month
                </Th>
                <Th width="18%">Rhythm</Th>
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
                return (
                  <tr key={l.key} className="border-b border-line2">
                    <Td>
                      <span className="flex items-center gap-2.5">
                        <span className="grid size-[30px] flex-none place-items-center rounded-[9px]" style={{ background: board?.tint ?? 'var(--color-line2)' }}>
                          <Icon icon={lineIcon(l.icon)} size={15} />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-base font-semibold">{l.name}</span>
                          <span className="block truncate text-xs text-ink3">{l.description || l.type}</span>
                        </span>
                      </span>
                    </Td>
                    <Td>{board ? <BoardChip color={board.color}>{board.name}</BoardChip> : null}</Td>
                    <Td num align="right">
                      <b className="font-semibold">{l.count}</b>
                    </Td>
                    <Td className="text-ink2">{rhythmLabel(l)}</Td>
                    <Td num align="right">
                      {fmtDuration(l.estimateMin)}
                    </Td>
                    <Td>{owner ? <Who name={owner.name} tone={owner.tone} size="sm" /> : <Pill tone="warn">No owner</Pill>}</Td>
                  </tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      ) : (
        <Card>
          <EmptyState compact title="No plan has been set for this client" body="The account manager sets what the client gets each month. Tasks are created from it." />
        </Card>
      )}
      <PlanHistory versions={versions} />
    </>
  );
}

// ---------------------------------------------------------------- the editor

interface Saved {
  month: MonthKey;
  created: number;
  surplus: ID[];
}

function PlanEditor({ client, versions }: { client: Client; versions: PlanVersion[] }) {
  const v = useView();
  const run = useAct();
  const openTask = useOpenTask();
  const seq = useRef(0);
  const toDraft = (lines: ReadonlyArray<PlanLine>): DraftLine[] => lines.map((l) => ({ ...l, platforms: [...l.platforms], uid: l.key || `new_${++seq.current}` }));

  // A client whose plan has not started yet is edited from the month it starts; everyone else from this month.
  const [eff, setEff] = useState<MonthKey>(() => (versions[0] && versions[0].effectiveMonth > v.month ? versions[0].effectiveMonth : v.month));
  const base = useMemo(() => planFor(versions, eff), [versions, eff]);
  const [lines, setLines] = useState<DraftLine[]>(() => toDraft(base?.lines ?? []));
  const [repeats, setRepeats] = useState(base?.repeats ?? true);
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);

  // Another month, untouched: show the plan in force for that month. Edits in hand are kept.
  useEffect(() => {
    if (dirty) return;
    setLines(toDraft(base?.lines ?? []));
    setRepeats(base?.repeats ?? true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eff, base?.id]);

  const touch = () => {
    setDirty(true);
    setSaved(null);
  };
  const patch = (uid: string, change: Partial<PlanLine>) => {
    touch();
    setLines((cur) => cur.map((l) => (l.uid === uid ? { ...l, ...change } : l)));
  };
  const remove = (uid: string) => {
    touch();
    setLines((cur) => cur.filter((l) => l.uid !== uid));
  };
  const add = () => {
    touch();
    setLines((cur) => [...cur, { uid: `new_${++seq.current}`, key: '', name: '', description: '', boardId: v.activeBoards[0]?.id ?? '', type: '', count: 4, rhythm: { kind: 'weekly' }, ownerId: null, reviewerId: null, copyId: null, estimateMin: 60, platforms: [], icon: 'file' }]);
  };
  const discard = () => {
    setLines(toDraft(base?.lines ?? []));
    setRepeats(base?.repeats ?? true);
    setNote('');
    setDirty(false);
    setTried(false);
  };

  const fromPackage = async (packageId: ID) => {
    const pkg = v.packages.find((p) => p.id === packageId);
    if (!pkg) return;
    if (lines.length && !(await confirm({ title: `Start again from ${pkg.name}?`, body: 'The lines on screen are replaced by the package’s. A line with the same name on the same board keeps its people and its tasks. Nothing is saved until you save the plan.', confirmLabel: 'Replace the lines' }))) return;
    touch();
    setLines((cur) =>
      pkg.lines.map((pl) => {
        const same = cur.find((l) => l.boardId === pl.boardId && l.name.trim().toLowerCase() === pl.name.trim().toLowerCase());
        return { ...pl, platforms: [...pl.platforms], key: same?.key ?? '', ownerId: same?.ownerId ?? null, reviewerId: same?.reviewerId ?? null, copyId: same?.copyId ?? null, uid: same?.uid ?? `new_${++seq.current}` };
      }),
    );
  };

  // The draft as plan lines. A new line borrows its row id as a key so the preview can tell lines apart; it is saved with none.
  const draft = useMemo<PlanLine[]>(() => lines.map(({ uid, ...l }) => ({ ...l, key: l.key || uid })), [lines]);
  const count = total(lines);
  const byBoard = useMemo(() => {
    const n = new Map<ID, number>();
    for (const l of lines) n.set(l.boardId, (n.get(l.boardId) ?? 0) + l.count);
    return [...n].map(([boardId, units]) => ({ board: v.board(boardId), units })).sort((a, b) => b.units - a.units);
  }, [lines, v]);

  const thisMonth = eff === v.month;
  const proposal = useMemo(() => (thisMonth ? previewMonth(v, client.id, v.month, draft) : null), [thisMonth, v, client.id, draft]);
  const surplus = useMemo(() => (proposal ? previewSurplus(v, client.id, proposal) : []), [proposal, v, client.id]);
  const creates = proposal?.lines.filter((l) => l.tasks.length > 0) ?? [];
  const surplusByLine = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of surplus) n.set(t.planLineKey ?? '', (n.get(t.planLineKey ?? '') ?? 0) + 1);
    return [...n].map(([key, units]) => ({ name: draft.find((l) => l.key === key)?.name ?? base?.lines.find((l) => l.key === key)?.name ?? 'A line no longer in the plan', units }));
  }, [surplus, draft, base]);

  // Hours: what this plan asks of each person in a month, beside what the other plans they are on already ask.
  const load = useMemo(() => planLoad(draft, v.stagesOf, client.accountManagerId), [draft, v, client.accountManagerId]);
  const others = useMemo(() => {
    const out = new Map<ID | 'unassigned', number>();
    for (const c of v.clients) {
      if (c.id === client.id || c.archivedAt) continue;
      const cm = clientMonth(v, c.id, eff);
      if (!cm?.retainer || !cm.version) continue;
      for (const [who, min] of planLoad(cm.version.lines, v.stagesOf, c.accountManagerId)) out.set(who, (out.get(who) ?? 0) + min);
    }
    return out;
  }, [v, client.id, eff]);
  const capacity = useMemo(() => {
    const days = eachDay(monthStart(eff), monthEnd(eff));
    const out = new Map<ID, number>();
    for (const who of load.keys()) {
      const member = who === 'unassigned' ? undefined : v.member(who);
      if (member) out.set(member.userId, sumBy(days, (d) => capacityFor(v, member, d).minutes));
    }
    return out;
  }, [load, v, eff]);
  const people = [...load].filter(([who]) => who !== 'unassigned').sort((a, b) => b[1] - a[1]);
  const unassigned = load.get('unassigned') ?? 0;
  const planMinutes = sumBy([...load.values()], (n) => n);
  const sold = clientMonth(v, client.id, eff)?.retainer?.hoursPerMonth ?? null;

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
      () => savePlan(client.id, { effectiveMonth: eff, lines: lines.map(({ uid: _uid, ...l }) => l), repeats, note }),
      () => `Plan saved from ${fmtMonth(eff)}`,
    );
    if (!res) return;
    // The saved lines carry the keys the new ones were given: edit those from here on, or a second save would add them again.
    setLines(toDraft(res.version.lines));
    setRepeats(res.version.repeats);
    setNote('');
    setDirty(false);
    setTried(false);
    setSaved({ month: eff, created: res.created, surplus: res.surplus });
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

  const packages = v.packages.filter((p) => !p.archivedAt && p.lines.length > 0);
  const lastMonth = fmtMonth(addMonths(v.month, -1));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_330px] items-start gap-4">
      <Card className="flex flex-col gap-4" aria-label="Plan editor">
        <CardHeader title="Deliverable plan" sub={`${client.name} · set it once, and each month’s tasks are created from it`} className="mb-0" />

        {saved ? (
          <Banner tone="ok" title={`Saved: this is the plan from ${fmtMonth(saved.month)}`}>
            <span data-testid="plan-result">
              {saved.month === v.month ? (saved.created ? `${plural(saved.created, 'task')} created for ${fmtMonth(v.month)}.` : `No new tasks were needed for ${fmtMonth(v.month)}.`) : `It takes effect on ${fmtDate(monthStart(saved.month))}; nothing changed in ${fmtMonth(v.month)}.`}{' '}
              {saved.surplus.length ? `${plural(saved.surplus.length, 'task')} not yet started ${saved.surplus.length === 1 ? 'is' : 'are'} now more than the plan asks for. ` : ''}
              Past months are never rewritten: {lastMonth} and every month before it keep the plan they ran under.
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

        <div className="flex flex-wrap items-end gap-4">
          <Field label="Applies from" hint={thisMonth ? 'This month: the boards are brought in line when you save.' : `Nothing changes before ${fmtDate(monthStart(eff))}.`}>
            <MonthPicker
              value={eff}
              onChange={(m) => {
                setEff(m);
                setSaved(null);
              }}
              min={v.month}
              max={addMonths(v.month, 12)}
            />
          </Field>
          <div className="pb-6">
            <Switch
              checked={repeats}
              onChange={(x) => {
                touch();
                setRepeats(x);
              }}
              label="Repeat every month"
            />
          </div>
          <span className="flex-1" />
          {packages.length ? (
            <div className="pb-5">
              <Menu
                align="end"
                trigger={
                  <Button variant="outline" size="sm" icon={PackageIcon}>
                    Start from a package
                  </Button>
                }
                items={packages.map((p) => ({ label: p.name, hint: p.cycle === 'monthly' ? `${total(p.lines)} a month` : `${total(p.lines)}, once`, onSelect: () => void fromPackage(p.id) }))}
              />
            </div>
          ) : null}
        </div>

        {lines.length === 0 ? (
          <EmptyState compact title="No deliverables yet" body={base ? 'Every line has been taken out. Saving this leaves the client with nothing owed from this month.' : 'Add the first line, or start from a package.'} />
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Plan lines">
            {lines.map((l, i) => {
              const board = v.board(l.boardId);
              const roles = new Map<StepRole, string[]>();
              for (const s of workStages(v.stagesOf(l.boardId))) roles.set(s.role, [...(roles.get(s.role) ?? []), s.name]);
              const label = l.name.trim() || `Line ${i + 1}`;
              const boardOptions = [...v.activeBoards, ...(board && board.archivedAt ? [board] : [])].map((b) => ({ value: b.id, label: b.archivedAt ? `${b.name} (archived)` : b.name }));
              const setRole = (role: 'owner' | 'copy' | 'reviewer', id: ID | null) => patch(l.uid, role === 'owner' ? { ownerId: id } : role === 'copy' ? { copyId: id } : { reviewerId: id });
              const valueOf = (role: 'owner' | 'copy' | 'reviewer') => (role === 'owner' ? l.ownerId : role === 'copy' ? l.copyId : l.reviewerId);
              return (
                <li key={l.uid} className="rounded-[12px] border border-line p-3" aria-label={label}>
                  <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_132px_minmax(0,1.3fr)_32px] items-end gap-2.5">
                    <Field label="Deliverable">
                      <Input value={l.name} onChange={(e) => patch(l.uid, { name: e.target.value })} placeholder="Posters" invalid={tried && !l.name.trim()} left={<Icon icon={lineIcon(l.icon)} size={15} className="text-ink3" />} />
                    </Field>
                    <Field label="Board">
                      <Select value={board ? l.boardId : ''} onChange={(x) => patch(l.uid, { boardId: x })} options={boardOptions} placeholder="Choose" />
                    </Field>
                    <Field label="Per month">
                      <span className="flex items-center gap-1">
                        <IconButton icon={Minus} label={`One fewer ${label}`} size="xs" variant="soft" tooltip={false} disabled={l.count <= 0} onClick={() => patch(l.uid, { count: Math.max(0, l.count - 1) })} />
                        <NumberInput value={l.count} onChange={(n) => patch(l.uid, { count: Math.max(0, Math.min(300, Math.round(n ?? 0))) })} min={0} max={300} aria-label={`${label} per month`} className="num w-[52px] text-center" />
                        <IconButton icon={Plus} label={`One more ${label}`} size="xs" variant="soft" tooltip={false} disabled={l.count >= 300} onClick={() => patch(l.uid, { count: Math.min(300, l.count + 1) })} />
                      </span>
                    </Field>
                    <Field label="Rhythm" hint={rhythmLabel(l)}>
                      <span className="flex items-center gap-1.5">
                        <Select
                          value={l.rhythm.kind}
                          onChange={(kind) => patch(l.uid, { rhythm: kind === 'by_day' || kind === 'on_day' ? { kind, day: 'day' in l.rhythm ? l.rhythm.day : kind === 'by_day' ? 20 : 28 } : { kind } })}
                          options={RHYTHMS}
                          aria-label={`Rhythm of ${label}`}
                          className="min-w-0 flex-1"
                        />
                        {l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day' ? (
                          <NumberInput
                            value={l.rhythm.day}
                            onChange={(n) => patch(l.uid, { rhythm: { kind: l.rhythm.kind as 'by_day' | 'on_day', day: Math.round(n ?? 1) } })}
                            min={1}
                            max={31}
                            aria-label={`Day of the month for ${label}`}
                            className="num w-[52px] text-center"
                          />
                        ) : null}
                      </span>
                    </Field>
                    <div className="pb-[22px]">
                      <IconButton icon={Trash2} label={`Remove ${label}`} size="sm" variant="ghost" onClick={() => remove(l.uid)} />
                    </div>
                  </div>
                  <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_112px_repeat(3,minmax(0,1fr))] items-start gap-2.5">
                    <Field label="Called on a card" hint="One of them: “Poster”.">
                      <Input value={l.type} onChange={(e) => patch(l.uid, { type: e.target.value })} placeholder={l.name.trim() || 'Poster'} />
                    </Field>
                    <Field label="Time for one">
                      <DurationInput value={l.estimateMin} onChange={(n) => patch(l.uid, { estimateMin: Math.max(0, n ?? 0) })} aria-label={`Time for one of ${label}`} />
                    </Field>
                    {(['owner', 'copy', 'reviewer'] as const).map((role) =>
                      role === 'owner' || roles.has(role) ? (
                        <Field key={role} label={`${ROLE_WORDS[role]}${roles.get(role)?.length ? ` · ${roles.get(role)!.join(', ')}` : ''}`}>
                          <AssigneePicker value={valueOf(role)} onChange={(id) => setRole(role, id)} boardId={l.boardId} clientId={client.id} clearable placeholder={role === 'copy' ? 'The owner' : 'Unassigned'} />
                        </Field>
                      ) : (
                        <div key={role} className="pt-6 text-xs text-ink3">
                          {board ? `${board.name} has no ${role === 'copy' ? 'copy' : 'review'} stage.` : ''}
                        </div>
                      ),
                    )}
                  </div>
                  <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-2.5">
                    <Field label="Goes out on">
                      <Combobox multiple value={l.platforms} onChange={(x) => patch(l.uid, { platforms: x })} options={[...new Set([...PLATFORMS, ...l.platforms])].map((p) => ({ value: p, label: p }))} placeholder="No platform" />
                    </Field>
                    <Field label="What it is" hint={roles.has('contact') ? `The client stage (${roles.get('contact')!.join(', ')}) goes to ${v.person(client.accountManagerId)?.name ?? 'the account manager, once there is one'}.` : undefined}>
                      <Input value={l.description} onChange={(e) => patch(l.uid, { description: e.target.value })} placeholder="Festive and offer posters" />
                    </Field>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <div>
          <Button variant="outline" size="sm" icon={Plus} onClick={add} className="border-dashed">
            Add deliverable
          </Button>
        </div>

        <Field label="Note for the record" hint="Why the plan changed. Shown in the history below.">
          <Input
            value={note}
            onChange={(e) => {
              touch();
              setNote(e.target.value);
            }}
            placeholder="Client asked for four more posters from December"
            maxLength={160}
          />
        </Field>

        {tried && problems.length ? (
          <Banner tone="bad" title="The plan cannot be saved yet">
            {problems.join(' ')}
          </Banner>
        ) : null}

        <div className="flex items-center gap-3 border-t border-line pt-4">
          <span className="min-w-0 flex-1 text-xs text-ink3">
            Changing the plan never touches {lastMonth} or any month before it. Tasks already created stay as they are.
          </span>
          {dirty ? (
            <Button variant="ghost" onClick={discard}>
              Discard changes
            </Button>
          ) : null}
          <Button variant="primary" onClick={save} loading={run.pending} disabled={!dirty && base != null}>
            Save plan
          </Button>
        </div>
      </Card>

      <aside className="flex flex-col gap-4 rounded-card bg-focus p-5 text-on-focus" aria-label="What saving does">
        <div>
          <div className="text-xs font-semibold tracking-[0.08em] uppercase opacity-80">What this creates</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="num text-[44px] leading-none font-semibold tracking-[-0.03em]" data-testid="plan-total">
              {count}
            </span>
            <span className="text-md opacity-90">{repeats ? 'tasks every month' : 'tasks, once'}</span>
          </div>
          <div className="mt-1 text-sm opacity-80">{thisMonth ? `From ${fmtMonth(eff)}, starting now.` : `First batch on ${fmtDate(monthStart(eff))}.`}</div>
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

        <div className="rounded-[14px] bg-white p-3.5 text-ink" aria-label={`What saving does in ${fmtMonth(v.month)}`}>
          <div className="text-base font-semibold">In {fmtMonth(v.month)}, saving would</div>
          {!thisMonth ? (
            <p className="mt-1 text-sm text-ink2">Change nothing. The plan starts in {fmtMonth(eff)}, and its first tasks are created then.</p>
          ) : !proposal ? (
            <p className="mt-1 text-sm text-ink2">Create nothing: no retainer covers {fmtMonth(v.month)}, so the month owes no work.</p>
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
                  The retainer covers {proposal.coverage.days.length} of {proposal.coverage.total} working days this month{v.tenant.settings.prorateMonth ? ', so each line owes its share.' : '; the plan is owed in full.'}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="rounded-[14px] bg-white p-3.5 pb-2 text-ink" aria-label="Hours it adds each month">
          <div className="text-base font-semibold">Hours it adds each month</div>
          <div className="mb-1 text-xs text-ink3">Against each person’s working hours in {monthName(eff)} and the other plans you can see</div>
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
        </div>

        {sold != null ? (
          <div className={`rounded-[12px] p-3 text-sm leading-[1.45] ${planMinutes > sold * 60 ? 'bg-here text-on-here' : 'bg-white/10'}`}>
            The retainer sells {sold}h a month. This plan takes {fmtDuration(planMinutes)}
            {planMinutes > sold * 60 ? `, ${fmtDuration(planMinutes - sold * 60)} more than was sold.` : '.'}
          </div>
        ) : null}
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
    if (!old) out.push(`${l.name} added (${l.count})`);
    else if (old.count !== l.count) out.push(`${l.name} ${old.count} → ${l.count}`);
  }
  for (const old of before.lines) if (!now.lines.some((l) => l.key === old.key)) out.push(`${old.name} removed`);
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
                    {plural(total(p.lines), 'deliverable')}
                    {p.repeats ? ' a month' : ''} across {plural(p.lines.length, 'line')} · saved {fmtStamp(p.createdAt, v.tz)} by {v.person(p.createdBy)?.name ?? 'the system'}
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
                        {l.name} · {v.board(l.boardId)?.name ?? 'Board'} · {rhythmLabel(l)} · {v.person(l.ownerId)?.name ?? 'no owner'}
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
