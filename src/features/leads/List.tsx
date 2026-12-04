/** All leads: stage tabs with live counts, filters that live in the URL, and rows that open the drawer. */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Download, Ellipsis, Plus, UserRound } from 'lucide-react';
import { useAct, useNow, useView } from '@/data';
import { archiveLead, setLeadOwner } from '@/data/actions';
import type { ID } from '@/domain/types';
import { dateOfTs, fmtDate, monthOfTs, plural } from '@/lib/dates';
import { countBy, downloadCSV, fmtPhone, toCSV } from '@/lib/util';
import { useOpenLead } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Banner, Button, Card, Checkbox, Combobox, confirm, EmptyState, IconButton, Menu, PageHeader, Pagination, Segmented, Select, Table, Tag, TBody, Td, Th, THead, Tr, usePaged, Who } from '@/ui';
import { NewLeadDialog } from './dialogs';
import { matchLeads, readFilters, SORT_LABEL, sortLeads, type LeadSort } from './filter';
import { LeadFilterBar, ViewSwitch } from './FilterBar';
import { followWhen, LeadValue, NextFollowUp, ownerOptions, SCORE_LABEL, StagePill, WaitingPill } from './parts';

export function LeadList() {
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const run = useAct();
  const openLead = useOpenLead();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<ID>>(new Set());

  const canValue = v.can('leads.value');
  const canAssign = v.can('leads.assign');
  const canArchive = v.can('leads.delete');
  const canBulk = canAssign || canArchive;

  const f = useMemo(() => readFilters(q.params, v.today), [q.params, v.today]);
  const matched = useMemo(() => matchLeads(v, f, now), [v, f, now]);
  const rows = useMemo(() => sortLeads(f.stage ? matched.filter((r) => r.lead.stageId === f.stage) : matched, f.sort), [matched, f.stage, f.sort]);
  const pg = usePaged(rows, 25);
  const perStage = useMemo(() => countBy(matched, (r) => r.lead.stageId), [matched]);
  const stages = v.leadStages.filter((s) => !s.archivedAt || perStage.has(s.id) || s.id === f.stage).sort((a, b) => a.position - b.position);

  const live = v.leads.filter((l) => !l.archivedAt);
  const newThisMonth = live.filter((l) => monthOfTs(l.createdAt, v.tz) === v.month).length;
  const chosen = rows.filter((r) => picked.has(r.lead.id));
  const pageIds = pg.rows.map((r) => r.lead.id);
  const pagePicked = pageIds.filter((id) => picked.has(id)).length;

  const toggle = (id: ID, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const togglePage = (on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      for (const id of pageIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const assign = async (ownerId: string | null) => {
    const ids = chosen.map((r) => r.lead.id);
    const n = await run(
      () => setLeadOwner(ids, ownerId),
      (changed) => (changed ? `${plural(changed, 'lead')} ${ownerId ? `given to ${v.name(ownerId)}` : 'left unassigned'}` : 'They already had that owner'),
    );
    if (n !== undefined) setPicked(new Set());
  };
  const archive = async (archived: boolean) => {
    const ids = chosen.map((r) => r.lead.id);
    if (archived && !(await confirm({ title: `Archive ${plural(ids.length, 'lead')}?`, body: 'They leave the lists and the pipeline. Nothing is deleted: an archived lead can be restored.', confirmLabel: 'Archive', danger: true }))) return;
    const done = await run(() => archiveLead(ids, archived).then(() => true), `${plural(ids.length, 'lead')} ${archived ? 'archived' : 'restored'}`);
    if (done) setPicked(new Set());
  };

  const exportCsv = () => {
    const csv = toCSV(
      rows.map(({ lead, stage, owner, next }) => ({
        Name: lead.name,
        Company: lead.company,
        Phone: fmtPhone(lead.phone),
        Email: lead.email,
        City: lead.city,
        Source: v.leadSources.find((s) => s.id === lead.sourceId)?.name ?? '',
        Stage: stage?.name ?? '',
        Owner: owner?.name ?? '',
        'Interested in': lead.serviceIds.map((id) => v.service(id)?.name ?? '').filter(Boolean).join('; '),
        Score: SCORE_LABEL[lead.score],
        'Next follow-up': next ? followWhen(next, v).text : '',
        Created: fmtDate(dateOfTs(lead.createdAt, v.tz)),
        ...(canValue ? { Value: lead.value, Currency: lead.currency, Billed: lead.billing === 'monthly' ? 'Monthly' : 'Once' } : {}),
      })),
    );
    downloadCSV(`leads-${v.today}.csv`, csv);
  };

  const sortOptions = (Object.keys(SORT_LABEL) as LeadSort[]).filter((s) => s !== 'value' || canValue).map((s) => ({ value: s, label: SORT_LABEL[s] }));

  return (
    <>
      <PageHeader
        title="All leads"
        sub={`${plural(live.length, 'lead')} · ${newThisMonth} new this month`}
        actions={
          v.can('leads.edit') ? (
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
              New lead
            </Button>
          ) : null
        }
      />

      <div className="flex flex-none items-center gap-3">
        <div className="min-w-0 flex-1 overflow-x-auto">
          <Segmented
            aria-label="Stage"
            value={f.stage}
            onChange={(stage) => q.set({ stage })}
            options={[{ value: '', label: 'All', count: matched.length }, ...stages.map((s) => ({ value: s.id, label: s.name, count: perStage.get(s.id) ?? 0 }))]}
          />
        </div>
        <ViewSwitch current="list" />
      </div>

      <LeadFilterBar>
        <SaveViewButton suggestedName={f.stage ? `${v.leadStage(f.stage)?.name ?? 'Leads'} leads` : 'Leads'} />
        <Select<LeadSort> size="sm" aria-label="Sort leads" value={f.sort} onChange={(sort) => q.set({ sort: sort === 'newest' ? null : sort })} options={sortOptions} className="w-[160px]" />
        {v.can('data.export') ? <IconButton icon={Download} label="Download these leads as a spreadsheet" size="sm" onClick={exportCsv} disabled={rows.length === 0} /> : null}
        <Menu
          trigger={<IconButton icon={Ellipsis} label="More" size="sm" />}
          items={[{ label: 'Show archived leads', checked: f.archived, onSelect: () => q.set({ archived: f.archived ? null : '1', stage: null }) }]}
        />
      </LeadFilterBar>

      {f.archived ? (
        <Banner
          tone="neutral"
          title="These are archived leads"
          action={
            <Button size="sm" onClick={() => q.set({ archived: null })}>
              Back to live leads
            </Button>
          }
        >
          They are kept but left out of the lists, the pipeline and every count.{canArchive ? ' Select some to restore them.' : ''}
        </Banner>
      ) : null}

      {chosen.length ? (
        <div role="region" aria-label="Selected leads" className="flex flex-none items-center gap-3 rounded-[12px] border border-soft-line bg-soft-wash px-3.5 py-2">
          <b className="text-base font-semibold">
            {plural(chosen.length, 'lead')} selected
          </b>
          {canAssign && !f.archived ? <Combobox value={null} onChange={(x) => x && assign(x === 'none' ? null : x)} options={[{ value: 'none', label: 'Nobody (unassigned)' }, ...ownerOptions(v)]} placeholder="Give to…" icon={UserRound} searchable className="w-[220px]" disabled={run.pending} /> : null}
          {canArchive ? (
            f.archived ? (
              <Button size="sm" icon={ArchiveRestore} onClick={() => archive(false)} loading={run.pending}>
                Restore
              </Button>
            ) : (
              <Button size="sm" icon={Archive} onClick={() => archive(true)} loading={run.pending}>
                Archive
              </Button>
            )
          ) : null}
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <Card>
          {v.leads.length === 0 ? (
            <EmptyState
              title="No leads yet"
              body={v.scope('leads.view') === 'own' ? 'Leads you add, leads given to you and leads nobody owns yet appear here.' : 'Every enquiry goes in one list, wherever it came from.'}
              action={
                v.can('leads.edit') ? (
                  <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
                    New lead
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState title={f.archived ? 'No archived leads match' : 'No leads match these filters'} body="Take a filter off, or look in another stage." action={<Button onClick={() => q.clear(['sort'])}>Clear filters</Button>} />
          )}
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label="Leads">
            <THead>
              <tr>
                {canBulk ? (
                  <Th width={44}>
                    <Checkbox aria-label="Select every lead on this page" checked={pagePicked > 0 && pagePicked === pageIds.length} indeterminate={pagePicked > 0 && pagePicked < pageIds.length} onChange={togglePage} />
                  </Th>
                ) : null}
                <Th>Lead</Th>
                <Th width={196}>Interested in</Th>
                <Th width={104}>Source</Th>
                <Th width={136}>Status</Th>
                <Th width={152}>Owner</Th>
                <Th width={158}>Next follow-up</Th>
                {canValue ? (
                  <Th width={128} align="right">
                    Value
                  </Th>
                ) : null}
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((info) => {
                const { lead, stage, owner } = info;
                const services = lead.serviceIds.map((id) => v.service(id)?.name).filter((x): x is string => !!x);
                return (
                  <Tr key={lead.id} onClick={() => openLead(lead.id)} selected={q.get('lead') === lead.id}>
                    {canBulk ? (
                      <Td data-row-stop>
                        <Checkbox aria-label={`Select ${lead.name}`} checked={picked.has(lead.id)} onChange={(on) => toggle(lead.id, on)} />
                      </Td>
                    ) : null}
                    <Td>
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">{lead.name}</div>
                          <div className="truncate text-sm text-ink3">{lead.company || fmtPhone(lead.phone)}</div>
                        </div>
                        <WaitingPill info={info} limitMin={v.tenant.settings.newLeadSlaMin} compact />
                      </div>
                    </Td>
                    <Td>
                      {/* One service in full and a count of the rest: two never fit, and a tag cut in half says nothing. */}
                      <span className="flex min-w-0 items-center gap-1.5" title={services.length > 1 ? services.join(', ') : undefined}>
                        {services[0] ? <Tag className="min-w-0 flex-initial"><span className="truncate">{services[0]}</span></Tag> : <span className="text-ink3">Not set</span>}
                        {services.length > 1 ? <span className="num flex-none text-xs text-ink3">+{services.length - 1}</span> : null}
                      </span>
                    </Td>
                    <Td>{v.leadSources.find((s) => s.id === lead.sourceId)?.name ?? <span className="text-ink3">Not known</span>}</Td>
                    <Td>
                      <StagePill stage={stage} />
                    </Td>
                    <Td>
                      <Who name={owner?.name} tone={owner?.tone} size="sm" />
                    </Td>
                    <Td>
                      <NextFollowUp info={info} v={v} />
                    </Td>
                    {canValue ? (
                      <Td align="right">
                        <LeadValue lead={lead} />
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="leads" />
        </Card>
      )}

      <NewLeadDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
