/**
 * /clients/:id — one client: the header that never changes, and a tab named in the URL.
 *
 *   ?tab=overview | deliverables | plan | tasks | files | notes | retainer | billing
 *   ?month=YYYY-MM   the month the Deliverables tab shows (this month when absent) and the Plan tab plans
 *   ?show= ?from=    the Tasks tab: open, done, dropped or all; from the plan or extras
 */
import { useState, type ReactNode } from 'react';
import { Archive, ArchiveRestore, Ellipsis, Lock, Pencil } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { isLive, useAct, useView } from '@/data';
import { archiveClient } from '@/data/actions';
import { currentRetainer } from '@/data/select';
import { canEditClient, canEditPlan } from '@/domain/access';
import type { Client } from '@/domain/types';
import { fmtDate, fmtMonth, isMonthKey, monthKey } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { fmtPhone, normalizePhone } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { Avatar, Banner, Button, buttonClass, Card, confirm, EmptyState, IconButton, Menu, NoAccess, PageHeader, Tabs } from '@/ui';
import { ClientDialog } from './ClientDialog';
import { Deliverables } from './Deliverables';
import { RetainerPill, StatusPill } from './parts';
import { PlanTab } from './PlanTab';
import { RetainerTab } from './RetainerTab';
import { BillingTab, FilesTab, NotesTab, Overview, TasksTab } from './tabs';

type TabKey = 'overview' | 'deliverables' | 'plan' | 'tasks' | 'files' | 'notes' | 'retainer' | 'billing';
const TAB_LABEL: Record<TabKey, string> = { overview: 'Overview', deliverables: 'Deliverables', plan: 'Plan', tasks: 'Tasks', files: 'Files', notes: 'Notes', retainer: 'Retainer', billing: 'Billing' };
const isTab = (s: string): s is TabKey => s in TAB_LABEL;

export function ClientPage() {
  const v = useView();
  const { id = '' } = useParams();
  const client = v.client(id);
  if (!client) {
    // The same words whether the client does not exist or is not this person's to see: the page does not say which.
    return (
      <>
        <PageHeader title="Client" />
        <EmptyState
          icon={Lock}
          title="This client is not available to you"
          body="It may have been removed, or your role may not reach it."
          action={
            <Link to="/clients" className={buttonClass({ variant: 'dark' })}>
              All clients
            </Link>
          }
        />
      </>
    );
  }
  return <ClientView key={client.id} client={client} />;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-l border-line pl-5">
      <div className="text-xs text-ink3">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5 text-base whitespace-nowrap">{children}</div>
    </div>
  );
}

