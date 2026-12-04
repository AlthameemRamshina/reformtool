/**
 * PR tracker → Features: one month's features by where they stand, what each client was
 * promised against what is published, and the coverage log.
 *
 * In the address: month, client (both the pipeline and the log); publication, from, to
 * (the log).
 */
import { useMemo, useState } from 'react';
import { Newspaper, Pencil } from 'lucide-react';
import { useView } from '@/data';
import { taskInfo } from '@/data/select';
import { canEditTask } from '@/domain/access';
import { fmtDate, fmtDayMonth, fmtMonth, isISODate, isMonthKey, plural } from '@/lib/dates';
import { sortBy, uniq } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import {
  Button,
  Card,
  CardHeader,
  Combobox,
  DateInput,
  DueChip,
  EmptyState,
  IconButton,
  KCard,
  KColumn,
  MonthPicker,
  Pagination,
  Pill,
  Progress,
  Spacer,
  StatStrip,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
  usePaged,
  type ComboOption,
} from '@/ui';
import { Ext, ExportButton } from './common';
import { CoverageDialog } from './PrDialogs';
import { clientFeatures, coverageCsv, coverageLog, featureFlags, isFeature, monthFeatures, PR_PHASE, PR_PHASES, type Feature, type FeatureRow, type PrPhase } from './prLib';

/** The filters the log has on top of the page's month and client. */
const LOG_KEYS = ['publication', 'from', 'to'] as const;

const ACTION: Record<PrPhase, string | null> = { to_pitch: 'Log the pitch', pitched: 'Log coverage', published: 'Edit coverage', dropped: null };

