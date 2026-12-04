/**
 * The lead pipeline and the short lists the workspace picks from: where leads come from,
 * why they are lost, what industry a client is in, what an expense is for.
 */
import { useState } from 'react';
import { Archive, ArchiveRestore, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { archiveLeadStage, archiveOption, reorderLeadStages, reorderOptions, saveLeadStage, saveOption, type ListTable } from '@/data/actions';
import type { LeadStage, NamedOption } from '@/domain/types';
import { plural } from '@/lib/dates';
import { Banner, Button, Dialog, Field, Icon, IconButton, Input, linkClass, PageHeader, Pill, promptText, Segmented, Select } from '@/ui';
import { Explain, Section, SortableRows } from './common';

// ---------------------------------------------------------------- lead stages

const TYPE_LABEL: Record<LeadStage['type'], string> = { open: 'Open', won: 'Won', lost: 'Lost' };
const TYPE_MEANS: Record<LeadStage['type'], string> = {
  open: 'Still being worked. Leads here count as the open pipeline.',
  won: 'The lead became a client. Reaching it asks for the client’s details.',
  lost: 'The lead went nowhere. Reaching it asks for a reason.',
};
const TONES: Array<{ value: LeadStage['tone']; label: string }> = [
  { value: 'info', label: 'Blue' },
  { value: 'sky', label: 'Sky' },
  { value: 'pur', label: 'Purple' },
  { value: 'warn', label: 'Amber' },
  { value: 'ok', label: 'Green' },
  { value: 'neutral', label: 'Grey' },
];

const leadsIn = (v: View, stageId: string) => v.leads.filter((l) => l.stageId === stageId).length;

function LeadStageDialog({ stage, onClose }: { stage: LeadStage | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [name, setName] = useState(stage?.name ?? '');
  const [tone, setTone] = useState<LeadStage['tone']>(stage?.tone ?? 'info');
  const [tried, setTried] = useState(false);
  const type = stage?.type ?? 'open';
  const clean = name.trim();
  const taken = v.leadStages.some((s) => s.id !== stage?.id && !s.archivedAt && s.name.toLowerCase() === clean.toLowerCase());
  const nameError = !clean ? 'Name the stage.' : taken ? `A stage called ${clean} already exists.` : undefined;
  const lastOpen = v.leadStages.filter((s) => !s.archivedAt && s.type === 'open').at(-1);

  const save = async () => {
    setTried(true);
    if (nameError) return;
    const row = await run(() => saveLeadStage({ id: stage?.id, name: clean, type, tone }), stage ? `${clean} saved` : `Lead stage ${clean} added`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={stage ? `Edit ${stage.name}` : 'New lead stage'}
      description={stage ? undefined : lastOpen ? `It is added after ${lastOpen.name}, before Won and Lost. Move it to where it belongs afterwards.` : undefined}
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
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Such as Negotiation" />
        </Field>
        <div className="flex items-start gap-2 rounded-pop bg-bg px-3 py-2.5">
          <Icon icon={Lock} size={13} className="mt-[3px] flex-none text-ink3" />
          <div className="min-w-0 text-sm text-ink2">
            Type: <b className="font-semibold text-ink">{TYPE_LABEL[type]}</b>. {TYPE_MEANS[type]}{' '}
            {stage ? 'A stage keeps its type: the pipeline has exactly one Won and one Lost stage, and every other stage is open.' : 'The pipeline has exactly one Won and one Lost stage, so a new stage is always an open one.'}
          </div>
        </div>
        <Field label="Colour of its label" hint="Colour never stands alone: the stage’s name is always written on it.">
          <Segmented aria-label="Colour of its label" value={tone} onChange={setTone} size="sm" options={TONES.map((t) => ({ value: t.value, label: t.label }))} />
        </Field>
        <div className="flex items-center gap-2 text-sm text-ink2">
          Looks like <Pill tone={tone}>{clean || 'Stage name'}</Pill>
        </div>
      </div>
    </Dialog>
  );
}

function RemoveLeadStageDialog({ stage, onClose }: { stage: LeadStage; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const seesAll = v.scope('leads.view') === 'all';
  const here = leadsIn(v, stage.id);
  const targets = v.leadStages.filter((s) => !s.archivedAt && s.id !== stage.id && s.type === stage.type);
  const [to, setTo] = useState('');
  const [tried, setTried] = useState(false);

  const remove = async () => {
    setTried(true);
    if (here > 0 && !to) return;
    const row = await run(() => archiveLeadStage(stage.id, to || undefined), here && to ? `${stage.name} removed. ${plural(here, 'lead')} moved to ${v.leadStage(to)?.name ?? 'the other stage'}` : `${stage.name} removed`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Remove ${stage.name} from the pipeline?`}
      onSubmit={remove}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={run.pending}>
            Remove stage
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <p className="text-base text-ink2">The stage leaves the pipeline and the stage pickers. Each lead’s history keeps the time it spent there.</p>
        {here > 0 ? (
          <Field label={`Move its ${plural(here, 'lead')} to`} required error={tried && !to ? 'Choose where its leads go.' : undefined} hint={`${seesAll ? '' : 'Counting the leads you can see. '}Only other open stages are offered, so no lead is won or lost by a setting. Each lead’s history says it was moved.`}>
            <Select value={to} onChange={setTo} placeholder="Choose a stage" options={targets.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
        ) : seesAll ? (
          <Banner tone="ok">No lead is in this stage, so nothing needs moving.</Banner>
        ) : (
          <Field label="If leads are in it, move them to" hint="You cannot see every lead. If some you cannot see are in this stage, they need somewhere to go, or the removal is refused.">
            <Select value={to} onChange={setTo} options={[{ value: '', label: 'Nowhere' }, ...targets.map((s) => ({ value: s.id, label: s.name }))]} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function LeadStages({ adding, onAddDone }: { adding: boolean; onAddDone: () => void }) {
  const v = useView();
  const run = useAct();
  const [editing, setEditing] = useState<LeadStage | null>(null);
  const [removing, setRemoving] = useState<LeadStage | null>(null);
  const live = v.leadStages.filter((s) => !s.archivedAt);
  const open = live.filter((s) => s.type === 'open');
  const closed = live.filter((s) => s.type !== 'open');
  const removed = v.leadStages.filter((s) => s.archivedAt);
  const seesAll = v.scope('leads.view') === 'all';

  const removeBlock = (s: LeadStage): string | null => {
    if (s.type === 'won') return 'The pipeline has exactly one Won stage.';
    if (s.type === 'lost') return 'The pipeline has exactly one Lost stage.';
    if (open.length <= 1) return 'The pipeline needs at least one open stage.';
    return null;
  };

  return (
    <Section title="Lead stages" sub="The columns of the pipeline, left to right. Open stages can be moved; Won and Lost stay at the end" pad={false}>
      <SortableRows aria-label="Lead stages" items={open} fixed={closed} nameOf={(s) => s.name} onReorder={(ids) => void run(() => reorderLeadStages(ids), 'Pipeline order saved')} className="border-t border-line2">
        {(s) => {
          const n = leadsIn(v, s.id);
          const block = removeBlock(s);
          return (
            <>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <Pill tone={s.tone}>{s.name}</Pill>
                <span className="text-xs font-medium text-ink2">{TYPE_LABEL[s.type]}</span>
                {s.type !== 'open' ? (
                  <span className="flex items-center gap-1 text-xs text-ink3">
                    <Icon icon={Lock} size={11} />
                    One per pipeline. It keeps its place.
                  </span>
                ) : null}
              </div>
              <span className="num w-[150px] flex-none text-right text-sm text-ink2">
                {n === 0 ? 'No leads' : plural(n, 'lead')}
                {seesAll ? '' : ' you can see'}
              </span>
              <span className="flex flex-none items-center gap-1">
                <IconButton icon={Pencil} label={`Edit ${s.name}`} variant="ghost" size="sm" onClick={() => setEditing(s)} />
                <IconButton icon={Trash2} label={block ? `${s.name} cannot be removed: ${block}` : `Remove ${s.name}`} variant="ghost" size="sm" disabled={!!block} onClick={() => setRemoving(s)} />
              </span>
            </>
          );
        }}
      </SortableRows>
      <div className="flex flex-col gap-1 border-t border-line2 px-[18px] py-3">
        <Explain>
          Exactly one stage is Won and one is Lost; every other stage is open. A stage with leads in it is removed only by choosing which open stage takes them.
          {removed.length ? ` Removed earlier: ${removed.map((s) => s.name).join(', ')}.` : ''}
        </Explain>
        <Explain>
          A new lead nobody has answered within {plural(v.tenant.settings.newLeadSlaMin, 'minute')} is flagged as waiting.{' '}
          {v.can('settings.workspace') ? (
            <Link to="/settings/workspace" className={linkClass({ tone: 'muted' })}>
              Change it under Workspace, Automation
            </Link>
          ) : (
            'Whoever looks after workspace settings can change it.'
          )}
        </Explain>
      </div>
      {adding ? <LeadStageDialog stage={null} onClose={onAddDone} /> : null}
      {editing ? <LeadStageDialog stage={editing} onClose={() => setEditing(null)} /> : null}
      {removing ? <RemoveLeadStageDialog stage={removing} onClose={() => setRemoving(null)} /> : null}
    </Section>
  );
}

// ---------------------------------------------------------------- simple lists

interface ListDef {
  table: ListTable;
  title: string;
  sub: string;
  /** "lead source": used in labels and messages. */
  noun: string;
  placeholder: string;
  rows: (v: View) => NamedOption[];
  /** How many records use an entry, and what they are called. */
  usage: (v: View, id: string) => string;
}

const used = (parts: Array<[number, string, string?]>): string => {
  const on = parts.filter(([n]) => n > 0).map(([n, one, many]) => plural(n, one, many));
  return on.length ? `On ${on.join(' and ')}` : 'Not used yet';
};

const LISTS: ListDef[] = [
  {
    table: 'leadSources',
    title: 'Lead sources',
    sub: 'Where a lead came from. The sales dashboard counts leads and wins by source',
    noun: 'lead source',
    placeholder: 'Such as Trade fair',
    rows: (v) => v.leadSources,
    usage: (v, id) => used([[v.leads.filter((l) => l.sourceId === id).length, 'lead']]),
  },
  {
    table: 'lostReasons',
    title: 'Lost reasons',
    sub: 'Asked for when a lead is marked lost, so losses can be counted by cause',
    noun: 'lost reason',
    placeholder: 'Such as Chose an in-house team',
    rows: (v) => v.lostReasons,
    usage: (v, id) => used([[v.leads.filter((l) => l.lostReasonId === id).length, 'lead']]),
  },
  {
    table: 'industries',
    title: 'Industries',
    sub: 'What business a lead or a client is in',
    noun: 'industry',
    placeholder: 'Such as Hospitality',
    rows: (v) => v.industries,
    usage: (v, id) => used([[v.leads.filter((l) => l.industryId === id).length, 'lead'], [v.clients.filter((c) => c.industryId === id).length, 'client']]),
  },
  {
    table: 'expenseCategories',
    title: 'Expense categories',
    sub: 'What an expense claim was for',
    noun: 'expense category',
    placeholder: 'Such as Printing',
    rows: (v) => v.expenseCategories,
    usage: (v, id) => used([[v.expenses.filter((e) => e.categoryId === id).length, 'expense claim']]),
  },
];

function OptionList({ def }: { def: ListDef }) {
  const v = useView();
  const run = useAct();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const all = def.rows(v);
  const live = all.filter((r) => !r.archivedAt);
  const archived = all.filter((r) => r.archivedAt);
  const exists = (n: string, exceptId?: string) => live.some((r) => r.id !== exceptId && r.name.toLowerCase() === n.trim().toLowerCase());

  const add = async () => {
    const clean = name.trim();
    if (!clean) return setError('Enter a name.');
    if (exists(clean)) return setError(`${clean} is already on the list.`);
    const row = await run(() => saveOption(def.table, { name: clean }), `${clean} added`);
    if (row) setName('');
  };
  const rename = async (r: NamedOption) => {
    const next = await promptText({ title: `Rename ${r.name}`, label: 'Name', initial: r.name, required: true, body: 'Records that already use it show the new name.' });
    if (next == null || next === r.name) return;
    await run(() => saveOption(def.table, { id: r.id, name: next }), `Renamed to ${next}`);
  };

  return (
    <Section title={def.title} sub={def.sub} pad={false}>
      {live.length ? (
        <SortableRows aria-label={def.title} items={live} nameOf={(r) => r.name} onReorder={(ids) => void run(() => reorderOptions(def.table, [...ids, ...archived.map((r) => r.id)]), 'Order saved')} className="border-t border-line2">
          {(r) => (
            <>
              <div className="min-w-0 flex-1">
                <div className="truncate text-base font-medium">{r.name}</div>
                <Explain>{def.usage(v, r.id)}</Explain>
              </div>
              <span className="flex flex-none items-center gap-1">
                <IconButton icon={Pencil} label={`Rename ${r.name}`} variant="ghost" size="sm" onClick={() => void rename(r)} />
                <IconButton icon={Archive} label={`Archive ${r.name}`} variant="ghost" size="sm" onClick={() => void run(() => archiveOption(def.table, r.id, true), `${r.name} archived`)} />
              </span>
            </>
          )}
        </SortableRows>
      ) : (
        <div className="border-t border-line2 px-[18px] py-3">
          <Explain>Nothing on this list yet. Add the first below.</Explain>
        </div>
      )}
      {archived.length ? (
        <ul aria-label={`Archived ${def.title.toLowerCase()}`} className="flex flex-col border-t border-line bg-bg">
          {archived.map((r) => (
            <li key={r.id} className="flex items-center gap-3 border-b border-line2 px-[18px] py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <span className="text-base text-ink3">{r.name}</span> <Pill>Archived</Pill>
                <Explain>{def.usage(v, r.id)}</Explain>
              </div>
              <Button size="xs" icon={ArchiveRestore} onClick={() => void run(() => archiveOption(def.table, r.id, false), `${r.name} restored`)} aria-label={`Restore ${r.name}`}>
                Restore
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        noValidate
        className="flex items-start gap-2 border-t border-line px-[18px] py-3"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            aria-label={`New ${def.noun}`}
            value={name}
            invalid={!!error}
            placeholder={def.placeholder}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
          {error ? (
            <p role="alert" className="mt-1 text-xs font-medium text-action-ink">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" icon={Plus} loading={run.pending} aria-label={`Add ${def.noun}`}>
          Add
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- the page

export default function LeadLists() {
  const v = useView();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Lead pipeline and lists"
        sub={`${plural(v.leadStages.filter((s) => !s.archivedAt).length, 'stage')} in the pipeline`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
            New lead stage
          </Button>
        }
      />
      <LeadStages adding={adding} onAddDone={() => setAdding(false)} />
      <div className="grid grid-cols-2 items-start gap-4">
        {LISTS.map((def) => (
          <OptionList key={def.table} def={def} />
        ))}
      </div>
      <Explain>An archived entry stays on the records that already use it and leaves the pickers, so history never changes. Usage counts the records you can see.</Explain>
    </>
  );
}
