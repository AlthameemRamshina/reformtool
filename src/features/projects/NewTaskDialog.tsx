/**
 * Add a task by hand, or an extra a client asked for outside their plan.
 *
 * Who does each stage starts from the client's plan line for that board when there is one,
 * so a one-off poster goes to the person who makes that client's posters. Someone who may
 * not assign others can still put their own name on the stages.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { useAct, useView, type View } from '@/data';
import { createTask, type TaskInput } from '@/data/actions';
import { onOrAfter, planFor, workStages, type StepPeople } from '@/domain/plans';
import { ROLE_LABEL } from '@/domain/tasks';
import type { ID, ISODate, MonthKey, StepRole, Task } from '@/domain/types';
import { addDays, fmtMonth, monthKey, monthStart } from '@/lib/dates';
import { CURRENCIES, type Currency } from '@/lib/money';
import { sortBy, uniq } from '@/lib/util';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { Banner, Button, Checkbox, Combobox, DateInput, Dialog, DurationInput, Field, Input, MoneyInput, MonthPicker, SectionLabel, Segmented, Select } from '@/ui';
import { visibleBoards } from './filter';

export interface NewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the form starts with. Anything given can still be changed, except `lockClient`. */
  defaults?: { clientId?: ID | null; boardId?: ID; origin?: Task['origin']; workMonth?: MonthKey; title?: string };
  /** Opened from a client's page: the client cannot be changed. */
  lockClient?: boolean;
  /** Called with the new task once it is created. */
  onCreated?: (task: Task) => void;
}

interface Form {
  clientId: ID | null;
  boardId: ID | '';
  type: string;
  title: string;
  origin: 'manual' | 'extra';
  amount: number | null;
  /** Null follows the client's currency. */
  currency: Currency | null;
  dueOn: ISODate | '';
  /** Null follows the month the task is due in. */
  workMonth: MonthKey | null;
  estimateMin: number | null;
  priority: Task['priority'];
  /** Only the roles the person has chosen for; the rest follow the plan line. */
  people: Partial<Record<StepRole, ID | null>>;
}

function initial(v: View, defaults: NewTaskDialogProps['defaults']): Form {
  const boards = visibleBoards(v);
  const mine = boards.find((b) => v.session.member.boardIds.includes(b.id));
  const board = boards.find((b) => b.id === defaults?.boardId) ?? v.activeBoards.find((b) => b.id === defaults?.boardId) ?? mine ?? boards[0];
  const later = defaults?.workMonth && defaults.workMonth > v.month ? defaults.workMonth : null;
  return {
    clientId: defaults?.clientId ?? null,
    boardId: board?.id ?? '',
    type: '',
    title: defaults?.title ?? '',
    origin: defaults?.origin === 'extra' ? 'extra' : 'manual',
    amount: null,
    currency: null,
    dueOn: onOrAfter(later ? monthStart(later) : addDays(v.today, 1), v.cal),
    workMonth: defaults?.workMonth ?? null,
    estimateMin: 60,
    priority: 'normal',
    people: {},
  };
}