function ClientView({ client }: { client: Client }) {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const [editing, setEditing] = useState(false);

  const raw = q.get('tab');
  const tab: TabKey = isTab(raw) ? raw : 'overview';
  const monthParam = q.get('month');
  const month = isMonthKey(monthParam) ? monthParam : v.month;
  const money = v.can('clients.money');
  // Invoices and a client's notes are not in the database-backed build yet: their tabs wait with them.
  const elsewhere = isLive('/clients/invoices');
  const seesInvoices = v.can('invoices.view') && elsewhere;
  const mayEdit = canEditClient(v.access, client);
  const mayArchive = mayEdit && v.scope('clients.edit') === 'all';
  const mayPlan = canEditPlan(v.access, client) && !client.archivedAt;

  const info = currentRetainer(v, client.id);
  const manager = v.person(client.accountManagerId);
  const industry = v.industries.find((i) => i.id === client.industryId)?.name;
  const openTasks = v.tasks.filter((t) => t.clientId === client.id && !t.completedAt && !t.cancelledAt).length;
  const files = v.fileLinks.filter((f) => f.clientId === client.id).length;
  const notes = v.clientNotes.filter((n) => n.clientId === client.id).length;

  const go = (next: TabKey) => q.set({ tab: next === 'overview' ? null : next, show: null, from: null }, { push: true });

  const archive = async () => {
    if (!(await confirm({ title: `Archive ${client.name}?`, body: 'It leaves the lists and no more tasks are created for it. Its history is kept and it can be restored.', confirmLabel: 'Archive', danger: true }))) return;
    await run(() => archiveClient(client.id, true), `${client.name} archived`);
  };
  const restore = () => run(() => archiveClient(client.id, false), `${client.name} restored`);

  const tabs: Array<{ value: TabKey; label: string; count?: number }> = [
    { value: 'overview', label: 'Overview' },
    { value: 'deliverables', label: 'Deliverables' },
    { value: 'plan', label: 'Plan' },
    { value: 'tasks', label: 'Tasks', count: openTasks },
    { value: 'files', label: 'Files', count: files },
    ...(elsewhere ? [{ value: 'notes' as const, label: 'Notes', count: notes }] : []),
    { value: 'retainer', label: 'Retainer' },
    ...(seesInvoices ? [{ value: 'billing' as const, label: 'Billing' }] : []),
  ];

  return (
    <>
      <PageHeader
        title={client.name}
        sub={`Clients · ${tab === 'deliverables' ? `deliverables for ${fmtMonth(month)}` : TAB_LABEL[tab].toLowerCase()}`}
        actions={
          <>
            {tab === 'deliverables' && mayPlan ? (
              <Button variant="primary" icon={Pencil} onClick={() => go('plan')}>
                Edit plan
              </Button>
            ) : null}
            {mayEdit ? (
              <Menu
                trigger={<IconButton icon={Ellipsis} label={`More for ${client.name}`} />}
                items={[
                  { label: 'Edit client', icon: Pencil, onSelect: () => setEditing(true) },
                  mayArchive && !client.archivedAt && { label: 'Archive client', icon: Archive, danger: true, onSelect: () => void archive() },
                  mayArchive && !!client.archivedAt && { label: 'Restore client', icon: ArchiveRestore, onSelect: () => void restore() },
                ]}
              />
            ) : null}
          </>
        }
      />

      <Card className="flex flex-row items-center gap-4 px-5 py-4" aria-label="Client">
        <Avatar name={client.name} tone={client.tone} shape="square" size={48} title="" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em]">{client.name}</h2>
            <StatusPill client={client} />
          </div>
          <div className="truncate text-sm text-ink2">{[industry, client.city, `client since ${fmtMonth(monthKey(client.since))}`].filter(Boolean).join(' · ')}</div>
        </div>
        <span className="flex-1" />
        <Fact label="Account manager">
          {manager ? (
            <>
              <Avatar name={manager.name} tone={manager.tone} size="xs" title="" />
              <b className="font-semibold">{manager.name}</b>
            </>
          ) : (
            <span className="text-ink3">Nobody yet</span>
          )}
        </Fact>
        {money && info && info.state !== 'ended' ? (
          <Fact label="Retainer">
            {info.retainer.amount > 0 ? (
              <>
                <b className="num font-semibold">{fmtMoney(info.retainer.amount, info.retainer.currency)}</b>
                <span className="text-ink3">{info.retainer.cycle === 'monthly' ? '/ month' : 'once'}</span>
              </>
            ) : (
              <span className="text-ink3">Fee not set</span>
            )}
          </Fact>
        ) : null}
        <Fact label={info?.state === 'ended' ? 'Retainer' : 'Renewal'}>
          {info && info.state !== 'ended' ? <b className="num font-semibold">{fmtDate(info.retainer.endOn)}</b> : null}
          <RetainerPill info={info} />
        </Fact>
        <Fact label="Contact">
          {client.contactName ? <b className="font-semibold">{client.contactName}</b> : <span className="text-ink3">Not set</span>}
          {client.contactPhone ? <span className="num text-ink3">{fmtPhone(normalizePhone(client.contactPhone))}</span> : null}
        </Fact>
      </Card>

      {client.archivedAt ? (
        <Banner
          tone="neutral"
          title={`Archived on ${fmtStamp(client.archivedAt, v.tz)}`}
          action={
            mayArchive ? (
              <Button size="sm" variant="outline" onClick={restore} loading={run.pending}>
                Restore
              </Button>
            ) : undefined
          }
        >
          No tasks are created for an archived client. Its history is kept.
        </Banner>
      ) : null}

      <Tabs aria-label={`${client.name}: sections`} value={tab} onChange={go} tabs={tabs} />

      {tab === 'overview' ? <Overview client={client} /> : null}
      {tab === 'deliverables' ? <Deliverables client={client} month={month} /> : null}
      {tab === 'plan' ? <PlanTab client={client} /> : null}
      {tab === 'tasks' ? <TasksTab client={client} /> : null}
      {tab === 'files' ? <FilesTab client={client} /> : null}
      {tab === 'notes' && elsewhere ? <NotesTab client={client} /> : null}
      {tab === 'retainer' ? <RetainerTab client={client} /> : null}
      {tab === 'billing' ? seesInvoices ? <BillingTab client={client} /> : <NoAccess what="this client’s invoices" /> : null}

      <ClientDialog open={editing} onOpenChange={setEditing} client={client} />
    </>
  );
}
