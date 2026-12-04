/**
 * Services and packages: what the workspace sells, and the plan each package promises.
 *
 * A service is one line on a quotation or an invoice. A package is a price and a set of
 * deliverables: the template a client's plan starts from.
 */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { archivePackage, archiveService, savePackage, saveService } from '@/data/actions';
import { rhythmLabel } from '@/domain/plans';
import type { Currency, Package, Rhythm, Service } from '@/domain/types';
import { fmtDuration, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { sumBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Banner, BoardChip, Button, Card, confirm, Dialog, DurationInput, EmptyState, Field, IconButton, Input, MoneyInput, NumberInput, PageHeader, Pill, Segmented, Select, Switch, Table, Tabs, Tag, TBody, Td, Textarea, Th, THead, Toolbar, Tr } from '@/ui';
import { Explain } from './common';

const UNIT_LABEL: Record<Service['unit'], string> = { month: 'Per month', item: 'Per item', hour: 'Per hour', project: 'Per project' };
const UNIT_OPTIONS = (Object.keys(UNIT_LABEL) as Array<Service['unit']>).map((u) => ({ value: u, label: UNIT_LABEL[u] }));

const RHYTHMS: Array<{ value: Rhythm['kind']; label: string; means: string }> = [
  { value: 'weekly', label: 'Spread through the month', means: 'Due dates are spread evenly across the month’s working days.' },
  { value: 'anytime', label: 'Any time in the month', means: 'All due by the month’s last working day.' },
  { value: 'by_day', label: 'By a day of the month', means: 'All due by that day.' },
  { value: 'on_day', label: 'On a day of the month', means: 'Due on that day.' },
  { value: 'with_creative', label: 'With the creative it publishes', means: 'Each one waits on a creative from another line, such as a post that needs its poster.' },
];

/** Who may see what things cost. The same rule the data layer applies before it sends rates at all. */
const seesPrices = (v: View) => v.can('settings.catalogue') || v.can('leads.value') || v.can('quotes.view') || v.can('clients.money') || v.can('invoices.view');

// ---------------------------------------------------------------- services

interface ServiceForm {
  name: string;
  description: string;
  unit: Service['unit'];
  boardId: string;
  sac: string;
  rates: Partial<Record<Currency, number | null>>;
}

function ServiceDialog({ service, onClose }: { service: Service | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const money = seesPrices(v);
  const [f, setF] = useState<ServiceForm>(() => ({ name: service?.name ?? '', description: service?.description ?? '', unit: service?.unit ?? 'month', boardId: service?.boardId ?? '', sac: service?.sac ?? '', rates: { ...(service?.rates ?? {}) } }));
  const [tried, setTried] = useState(false);
  const name = f.name.trim();
  const taken = v.services.some((s) => s.id !== service?.id && !s.archivedAt && s.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the service.' : taken ? `A service called ${name} already exists.` : undefined;
  const boards = v.boards.filter((b) => !b.archivedAt || b.id === f.boardId);

  const save = async () => {
    setTried(true);
    if (nameError) return;
    const rates: Partial<Record<Currency, number>> = {};
    for (const c of v.tenant.currencies) {
      const r = f.rates[c];
      if (r != null) rates[c] = r;
    }
    const row = await run(() => saveService({ id: service?.id, name, description: f.description, unit: f.unit, boardId: f.boardId || null, sac: f.sac, rates: money ? rates : (service?.rates ?? {}) }), service ? `${name} saved` : `Service ${name} added`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={service ? `Edit ${service.name}` : 'New service'}
      description="A service is one line on a quotation or an invoice, and something a lead can be interested in."
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {service ? 'Save service' : 'Add service'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field label="Service name" required error={tried ? nameError : undefined}>
          <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Social media management" />
        </Field>
        <Field label="Description" hint="Printed under the name on a quotation line.">
          <Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Charged" hint="What one unit of it is.">
            <Select value={f.unit} onChange={(unit) => setF({ ...f, unit })} options={UNIT_OPTIONS} />
          </Field>
          <Field label="Board" hint="The team that delivers it, if one does.">
            <Select value={f.boardId} onChange={(boardId) => setF({ ...f, boardId })} options={[{ value: '', label: 'No board' }, ...boards.map((b) => ({ value: b.id, label: b.archivedAt ? `${b.name} (archived)` : b.name }))]} />
          </Field>
          <Field label="SAC code" hint={`Leave empty to use the workspace’s own (${v.tenant.settings.billing.sac || 'none set'}).`}>
            <Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} className="num" />
          </Field>
        </div>
        {money ? (
          <div className="grid grid-cols-3 gap-4">
            {v.tenant.currencies.map((c) => (
              <Field key={c} label={`Rate in ${c}`} hint={c === v.tenant.baseCurrency ? 'The usual price. It can be changed on each document.' : 'Leave empty if it is not sold in this currency.'}>
                <MoneyInput value={f.rates[c] ?? null} onChange={(n) => setF({ ...f, rates: { ...f.rates, [c]: n } })} currency={c} />
              </Field>
            ))}
          </div>
        ) : (
          <Banner tone="neutral">Rates are kept as they are: your role cannot see what things cost.</Banner>
        )}
      </div>
    </Dialog>
  );
}

function serviceUse(v: View, id: string): { leads: number; docs: number } {
  return {
    leads: v.leads.filter((l) => l.serviceIds.includes(id)).length,
    docs: v.quotations.filter((d) => d.items.some((i) => i.serviceId === id)).length + v.invoices.filter((d) => d.items.some((i) => i.serviceId === id)).length,
  };
}

function Services({ showArchived }: { showArchived: boolean }) {
  const v = useView();
  const run = useAct();
  const money = seesPrices(v);
  const [dialog, setDialog] = useState<Service | null>(null);
  const rows = v.services.filter((s) => showArchived || !s.archivedAt);

  const toggle = async (s: Service) => {
    if (s.archivedAt) return void (await run(() => archiveService(s.id, false), `${s.name} restored`));
    const use = serviceUse(v, s.id);
    const ok = await confirm({
      title: `Archive ${s.name}?`,
      body: `It leaves the pickers on new leads, quotations and invoices. ${use.leads + use.docs ? `The ${plural(use.leads, 'lead')} and ${plural(use.docs, 'document')} that use it keep it.` : 'Nothing uses it yet.'} It can be restored from this page.`,
      confirmLabel: 'Archive service',
      danger: true,
    });
    if (ok) await run(() => archiveService(s.id, true), `${s.name} archived`);
  };

  if (!rows.length) return <EmptyState title={v.services.length ? 'Every service is archived' : 'No services yet'} body={v.services.length ? 'Switch on “Show archived” to see and restore them.' : 'Add what the workspace sells: each one becomes a line that can go on a quotation.'} />;
  return (
    <>
      <Card pad={false}>
        <Table>
          <THead>
            <tr>
              <Th>Service</Th>
              <Th width={110}>Charged</Th>
              <Th width={150}>Board</Th>
              <Th width={90}>SAC</Th>
              {money ? v.tenant.currencies.map((c) => (
                <Th key={c} width={120} align="right">
                  Rate, {c}
                </Th>
              )) : null}
              <Th width={150}>Used on</Th>
              <Th width={88} aria-label="Actions" />
            </tr>
          </THead>
          <TBody>
            {rows.map((s) => {
              const board = v.board(s.boardId);
              const use = serviceUse(v, s.id);
              return (
                <Tr key={s.id}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <span className={s.archivedAt ? 'truncate text-ink3' : 'truncate font-medium'}>{s.name}</span>
                      {s.archivedAt ? <Pill>Archived</Pill> : null}
                    </div>
                    {s.description ? <div className="truncate text-xs text-ink3">{s.description}</div> : null}
                  </Td>
                  <Td>{UNIT_LABEL[s.unit]}</Td>
                  <Td>{board ? <BoardChip color={board.color}>{board.name}</BoardChip> : <span className="text-ink3">None</span>}</Td>
                  <Td num>{s.sac ?? <span className="text-ink3">Default</span>}</Td>
                  {money ? v.tenant.currencies.map((c) => (
                    <Td key={c} num align="right">
                      {s.rates[c] != null ? fmtMoney(s.rates[c]!, c) : <span className="text-ink3">Not set</span>}
                    </Td>
                  )) : null}
                  <Td>
                    <span className="text-sm text-ink2">{use.leads + use.docs ? `${plural(use.leads, 'lead')} · ${plural(use.docs, 'document')}` : 'Not used yet'}</span>
                  </Td>
                  <Td align="right">
                    <span className="inline-flex items-center gap-1">
                      <IconButton icon={Pencil} label={`Edit ${s.name}`} variant="ghost" size="sm" disabled={!!s.archivedAt} onClick={() => setDialog(s)} />
                      <IconButton icon={s.archivedAt ? ArchiveRestore : Archive} label={s.archivedAt ? `Restore ${s.name}` : `Archive ${s.name}`} variant="ghost" size="sm" onClick={() => void toggle(s)} />
                    </span>
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      </Card>
      <Explain>Usage counts the leads and documents you can see. An archived service stays on the records that use it and leaves the pickers.</Explain>
      {dialog ? <ServiceDialog service={dialog} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- packages

type Line = Package['lines'][number];

interface PackageForm {
  name: string;
  description: string;
  cycle: Package['cycle'];
  prices: Partial<Record<Currency, number | null>>;
  lines: Array<Line & { _k: number }>;
}

let lineKey = 0;

function PackageDialog({ pack, onClose }: { pack: Package | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const money = seesPrices(v);
  const [f, setF] = useState<PackageForm>(() => ({ name: pack?.name ?? '', description: pack?.description ?? '', cycle: pack?.cycle ?? 'monthly', prices: { ...(pack?.prices ?? {}) }, lines: (pack?.lines ?? []).map((l) => ({ ...l, _k: ++lineKey })) }));
  const [tried, setTried] = useState(false);
  const name = f.name.trim();
  const taken = v.packages.some((p) => p.id !== pack?.id && !p.archivedAt && p.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the package.' : taken ? `A package called ${name} already exists.` : undefined;
  const lineError = (l: Line): string | undefined => {
    if (!l.name.trim()) return 'Name this line.';
    if (!l.boardId) return 'Choose its board.';
    if (v.board(l.boardId)?.archivedAt) return 'This board is archived. Choose another.';
    if (!Number.isInteger(l.count) || l.count < 0 || l.count > 300) return 'The count is a whole number from 0 to 300.';
    if ((l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day') && !(l.rhythm.day >= 1 && l.rhythm.day <= 31)) return 'The day is from 1 to 31.';
    return undefined;
  };
  const firstBoard = v.activeBoards[0]?.id ?? '';
  const setLine = (k: number, patch: Partial<Line>) => setF((d) => ({ ...d, lines: d.lines.map((l) => (l._k === k ? { ...l, ...patch } : l)) }));
  const units = sumBy(f.lines, (l) => l.count);
  const minutes = sumBy(f.lines, (l) => l.count * l.estimateMin);

  const save = async () => {
    setTried(true);
    if (nameError || f.lines.some(lineError)) return;
    const prices: Partial<Record<Currency, number>> = {};
    for (const c of v.tenant.currencies) {
      const p = f.prices[c];
      if (p != null) prices[c] = p;
    }
    const lines: Line[] = f.lines.map(({ _k: _drop, ...l }) => ({ ...l, type: l.type.trim() || l.name.trim(), platforms: l.platforms.map((p) => p.trim()).filter(Boolean) }));
    const row = await run(() => savePackage({ id: pack?.id, name, description: f.description, cycle: f.cycle, prices: money ? prices : (pack?.prices ?? {}), lines }), pack ? `${name} saved` : `Package ${name} added`);
    if (row) onClose();
  };

  return (
    <Dialog
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={pack ? `Edit ${pack.name}` : 'New package'}
      description="A package is a price and the deliverables it promises. Choosing it for a client copies these lines into that client’s plan; clients already on it keep the plan they have."
      onSubmit={save}
      footer={
        <>
          <span className="mr-auto text-sm text-ink2">
            {plural(units, 'deliverable')} a {f.cycle === 'monthly' ? 'month' : 'project'} · {fmtDuration(minutes)} of making
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {pack ? 'Save package' : 'Add package'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)_220px] gap-4">
          <Field label="Package name" required error={tried ? nameError : undefined}>
            <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Growth" />
          </Field>
          <Field label="Billed">
            <Segmented
              aria-label="Billed"
              value={f.cycle}
              onChange={(cycle) => setF({ ...f, cycle })}
              options={[
                { value: 'monthly', label: 'Every month' },
                { value: 'one_time', label: 'Once' },
              ]}
            />
          </Field>
        </div>
        <Field label="Description" hint="What the client is told this package is.">
          <Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        {money ? (
          <div className="grid grid-cols-3 gap-4">
            {v.tenant.currencies.map((c) => (
              <Field key={c} label={`Price in ${c}`} hint={c === v.tenant.baseCurrency ? (f.cycle === 'monthly' ? 'For one month.' : 'For the whole project.') : 'Leave empty if it is not sold in this currency.'}>
                <MoneyInput value={f.prices[c] ?? null} onChange={(n) => setF({ ...f, prices: { ...f.prices, [c]: n } })} currency={c} />
              </Field>
            ))}
          </div>
        ) : (
          <Banner tone="neutral">Prices are kept as they are: your role cannot see what things cost.</Banner>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-md font-semibold">Deliverables</div>
              <Explain>One line per kind of work. Each line becomes that many tasks a month on its board.</Explain>
            </div>
            <Button size="sm" icon={Plus} disabled={!firstBoard} onClick={() => setF((d) => ({ ...d, lines: [...d.lines, { _k: ++lineKey, name: '', description: '', boardId: firstBoard, type: '', count: 4, rhythm: { kind: 'weekly' }, estimateMin: 60, platforms: [], icon: 'file' }] }))}>
              Add a line
            </Button>
          </div>
          {!firstBoard ? <Banner tone="warn">There is no live board to put work on. Add a board first.</Banner> : null}
          {f.lines.length ? (
            <ul aria-label="Deliverable lines" className="flex flex-col gap-2">
              {f.lines.map((l, i) => {
                const problem = tried ? lineError(l) : undefined;
                const rhythm = RHYTHMS.find((r) => r.value === l.rhythm.kind)!;
                const needsDay = l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day';
                const boards = v.boards.filter((b) => !b.archivedAt || b.id === l.boardId);
                return (
                  <li key={l._k} className="rounded-pop border border-line p-3">
                    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_84px_32px] items-end gap-3">
                      <Field label={`Line ${i + 1}`}>
                        <Input value={l.name} onChange={(e) => setLine(l._k, { name: e.target.value })} placeholder="Such as Social media posters" />
                      </Field>
                      <Field label="One of them is called">
                        <Input value={l.type} onChange={(e) => setLine(l._k, { type: e.target.value })} placeholder="Poster" />
                      </Field>
                      <Field label="Board">
                        <Select value={l.boardId} onChange={(boardId) => setLine(l._k, { boardId })} options={boards.map((b) => ({ value: b.id, label: b.archivedAt ? `${b.name} (archived)` : b.name }))} />
                      </Field>
                      <Field label="How many">
                        <NumberInput value={l.count} onChange={(n) => setLine(l._k, { count: n ?? 0 })} min={0} max={300} />
                      </Field>
                      <IconButton icon={Trash2} label={`Remove line ${i + 1}`} variant="ghost" size="sm" className="mb-px" onClick={() => setF((d) => ({ ...d, lines: d.lines.filter((x) => x._k !== l._k) }))} />
                    </div>
                    <div className="mt-3 grid grid-cols-[minmax(0,1.4fr)_84px_120px_minmax(0,1fr)] items-end gap-3">
                      <Field label="When they are due">
                        <Select
                          value={l.rhythm.kind}
                          onChange={(kind) => setLine(l._k, { rhythm: kind === 'by_day' || kind === 'on_day' ? { kind, day: 'day' in l.rhythm ? l.rhythm.day : 25 } : { kind } })}
                          options={RHYTHMS.map((r) => ({ value: r.value, label: r.label }))}
                        />
                      </Field>
                      <Field label="Day">
                        <NumberInput value={'day' in l.rhythm ? l.rhythm.day : null} disabled={!needsDay} onChange={(n) => needsDay && setLine(l._k, { rhythm: { kind: l.rhythm.kind as 'by_day' | 'on_day', day: n ?? 1 } })} min={1} max={31} placeholder="None" />
                      </Field>
                      <Field label="Time for one">
                        <DurationInput value={l.estimateMin} onChange={(n) => setLine(l._k, { estimateMin: n ?? 0 })} max={24 * 60} />
                      </Field>
                      <Field label="Platforms">
                        <Input value={l.platforms.join(', ')} onChange={(e) => setLine(l._k, { platforms: e.target.value.split(',').map((p) => p.trimStart()).filter((p, idx, all) => p !== '' || idx === all.length - 1) })} placeholder="Instagram, Facebook" />
                      </Field>
                    </div>
                    <Explain className="mt-2">
                      {problem ? <span className="font-medium text-action-ink">{problem} </span> : null}
                      {rhythm.means} {l.count > 0 ? `Shown on the plan as “${rhythmLabel(l)}”.` : 'A count of zero keeps the line on the plan without creating tasks.'}
                    </Explain>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState compact title="No deliverables yet" body="A package with no lines is only a price. Add the work it promises." />
          )}
        </div>
      </div>
    </Dialog>
  );
}

function Packages({ showArchived }: { showArchived: boolean }) {
  const v = useView();
  const run = useAct();
  const money = seesPrices(v);
  const [dialog, setDialog] = useState<Package | null>(null);
  const rows = v.packages.filter((p) => showArchived || !p.archivedAt);

  const toggle = async (p: Package) => {
    if (p.archivedAt) return void (await run(() => archivePackage(p.id, false), `${p.name} restored`));
    const clients = v.retainers.filter((r) => r.packageId === p.id).length;
    const ok = await confirm({
      title: `Archive ${p.name}?`,
      body: `It is no longer offered for new leads, quotations or client plans. ${clients ? `The ${plural(clients, 'retainer')} on it ${clients === 1 ? 'keeps its' : 'keep their'} plan and price.` : 'No client is on it.'} It can be restored from this page.`,
      confirmLabel: 'Archive package',
      danger: true,
    });
    if (ok) await run(() => archivePackage(p.id, true), `${p.name} archived`);
  };

  if (!rows.length) return <EmptyState title={v.packages.length ? 'Every package is archived' : 'No packages yet'} body={v.packages.length ? 'Switch on “Show archived” to see and restore them.' : 'A package is a ready-made plan with a price. Add one to stop writing the same plan out for every client.'} />;
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        {rows.map((p) => {
          const clients = v.retainers.filter((r) => r.packageId === p.id).length;
          const leads = v.leads.filter((l) => l.packageId === p.id).length;
          const units = sumBy(p.lines, (l) => l.count);
          const minutes = sumBy(p.lines, (l) => l.count * l.estimateMin);
          return (
            <Card key={p.id} pad={false} aria-label={p.name} role="group">
              <div className="flex items-start gap-3 px-[18px] pt-[18px]">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={p.archivedAt ? 'text-md font-semibold text-ink3' : 'text-md font-semibold'}>{p.name}</span>
                    <Tag>{p.cycle === 'monthly' ? 'Monthly' : 'One time'}</Tag>
                    {p.archivedAt ? <Pill>Archived</Pill> : null}
                  </div>
                  {p.description ? <Explain className="mt-0.5">{p.description}</Explain> : null}
                </div>
                <span className="flex flex-none items-center gap-1">
                  <IconButton icon={Pencil} label={`Edit ${p.name}`} variant="ghost" size="sm" disabled={!!p.archivedAt} onClick={() => setDialog(p)} />
                  <IconButton icon={p.archivedAt ? ArchiveRestore : Archive} label={p.archivedAt ? `Restore ${p.name}` : `Archive ${p.name}`} variant="ghost" size="sm" onClick={() => void toggle(p)} />
                </span>
              </div>
              {money ? (
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-[18px] pt-2">
                  {v.tenant.currencies.filter((c) => p.prices[c] != null).length ? (
                    v.tenant.currencies
                      .filter((c) => p.prices[c] != null)
                      .map((c) => (
                        <span key={c} className={c === v.tenant.baseCurrency ? 'num text-lg font-semibold' : 'num text-sm text-ink2'}>
                          {fmtMoney(p.prices[c]!, c)}
                          {p.cycle === 'monthly' ? <span className="text-xs font-normal text-ink3"> a month</span> : null}
                        </span>
                      ))
                  ) : (
                    <span className="text-sm text-ink3">No price set</span>
                  )}
                </div>
              ) : null}
              <ul className="mt-3 flex flex-col border-t border-line2">
                {p.lines.length ? (
                  p.lines.map((l, i) => {
                    const board = v.board(l.boardId);
                    return (
                      <li key={`${l.name}-${i}`} className="flex items-center gap-3 border-b border-line2 px-[18px] py-2 last:border-b-0">
                        <span className="num w-8 flex-none text-right text-base font-semibold">{l.count}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-base">{l.name}</div>
                          <div className="truncate text-xs text-ink3">
                            {rhythmLabel(l)} · {fmtDuration(l.estimateMin)} each{l.platforms.length ? ` · ${l.platforms.join(', ')}` : ''}
                          </div>
                        </div>
                        {board ? <BoardChip color={board.color} className={board.archivedAt ? 'text-ink3' : undefined}>{board.archivedAt ? `${board.name} (archived)` : board.name}</BoardChip> : null}
                      </li>
                    );
                  })
                ) : (
                  <li className="px-[18px] py-2.5 text-sm text-ink3">No deliverables: only a price.</li>
                )}
              </ul>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-bg px-[18px] py-2 text-xs text-ink2">
                <span>
                  {plural(units, 'deliverable')} · {fmtDuration(minutes)} of making
                </span>
                <span className="flex-1" />
                <span>{clients || leads ? `${plural(clients, 'retainer')} · ${plural(leads, 'lead')}` : 'Not used yet'}</span>
              </div>
            </Card>
          );
        })}
      </div>
      <Explain>A package is a template. Editing it changes what the next client starts with; plans already made from it stay as they are. Usage counts the clients and leads you can see.</Explain>
      {dialog ? <PackageDialog pack={dialog} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- the page

export default function Catalogue() {
  const v = useView();
  const q = useQuery();
  const tab = q.get('tab') === 'packages' ? 'packages' : 'services';
  const showArchived = q.get('archived') === '1';
  const [adding, setAdding] = useState<'service' | 'package' | null>(null);
  const counts = useMemo(() => ({ services: v.services.filter((s) => !s.archivedAt).length, packages: v.packages.filter((p) => !p.archivedAt).length, archived: v.services.filter((s) => s.archivedAt).length + v.packages.filter((p) => p.archivedAt).length }), [v.services, v.packages]);

  return (
    <>
      <PageHeader
        title="Services and packages"
        sub={`${plural(counts.services, 'service')} · ${plural(counts.packages, 'package')}`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setAdding(tab === 'packages' ? 'package' : 'service')}>
            {tab === 'packages' ? 'New package' : 'New service'}
          </Button>
        }
      />
      <Tabs
        aria-label="Catalogue"
        value={tab}
        onChange={(next) => q.set({ tab: next === 'packages' ? 'packages' : null }, { push: true })}
        tabs={[
          { value: 'services', label: 'Services', count: counts.services },
          { value: 'packages', label: 'Packages', count: counts.packages },
        ]}
      />
      <Toolbar>
        <Switch checked={showArchived} onChange={(on) => q.set({ archived: on ? '1' : null })} label={`Show archived${counts.archived ? ` (${counts.archived})` : ''}`} />
      </Toolbar>
      {tab === 'packages' ? <Packages showArchived={showArchived} /> : <Services showArchived={showArchived} />}
      {adding === 'service' ? <ServiceDialog service={null} onClose={() => setAdding(null)} /> : null}
      {adding === 'package' ? <PackageDialog pack={null} onClose={() => setAdding(null)} /> : null}
    </>
  );
}