export default function NewTaskDialog({ open, onOpenChange, defaults, lockClient, onCreated }: NewTaskDialogProps) {
  const v = useView();
  const run = useAct();
  const typesId = useId();
  const [form, setForm] = useState<Form>(() => initial(v, defaults));
  const [tried, setTried] = useState(false);
  // A dialog opened again starts clean, with whatever it is opened with this time.
  useEffect(() => {
    if (open) {
      setForm(initial(v, defaults));
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const mayAssign = v.scope('tasks.assign') !== 'none';
  const seesMoney = v.can('clients.money');
  const client = v.client(form.clientId);
  const clientName = client?.name ?? v.clientLabel(form.clientId)?.name ?? null;
  const boards = useMemo(() => {
    const list = visibleBoards(v);
    const chosen = v.activeBoards.find((b) => b.id === form.boardId);
    return chosen && !list.includes(chosen) ? [...list, chosen] : list;
  }, [v, form.boardId]);
  const stages = useMemo(() => (form.boardId ? v.stagesOf(form.boardId) : []), [v, form.boardId]);
  const work = useMemo(() => workStages(stages), [stages]);
  const roles = useMemo(() => uniq(work.map((s) => s.role)), [work]);
  const workMonth = form.workMonth ?? (form.dueOn ? monthKey(form.dueOn) : v.month);
  const currency: Currency = form.currency ?? client?.currency ?? v.clients[0]?.currency ?? 'INR';

  const clients = useMemo(() => {
    const list = sortBy(
      v.clients.filter((c) => !c.archivedAt),
      (c) => c.name,
    ).map((c) => ({ value: c.id, label: c.name, sub: c.status === 'active' ? undefined : c.status }));
    return form.clientId && clientName && !list.some((c) => c.value === form.clientId) ? [...list, { value: form.clientId, label: clientName, sub: undefined }] : list;
  }, [v, form.clientId, clientName]);
  const types = useMemo(() => {
    const onBoard = v.tasks.filter((t) => t.boardId === form.boardId).map((t) => t.type);
    const inPlans = v.planVersions.flatMap((p) => p.lines.filter((l) => l.boardId === form.boardId).map((l) => l.type));
    return sortBy(uniq([...onBoard, ...inPlans]), (x) => x.toLowerCase());
  }, [v, form.boardId]);

  // Who usually does this for the client, from the plan in force for the month.
  const usual = useMemo<Partial<StepPeople>>(() => {
    if (!form.clientId || !form.boardId) return {};
    const plan = planFor(
      v.planVersions.filter((p) => p.clientId === form.clientId),
      workMonth,
    );
    const lines = (plan?.lines ?? []).filter((l) => l.boardId === form.boardId);
    const line = lines.find((l) => l.type.toLowerCase() === form.type.trim().toLowerCase()) ?? lines[0];
    if (!line) return {};
    const here = (id: ID | null) => (id && v.member(id)?.status === 'active' ? id : null);
    return { owner: here(line.ownerId), reviewer: here(line.reviewerId), copy: here(line.copyId) };
  }, [v, form.clientId, form.boardId, form.type, workMonth]);

  const personFor = (role: StepRole): ID | null => {
    if (role in form.people) return form.people[role] ?? null;
    if (role === 'contact') return client?.accountManagerId ?? null;
    return mayAssign ? (usual[role] ?? null) : null;
  };
  const followsPlan = mayAssign && roles.some((r) => r !== 'contact' && !(r in form.people) && usual[r]);

  const errors = {
    title: form.title.trim() ? '' : 'Give the task a title.',
    board: form.boardId ? (stages.length ? '' : 'This board has no stages yet. Add them in Settings.') : 'Choose a board.',
    client: form.origin === 'extra' && !form.clientId ? 'An extra is for a client. Choose which one.' : '',
    dueOn: form.dueOn ? '' : 'Choose a due date.',
  };
  const invalid = Object.values(errors).some(Boolean);

  const submit = async () => {
    setTried(true);
    if (invalid || !form.boardId || !form.dueOn) return;
    const people: Partial<StepPeople> = {};
    for (const role of roles) {
      // The client's contact is left to the action unless it was chosen here: it defaults to the account manager.
      if (role === 'contact' && !('contact' in form.people)) continue;
      people[role] = personFor(role);
    }
    const input: TaskInput = {
      title: form.title,
      clientId: form.clientId,
      boardId: form.boardId,
      type: form.type,
      origin: form.origin,
      dueOn: form.dueOn,
      workMonth,
      estimateMin: form.estimateMin ?? 60,
      priority: form.priority,
      people,
      extra: form.origin === 'extra' ? { amount: seesMoney ? (form.amount ?? 0) : 0, currency } : null,
    };
    const task = await run(() => createTask(input), form.origin === 'extra' ? 'Extra added' : 'Task added');
    if (!task) return;
    onOpenChange(false);
    onCreated?.(task);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="New task"
      description="For work that is not in a client’s plan. Planned deliverables are created from the plan each month."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Add task
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Title" required error={tried ? errors.title || undefined : undefined}>
          <Input autoFocus value={form.title} onChange={(e) => set({ title: e.target.value })} maxLength={160} />
        </Field>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4">
          <Field label="Client" hint={lockClient ? undefined : 'Leave empty for the agency’s own work.'} error={tried ? errors.client || undefined : undefined}>
            <Combobox options={clients} value={form.clientId} onChange={(id) => set({ clientId: id, people: {} })} clearable={!lockClient} disabled={lockClient} searchable placeholder="No client" />
          </Field>
          <Field label="Board" required error={tried ? errors.board || undefined : undefined}>
            <Combobox options={boards.map((b) => ({ value: b.id, label: b.name, dot: b.color }))} value={form.boardId || null} onChange={(id) => set({ boardId: id ?? '', people: {} })} placeholder="Choose a board" />
          </Field>
          <Field label="Type" hint="What one of these is called on a card.">
            <Input value={form.type} onChange={(e) => set({ type: e.target.value })} list={typesId} maxLength={40} />
          </Field>
          <Field label="What it is">
            <Segmented<Form['origin']>
              value={form.origin}
              onChange={(origin) => set({ origin })}
              options={[
                { value: 'manual', label: 'A task' },
                { value: 'extra', label: 'An extra the client asked for' },
              ]}
            />
          </Field>
          {form.origin === 'extra' && seesMoney ? (
            <>
              <Field label="What the extra is worth" hint="Quoted for now. It is billed from the client’s page.">
                <MoneyInput value={form.amount} onChange={(amount) => set({ amount })} currency={currency} />
              </Field>
              <Field label="Currency">
                <Select value={currency} onChange={(c) => set({ currency: c })} options={(Object.keys(CURRENCIES) as Currency[]).map((c) => ({ value: c, label: `${c} · ${CURRENCIES[c].name}` }))} />
              </Field>
            </>
          ) : null}
          <Field label="Due date" required error={tried ? errors.dueOn || undefined : undefined}>
            <DateInput value={form.dueOn} onChange={(dueOn) => set({ dueOn })} min={v.today} />
          </Field>
          <Field label="Counts toward" hint={form.workMonth ? 'The month this work is counted in. It never changes afterwards.' : 'Follows the due date. It never changes afterwards.'}>
            <MonthPicker value={workMonth} onChange={(m) => set({ workMonth: m })} jump={false} />
          </Field>
          <Field label="Estimate" hint="How long the main stage takes.">
            <DurationInput value={form.estimateMin} onChange={(estimateMin) => set({ estimateMin })} />
          </Field>
          <Field label="Priority">
            <Segmented<Task['priority']>
              value={form.priority}
              onChange={(priority) => set({ priority })}
              options={[
                { value: 'low', label: 'Low' },
                { value: 'normal', label: 'Normal' },
                { value: 'high', label: 'High' },
              ]}
            />
          </Field>
        </div>
        <datalist id={typesId}>
          {types.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>

        {roles.length ? (
          <div className="flex flex-col gap-3">
            <SectionLabel>Who does each stage</SectionLabel>
            {followsPlan ? <p className="-mt-1 text-sm text-ink2">Filled in from {clientName ?? 'the client'}’s plan for {fmtMonth(workMonth)}. Change anyone.</p> : null}
            {mayAssign ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-4">
                {roles.map((role) => {
                  const mine = work.filter((s) => s.role === role);
                  const main = mine.find((s) => s.main);
                  return (
                    <Field key={role} label={mine.map((s) => s.name).join(', ')} hint={ROLE_LABEL[role]}>
                      <AssigneePicker value={personFor(role)} onChange={(userId) => set({ people: { ...form.people, [role]: userId } })} clearable date={form.dueOn || v.today} minutes={main ? (form.estimateMin ?? 60) : (mine[0]?.estimateMin ?? 0)} boardId={form.boardId || null} clientId={form.clientId} />
                    </Field>
                  );
                })}
              </div>
            ) : (
              <>
                <Banner tone="neutral">You can put your own name on a stage. Assigning other people needs a lead.</Banner>
                <div className="flex flex-col gap-2">
                  {roles
                    .filter((r) => r !== 'contact')
                    .map((role) => (
                      <Checkbox
                        key={role}
                        checked={personFor(role) === v.me}
                        onChange={(on) => set({ people: { ...form.people, [role]: on ? v.me : null } })}
                        label={`I will do ${work
                          .filter((s) => s.role === role)
                          .map((s) => s.name)
                          .join(', ')}`}
                      />
                    ))}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
