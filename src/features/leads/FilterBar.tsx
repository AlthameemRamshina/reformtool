/** The filters the lead list and the pipeline share. Every one of them lives in the URL. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Kanban, List, X } from 'lucide-react';
import { useView } from '@/data';
import { cn } from '@/lib/util';
import { normalizeQuery, useQuery } from '@/shell/params';
import { Combobox, DateRangePicker, FilterChip, Icon, IconButton, LinkButton, SearchInput, Spacer, Toolbar, Tooltip, type ComboOption } from '@/ui';
import { readFilters } from './filter';
import { ownerOptions, SCORE_LABEL } from './parts';

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

export function LeadFilterBar({ children }: { children?: ReactNode }) {
  const v = useView();
  const q = useQuery();
  const f = readFilters(q.params, v.today);
  // Someone who sees only their own leads has two owners to choose between: themselves and nobody.
  const owners: ComboOption[] =
    v.scope('leads.view') === 'all'
      ? ownerOptions(v, { me: true, none: true })
      : [
          { value: 'me', label: 'Me' },
          { value: 'none', label: 'Unassigned' },
        ];
  const sources = v.leadSources
    .filter((s) => !s.archivedAt || f.source.includes(s.id))
    .sort(byPosition)
    .map((s) => ({ value: s.id, label: s.name }));
  const services = v.services
    .filter((s) => !s.archivedAt || f.service.includes(s.id))
    .sort(byPosition)
    .map((s) => ({ value: s.id, label: s.name }));
  const filtersOn = q.activeCount(['sort', 'stage']) > 0;

  return (
    <Toolbar>
      <SearchInput value={q.get('q')} onChange={(x) => q.set({ q: x })} placeholder="Search name or phone" aria-label="Search leads" />
      <Combobox variant="chip" multiple label="Source" value={f.source} onChange={(x) => q.set({ source: x })} options={sources} clearable />
      <Combobox variant="chip" multiple label="Service" value={f.service} onChange={(x) => q.set({ service: x })} options={services} clearable />
      <Combobox variant="chip" multiple label="Owner" value={f.owner} onChange={(x) => q.set({ owner: x })} options={owners} clearable />
      <Combobox variant="chip" multiple label="Score" value={f.score} onChange={(x) => q.set({ score: x })} options={(['hot', 'warm', 'cold'] as const).map((s) => ({ value: s, label: SCORE_LABEL[s] }))} clearable />
      {f.created ? (
        <span className="flex flex-none items-center gap-1">
          <DateRangePicker
            label="Created"
            value={f.created}
            presets={['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_30', 'this_year']}
            max={v.today}
            onChange={(r) => q.set(r.preset ? { preset: r.preset, from: null, to: null } : { preset: null, from: r.from, to: r.to })}
          />
          <IconButton icon={X} label="Created at any time" variant="ghost" size="sm" onClick={() => q.set({ preset: null, from: null, to: null })} />
        </span>
      ) : (
        <FilterChip label="Created" dashed onClick={() => q.set({ preset: 'this_month' })} />
      )}
      <Combobox
        variant="chip"
        label="Follow-up"
        value={f.follow || null}
        onChange={(x) => q.set({ follow: x })}
        options={[
          { value: 'none', label: 'Not set' },
          { value: 'overdue', label: 'Overdue' },
          { value: 'today', label: 'Due today' },
        ]}
        clearable
      />
      <FilterChip label="Waiting for an answer" active={f.waiting} onClick={() => q.set({ waiting: f.waiting ? null : '1' })} />
      {filtersOn ? (
        <LinkButton tone="muted" onClick={() => q.clear(['sort', 'stage'])}>
          Clear filters
        </LinkButton>
      ) : null}
      <Spacer />
      {children}
    </Toolbar>
  );
}

/** List or board: the same leads, the same filters. */
export function ViewSwitch({ current }: { current: 'list' | 'pipeline' }) {
  const q = useQuery();
  // The stage tab and the sort order belong to the list; everything else carries across.
  const search = normalizeQuery(q.params, ['task', 'lead', 'stage', 'sort']);
  const item = (key: 'list' | 'pipeline', to: string, label: string, icon: typeof List) => (
    <Tooltip label={label}>
      <Link
        to={{ pathname: to, search: search ? `?${search}` : '' }}
        aria-label={label}
        aria-current={current === key ? 'page' : undefined}
        className={cn('ui-press grid size-[30px] place-items-center rounded-[8px] transition-colors duration-150', current === key ? 'bg-ink text-white' : 'text-ink2 hover:bg-line2 hover:text-ink')}
      >
        <Icon icon={icon} size={15} />
      </Link>
    </Tooltip>
  );
  return (
    <div className="inline-flex flex-none gap-0.5 rounded-[11px] border border-line bg-white p-[3px]">
      {item('list', '/leads', 'List', List)}
      {item('pipeline', '/leads/pipeline', 'Pipeline', Kanban)}
    </div>
  );
}
