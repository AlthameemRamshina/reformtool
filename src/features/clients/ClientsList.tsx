/**
 * /clients — every client this person may see: where each stands this month, what is
 * carried over, what is waiting on them and when the retainer is up.
 */
import { useMemo, useState } from 'react';
import { Briefcase, Download, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useView } from '@/data';
import { fmtMonth, monthName, plural } from '@/lib/dates';
import { fmtCompact, fmtMoney } from '@/lib/money';
import { downloadCSV, toCSV } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, Card, Combobox, EmptyState, IconButton, PageHeader, Pagination, SearchInput, Segmented, Spacer, StatStrip, Table, TBody, Td, Th, THead, Toolbar, Tr, usePaged, Who, type ComboOption, type SortState } from '@/ui';
import { ClientDialog } from './ClientDialog';
import { applyClientFilters, clientRows, isClientSortKey, PACE_LABEL, renewalInWindow, sortClients, STATUS_LABEL, type ClientRow, type PaceBucket, type StatusFilter } from './filter';
import { BookBar, BookLegend, PacePill, renewalLine, RetainerPill, retainerWords, StatusPill } from './parts';

const STATUS_ORDER: StatusFilter[] = ['active', 'onboarding', 'paused', 'ended', 'archived'];

export function ClientsList() {
  const v = useView();
  const q = useQuery();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const money = v.can('clients.money');
  const month = monthName(v.month);
  const reminder = v.tenant.settings.renewalReminderDays;

  const all = useMemo(() => clientRows(v), [v]);
  const live = useMemo(() => all.filter((r) => !r.client.archivedAt), [all]);
  const filtered = useMemo(() => applyClientFilters(v, all, q.params), [v, all, q.params]);
  const sortParam = q.get('sort');
  const sort: SortState | null = isClientSortKey(sortParam) ? { key: sortParam, dir: q.get('dir') === 'desc' ? 'desc' : 'asc' } : null;
  const rows = useMemo(() => (sort && isClientSortKey(sort.key) ? sortClients(filtered, sort.key, sort.dir) : filtered), [filtered, sort?.key, sort?.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  const onSort = (key: string) => {
    if (!sort || sort.key !== key) q.set({ sort: key, dir: null });
    else if (sort.dir === 'asc') q.set({ dir: 'desc' });
    else q.set({ sort: null, dir: null });
  };
  const pg = usePaged(rows, 25);

  // The counts beside each status follow the other filters, so a tab never promises rows it will not show.
  const statusCounts = useMemo(() => {
    const base = applyClientFilters(v, all, q.params, { ignoreStatus: true });
    const n = new Map<StatusFilter, number>();
    for (const r of base) {
      const key: StatusFilter = r.client.archivedAt ? 'archived' : r.client.status;
      n.set(key, (n.get(key) ?? 0) + 1);
    }
    return { n, all: base.filter((r) => !r.client.archivedAt).length };
  }, [v, all, q.params]);

  const stats = useMemo(() => {
    const current = live.filter((r) => r.client.status !== 'ended');
    const active = live.filter((r) => r.client.status === 'active');
    const onboarding = live.filter((r) => r.client.status === 'onboarding').length;
    const paying = live.filter((r) => r.amountBase > 0);
    const planned = live.filter((r) => r.pace !== 'none');
    const count = (p: PaceBucket) => planned.filter((r) => r.pace === p).length;
    const waiting = live.reduce((n, r) => n + r.waiting, 0);
    const oldest = live.reduce((n, r) => Math.max(n, r.oldestWait), 0);
    const renewals = live.filter((r) => renewalInWindow(r.retainer)).sort((a, b) => (a.retainer?.daysLeft ?? 0) - (b.retainer?.daysLeft ?? 0));
    const lapsed = live.filter((r) => r.retainer?.state === 'lapsed');
    return { current, active, onboarding, paying, planned, count, waiting, oldest, renewals, lapsed };
  }, [live]);

  const managers = useMemo<ComboOption[]>(() => {
    const ids = new Set(live.map((r) => r.client.accountManagerId).filter((id): id is string => id != null));
    const people: ComboOption[] = [...ids].map((id) => ({ value: id, label: v.name(id), tone: v.user(id)?.tone, avatar: true })).sort((a, b) => a.label.localeCompare(b.label));
    return ids.has(v.me) ? [{ value: 'me', label: 'Me', sub: 'Clients I manage' }, ...people.filter((p) => p.value !== v.me)] : people;
  }, [live, v]);
  const industries = useMemo<ComboOption[]>(() => {
    const used = new Set(live.map((r) => r.client.industryId));
    return v.industries.filter((i) => used.has(i.id)).map((i) => ({ value: i.id, label: i.name }));
  }, [live, v]);

  const exportCsv = () => {
    const out = rows.map((r: ClientRow) => {
      const b = r.month.book;
      const ret = r.retainer;
      return {
        Client: r.client.name,
        Industry: r.industry,
        Status: r.client.archivedAt ? 'Archived' : STATUS_LABEL[r.client.status],
        'Account manager': r.manager?.name ?? '',
        Retainer: retainerWords(ret).label,
        'Renewal date': ret && ret.state !== 'ended' ? ret.retainer.endOn : '',
        'Days to renewal': ret?.daysLeft ?? '',
        [`${month} planned`]: b.planned,
        Delivered: b.delivered,
        'Extras done': r.month.extrasBook.delivered,
        'Extras asked for': r.month.extrasBook.planned - r.month.extrasBook.dropped,
        'In progress': b.inProgress,
        'Not started': b.notStarted,
        Dropped: b.dropped,
        Pace: r.month.pace.label,
        'Carried over, still open': r.carriedOpen,
        'Waiting on client': r.waiting,
        ...(money ? { 'Monthly amount': ret && ret.retainer.cycle === 'monthly' && ret.state !== 'ended' ? ret.retainer.amount : '', Currency: ret ? ret.retainer.currency : r.client.currency } : {}),
      };
    });
    downloadCSV(`clients-${v.today}`, toCSV(out));
  };

  const statusValue = q.get('status');
  const total = live.length;
  const filtersOn = q.activeCount(['sort', 'dir']) > 0;

  return (
    <>
      <PageHeader
        title="Clients"
        sub={`${plural(stats.current.length, 'client')} · ${stats.active.length} active${money && stats.paying.length ? ` · ${fmtCompact(stats.paying.reduce((n, r) => n + r.amountBase, 0), v.tenant.baseCurrency)} a month in retainers` : ''}`}
        actions={
          v.can('clients.create') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              New client
            </Button>
          ) : null
        }
      />

      {total > 0 ? (
        <StatStrip
          items={[
            { label: 'Active clients', value: stats.active.length, sub: stats.onboarding ? `${stats.onboarding} onboarding` : `of ${plural(total, 'client')}` },
            ...(money
              ? [
                  {
                    label: 'Monthly retainers',
                    value: fmtCompact(stats.paying.reduce((n, r) => n + r.amountBase, 0), v.tenant.baseCurrency),
                    sub: `across ${plural(stats.paying.length, 'client')}`,
                  },
                ]
              : []),
            {
              label: `On pace in ${month}`,
              value: (
                <>
                  {stats.count('on_track') + stats.count('ahead')} <span className="text-base font-medium text-ink3">of {stats.planned.length}</span>
                </>
              ),
              sub: `${stats.count('behind')} behind · ${stats.count('ahead')} ahead`,
              tone: stats.count('behind') ? ('bad' as const) : undefined,
            },
            { label: 'Waiting on clients', value: stats.waiting, sub: stats.waiting ? `oldest ${plural(stats.oldest, 'day')}` : 'nothing is with a client' },
            {
              label: `Renewals in ${reminder} days`,
              value: stats.renewals.length,
              sub: stats.lapsed.length ? `${stats.lapsed.length} already lapsed` : stats.renewals[0] ? `${stats.renewals[0].client.name} is first` : 'none coming up',
              tone: stats.lapsed.length ? ('bad' as const) : stats.renewals.length ? ('warn' as const) : undefined,
            },
          ]}
        />
      ) : null}

      <Toolbar>
        <Segmented
          aria-label="Status"
          size="sm"
          value={statusValue}
          onChange={(s) => q.set({ status: s || null })}
          options={[{ value: '', label: 'All', count: statusCounts.all }, ...STATUS_ORDER.filter((s) => (statusCounts.n.get(s) ?? 0) > 0 || statusValue === s).map((s) => ({ value: s as string, label: STATUS_LABEL[s], count: statusCounts.n.get(s) ?? 0 }))]}
        />
        <SearchInput value={q.get('q')} onChange={(x) => q.set({ q: x })} placeholder="Search clients" aria-label="Search clients" />
        {managers.length > 1 ? <Combobox variant="chip" label="Account manager" value={q.get('manager') || null} onChange={(x) => q.set({ manager: x })} options={managers} clearable /> : null}
        <Combobox
          variant="chip"
          label="Pace"
          value={q.get('pace') || null}
          onChange={(x) => q.set({ pace: x })}
          options={(['behind', 'on_track', 'ahead', 'none'] as const).map((p) => ({ value: p, label: PACE_LABEL[p] }))}
          clearable
        />
        <Combobox
          variant="chip"
          label="Renewal"
          value={q.get('renewal') || null}
          onChange={(x) => q.set({ renewal: x })}
          options={[
            { value: '30', label: `Due within ${reminder} days` },
            { value: 'lapsed', label: 'Lapsed, not renewed' },
          ]}
          clearable
        />
        {industries.length > 1 ? <Combobox variant="chip" label="Industry" value={q.get('industry') || null} onChange={(x) => q.set({ industry: x })} options={industries} clearable /> : null}
        <Spacer />
        <SaveViewButton suggestedName={statusValue && statusValue in STATUS_LABEL ? `${STATUS_LABEL[statusValue as StatusFilter]} clients` : 'Clients'} />
        <IconButton icon={Download} label="Export these clients as CSV" size="sm" onClick={exportCsv} disabled={rows.length === 0} />
      </Toolbar>

      {total === 0 ? (
        <EmptyState
          icon={Briefcase}
          title="No clients yet"
          body={v.scope('clients.view') === 'all' ? 'A client is added here, or made from a lead that is won.' : 'You see the clients you manage or work for. None are yours yet.'}
          action={
            v.can('clients.create') ? (
              <Button variant="dark" icon={Plus} onClick={() => setCreating(true)}>
                New client
              </Button>
            ) : undefined
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No clients match these filters"
          body="Take a filter off to see more."
          action={
            filtersOn ? (
              <Button variant="outline" onClick={() => q.clear(['sort', 'dir'])}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card pad={false}>
          <Table aria-label="Clients">
            <THead>
              <tr>
                <Th sortKey="name" sort={sort} onSort={onSort}>
                  Client
                </Th>
                <Th sortKey="status" sort={sort} onSort={onSort} width={116}>
                  Status
                </Th>
                <Th sortKey="manager" sort={sort} onSort={onSort} width={142}>
                  Account manager
                </Th>
                <Th sortKey="renewal" sort={sort} onSort={onSort} width={148}>
                  Retainer
                </Th>
                <Th sortKey="delivered" sort={sort} onSort={onSort} width={172}>
                  {month} deliverables
                </Th>
                <Th width={84} align="right">
                  Extras done
                </Th>
                <Th sortKey="pace" sort={sort} onSort={onSort} width={92}>
                  Pace
                </Th>
                <Th sortKey="carried" sort={sort} onSort={onSort} width={92} align="right">
                  Carried over
                </Th>
                <Th sortKey="waiting" sort={sort} onSort={onSort} width={80} align="right">
                  Waiting
                </Th>
                {money ? (
                  <Th sortKey="amount" sort={sort} onSort={onSort} width={108} align="right">
                    Retainer / mo
                  </Th>
                ) : null}
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => {
                const c = r.client;
                const ret = r.retainer;
                const pace = r.month.pace;
                const book = r.month.book;
                const extras = r.month.extrasBook;
                return (
                  <Tr key={c.id} onClick={() => navigate(`/clients/${c.id}`)} aria-label={c.name}>
                    <Td>
                      <Who name={c.name} tone={c.tone} shape="square" sub={[r.industry, c.city].filter(Boolean).join(' · ')} />
                    </Td>
                    <Td>
                      <StatusPill client={c} />
                    </Td>
                    <Td>{r.manager ? <Who name={r.manager.name} tone={r.manager.tone} size="sm" /> : <span className="text-ink3">Nobody</span>}</Td>
                    <Td>
                      <div className="flex flex-col items-start gap-0.5">
                        <RetainerPill info={ret} />
                        {renewalLine(ret) ? <span className="num truncate text-xs text-ink3">{renewalLine(ret)}</span> : null}
                      </div>
                    </Td>
                    <Td>
                      {pace.planned > 0 ? (
                        <span className="flex items-center gap-2.5">
                          <BookBar book={book} label={`${c.name}, ${fmtMonth(v.month)}`} />
                          <span className="num w-[52px] flex-none text-right">
                            <b className="font-semibold">{pace.done}</b> <span className="text-ink3">/ {pace.planned}</span>
                          </span>
                        </span>
                      ) : (
                        <span className="text-ink3">{r.month.retainer ? 'No plan this month' : 'Nothing owed this month'}</span>
                      )}
                    </Td>
                    <Td num align="right">
                      {extras.planned - extras.dropped > 0 ? (
                        <span>
                          <b className="font-semibold">{extras.delivered}</b>
                          <span className="text-ink3"> / {extras.planned - extras.dropped}</span>
                        </span>
                      ) : (
                        <span className="text-ink3">None</span>
                      )}
                    </Td>
                    <Td>
                      <PacePill pace={pace} />
                    </Td>
                    <Td num align="right">
                      {r.carriedOpen ? <b className="font-semibold text-action-ink">{r.carriedOpen} open</b> : <span className="text-ink3">None</span>}
                    </Td>
                    <Td num align="right">
                      {r.waiting ? (
                        <span>
                          <b className="font-semibold">{r.waiting}</b>
                          <span className="text-ink3"> · {r.oldestWait}d</span>
                        </span>
                      ) : (
                        <span className="text-ink3">None</span>
                      )}
                    </Td>
                    {money ? (
                      <Td num align="right">
                        {ret && ret.state !== 'ended' && !(ret.retainer.amount > 0) ? (
                          <span className="text-ink3">Not set</span>
                        ) : ret && ret.state !== 'ended' ? (
                          <span>
                            <b className="font-semibold">{fmtMoney(ret.retainer.amount, ret.retainer.currency)}</b>
                            {ret.retainer.cycle === 'one_time' ? <span className="text-ink3"> once</span> : null}
                          </span>
                        ) : (
                          <span className="text-ink3">—</span>
                        )}
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="clients">
            <BookLegend />
          </Pagination>
        </Card>
      )}

      <ClientDialog open={creating} onOpenChange={setCreating} onSaved={(c) => navigate(`/clients/${c.id}?tab=plan`)} />
    </>
  );
}