export function PrFeatures() {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const [editing, setEditing] = useState<string | null>(null);

  const month = isMonthKey(q.get('month')) ? q.get('month') : v.month;
  const client = q.get('client');
  const publication = q.get('publication');
  const from = isISODate(q.get('from')) ? q.get('from') : '';
  const to = isISODate(q.get('to')) ? q.get('to') : '';

  const rows = useMemo(() => monthFeatures(v, month, client), [v, month, client]);
  const perClient = useMemo(() => clientFeatures(v, month, client), [v, month, client]);
  const log = useMemo(() => coverageLog(v, { client, publication, from, to }), [v, client, publication, from, to]);
  const pg = usePaged(log, 15);

  const mayEdit = (t: Feature) => v.can('pr.edit') && !t.cancelledAt && canEditTask(v.access, t);
  const feature = editing ? (v.tasks.filter(isFeature).find((t) => t.id === editing) ?? null) : null;

  const clients = useMemo<ComboOption[]>(() => {
    const ids = uniq(v.tasks.filter(isFeature).map((t) => t.clientId).filter((id): id is string => !!id));
    return sortBy(ids.map((id) => ({ value: id, label: v.clientLabel(id)?.name ?? 'A client' })), (o) => o.label);
  }, [v]);
  const publications = useMemo<ComboOption[]>(() => {
    const names = new Map<string, string>();
    for (const t of v.tasks) if (t.pr?.publishedOn && !t.cancelledAt && t.pr.publication.trim()) names.set(t.pr.publication.trim().toLowerCase(), t.pr.publication.trim());
    return sortBy([...names.values()], (n) => n).map((n) => ({ value: n, label: n }));
  }, [v]);

  const total = perClient.reduce(
    (a, c) => ({ promised: a.promised + c.promised, published: a.published + c.published, pitched: a.pitched + c.pitched, toPitch: a.toPitch + c.toPitch, outside: a.outside + c.outside, outsidePublished: a.outsidePublished + c.outsidePublished }),
    { promised: 0, published: 0, pitched: 0, toPitch: 0, outside: 0, outsidePublished: 0 },
  );
  const carried = rows.filter((r) => r.carriedFrom);
  const carriedOpen = carried.filter((r) => r.phase === 'to_pitch' || r.phase === 'pitched').length;
  const clientName = client ? (v.clientLabel(client)?.name ?? 'this client') : '';

  return (
    <>
      <Toolbar>
        <MonthPicker value={month} onChange={(m) => q.set({ month: m === v.month ? null : m })} today={v.today} />
        <Combobox variant="chip" label="Client" value={client || null} onChange={(id) => q.set({ client: id })} options={clients} clearable searchable />
        <Spacer />
        <span className="text-sm text-ink3">Published means the card is done. The numbers match each client’s plan for {fmtMonth(month)}.</span>
        <SaveViewButton suggestedName={client ? `PR: ${clientName}` : 'PR features'} />
      </Toolbar>

      <StatStrip
        items={[
          { label: 'Promised by the plans', value: total.promised, sub: total.outside ? `+ ${plural(total.outside, 'feature')} outside a plan` : 'on the PR lines' },
          { label: 'Published', value: total.published, sub: total.outsidePublished ? `+ ${total.outsidePublished} outside a plan` : total.promised ? `of ${total.promised}` : undefined, tone: 'ok' },
          { label: 'Pitched and waiting', value: total.pitched },
          { label: 'To pitch', value: total.toPitch },
          { label: 'Carried in', value: carried.length, sub: carried.length ? `${carriedOpen} still open` : 'nothing from earlier months', tone: carriedOpen ? 'warn' : undefined },
        ]}
      />

      {perClient.length ? (
        <Card pad={false}>
          <CardHeader className="px-[18px] pt-[18px] pb-2" title="By client" sub={`Features promised for ${fmtMonth(month)}, and where they are`} />
          <Table aria-label="Features by client">
            <THead>
              <tr>
                <Th>Client</Th>
                <Th width={300}>Published of promised</Th>
                <Th width={130} align="right">
                  Pitched, waiting
                </Th>
                <Th width={96} align="right">
                  To pitch
                </Th>
                <Th width={96} align="right">
                  Dropped
                </Th>
                <Th width={190}>Also this month</Th>
              </tr>
            </THead>
            <TBody>
              {perClient.map((c) => (
                <Tr key={c.client.id} onClick={() => q.set({ client: client === c.client.id ? null : c.client.id })} selected={client === c.client.id}>
                  <Td className="font-semibold">{c.client.name}</Td>
                  <Td>
                    <div className="flex items-center gap-2.5">
                      <span className="num w-[58px] flex-none font-semibold">
                        {c.published} of {c.promised}
                      </span>
                      <Progress value={c.published} max={Math.max(1, c.promised)} tone="ok" label={`${c.client.name}: ${c.published} of ${c.promised} published`} thin />
                    </div>
                  </Td>
                  <Td num align="right" className={c.pitched ? '' : 'text-ink3'}>
                    {c.pitched}
                  </Td>
                  <Td num align="right" className={c.toPitch ? '' : 'text-ink3'}>
                    {c.toPitch}
                    {c.notCreated ? <span className="text-xs text-ink3"> ({c.notCreated} not created)</span> : null}
                  </Td>
                  <Td num align="right" className={c.dropped ? '' : 'text-ink3'}>
                    {c.dropped}
                  </Td>
                  <Td>
                    <span className="inline-flex items-center gap-1.5">
                      {c.carriedIn ? <Pill tone={c.carriedOpen ? 'warn' : 'neutral'}>{c.carriedIn} carried in</Pill> : null}
                      {c.outside ? <Pill tone="neutral">{c.outside} outside the plan</Pill> : null}
                      {!c.carriedIn && !c.outside ? <span className="text-ink3">Nothing else</span> : null}
                    </span>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      ) : null}

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={Newspaper}
            title={client ? `No features for ${clientName} in ${fmtMonth(month)}` : `No features in ${fmtMonth(month)}`}
            body="Features come from the PR lines of the clients’ plans, and from features added here. Try another month."
            action={client ? <Button onClick={() => q.set({ client: null })}>Show every client</Button> : null}
          />
        </Card>
      ) : (
        <div className="grid h-[440px] grid-cols-4 gap-3" aria-label={`Pipeline for ${fmtMonth(month)}`} role="group">
          {PR_PHASES.map((phase) => {
            const list = sortBy(
              rows.filter((r) => r.phase === phase),
              (r) => (r.carriedFrom ? 0 : 1),
              (r) => r.task.dueOn,
            );
            return (
              <KColumn key={phase} title={PR_PHASE[phase].label} count={list.length} color={PR_PHASE[phase].color} role="group" aria-label={`${PR_PHASE[phase].label}: ${plural(list.length, 'feature')}`}>
                {list.length ? list.map((r) => <FeatureCard key={r.task.id} row={r} onOpen={() => openTask(r.task.id)} onEdit={mayEdit(r.task) ? () => setEditing(r.task.id) : undefined} />) : <p className="px-1.5 py-2 text-xs text-ink3">Nothing here.</p>}
              </KColumn>
            );
          })}
        </div>
      )}

      <Card pad={false}>
        <CardHeader
          className="px-[18px] pt-[18px] pb-3"
          title="Coverage log"
          sub={`${plural(log.length, 'published feature')}${client ? ` for ${clientName}` : ''}, every month`}
          action={
            <>
              <Combobox variant="chip" label="Publication" value={publication || null} onChange={(p) => q.set({ publication: p })} options={publications} clearable searchable />
              <DateInput variant="chip" label="From" value={from} onChange={(d) => q.set({ from: d })} max={to || undefined} clearable />
              <DateInput variant="chip" label="To" value={to} onChange={(d) => q.set({ to: d })} min={from || undefined} clearable />
              <ExportButton filename={`coverage-${v.today}`} rows={() => coverageCsv(v, log)} noun="feature" />
            </>
          }
        />
        {log.length === 0 ? (
          <EmptyState
            compact
            icon={Newspaper}
            title={publication || from || to || client ? 'No coverage matches these filters' : 'Nothing has been published yet'}
            body={publication || from || to || client ? 'Take a filter off to see more.' : 'Log a feature as published and it appears here with its link and screenshot.'}
            action={publication || from || to ? <Button onClick={() => q.set(Object.fromEntries(LOG_KEYS.map((k) => [k, null])))}>Clear the log’s filters</Button> : null}
            className="py-8"
          />
        ) : (
          <>
            <Table aria-label="Coverage log">
              <THead>
                <tr>
                  <Th width={120}>Published</Th>
                  <Th width={180}>Client</Th>
                  <Th>Feature</Th>
                  <Th width={180}>Publication</Th>
                  <Th width={160}>Journalist</Th>
                  <Th width={84}>Link</Th>
                  <Th width={110}>Screenshot</Th>
                  <Th width={52} aria-label="Edit" />
                </tr>
              </THead>
              <TBody>
                {pg.rows.map((t) => (
                  <Tr key={t.id} onClick={() => openTask(t.id)}>
                    <Td num>{t.pr.publishedOn ? fmtDate(t.pr.publishedOn) : ''}</Td>
                    <Td>{v.clientLabel(t.clientId)?.name ?? <span className="text-ink3">No client</span>}</Td>
                    <Td>
                      <span className="font-medium">{t.title}</span>
                      {!t.completedAt ? (
                        <Pill tone="warn" className="ml-2">
                          Card still open
                        </Pill>
                      ) : null}
                    </Td>
                    <Td>{t.pr.publication || <span className="text-ink3">Not given</span>}</Td>
                    <Td>{t.pr.journalist || <span className="text-ink3">Not given</span>}</Td>
                    <Td>{t.pr.url ? <Ext href={t.pr.url}>Read</Ext> : <span className="text-ink3">No link</span>}</Td>
                    <Td>{t.pr.screenshotUrl ? <Ext href={t.pr.screenshotUrl}>Open</Ext> : <span className="text-ink3">None</span>}</Td>
                    <Td align="right">{mayEdit(t) ? <IconButton icon={Pencil} label={`Edit coverage of ${t.title}`} variant="ghost" size="xs" onClick={() => setEditing(t.id)} /> : null}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination {...pg.props} noun="features" />
          </>
        )}
      </Card>

      <CoverageDialog feature={feature} onClose={() => setEditing(null)} />
    </>
  );
}

function FeatureCard({ row, onOpen, onEdit }: { row: FeatureRow; onOpen: () => void; onEdit?: () => void }) {
  const v = useView();
  const t = row.task;
  const info = taskInfo(v, t);
  const flags = featureFlags(t);
  const action = ACTION[row.phase];
  return (
    <KCard role="article" data-feature={t.id} aria-label={[t.title, info.client?.name, row.carriedFrom ? `carried from ${fmtMonth(row.carriedFrom)}` : null].filter(Boolean).join(', ')}>
      <button type="button" onClick={onOpen} className="line-clamp-2 text-left text-base font-semibold hover:underline">
        {t.title}
      </button>
      <div className="truncate text-xs text-ink2">{info.client?.name ?? 'No client'}</div>
      <div className="truncate text-xs text-ink3">{[t.pr.publication, t.pr.journalist].filter(Boolean).join(' · ') || 'No publication yet'}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        {row.phase === 'published' ? (
          <DueChip tone="ok">{t.pr.publishedOn ? `Published ${fmtDayMonth(t.pr.publishedOn)}` : 'Done'}</DueChip>
        ) : row.phase === 'dropped' ? (
          <DueChip>Dropped</DueChip>
        ) : (
          <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
        )}
        {row.phase === 'pitched' && t.pr.pitchedOn ? <span className="text-2xs text-ink3">pitched {fmtDayMonth(t.pr.pitchedOn)}</span> : null}
        {row.carriedFrom ? <Pill tone="warn">Carried from {fmtMonth(row.carriedFrom)}</Pill> : null}
        {flags.map((f) => (
          <Pill key={f} tone="warn">
            {f}
          </Pill>
        ))}
      </div>
      {onEdit && action ? (
        <Button size="xs" variant="soft" onClick={onEdit} className="self-start">
          {action}
        </Button>
      ) : null}
    </KCard>
  );
}
