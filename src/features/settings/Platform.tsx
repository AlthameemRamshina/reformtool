/**
 * The platform console, at /platform: the tenants, by count. Outside the shell, because it
 * belongs to no workspace.
 *
 * The platform runs the workspaces; it does not read their work. Everything on this page is
 * a number or a status. Only a platform admin gets past the first check, and the actions
 * check again.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Building2, CirclePause, CirclePlay, LogOut, Plus, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { signOut, store, useAct, useNow, useSessionState } from '@/data';
import { createTenant, listTenants, setTenantStatus, type TenantSummary } from '@/data/actions';
import { CURRENCY_FOR_COUNTRY, newTenantKit } from '@/data/defaults';
import type { Currency, Tenant } from '@/domain/types';
import { dateOfTs, fmtDate, plural } from '@/lib/dates';
import { CURRENCIES } from '@/lib/money';
import { slugify } from '@/lib/util';
import { timeAgo } from '@/lib/when';
import { Banner, Button, buttonClass, Card, Combobox, confirm, Dialog, EmptyState, Field, Icon, Input, NoAccess, Pill, Select, StatStrip, Switch, Table, TBody, Td, Th, THead, Tr } from '@/ui';
import { Explain } from './common';
import { GST_STATES, timezones } from './Workspace';

const ZONE_FOR_COUNTRY: Record<string, string> = { India: 'Asia/Kolkata', 'United Kingdom': 'Europe/London', 'United Arab Emirates': 'Asia/Dubai' };
const COUNTRIES = Object.keys(CURRENCY_FOR_COUNTRY);
const ALL_CURRENCIES = Object.keys(CURRENCIES) as Currency[];

/** The invoice prefix a name would get if none is typed: its initials. */
const initialsOf = (name: string) => name.toUpperCase().split(/\s+/).filter(Boolean).map((w) => w[0]).join('').replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'INV';

// ---------------------------------------------------------------- new workspace

interface NewForm {
  name: string;
  legalName: string;
  ownerName: string;
  ownerEmail: string;
  country: string;
  timezone: string;
  stateCode: string;
  extra: Currency[];
  prefix: string;
}

function NewWorkspaceDialog({ existing, onClose, onCreated }: { existing: TenantSummary[]; onClose: () => void; onCreated: (t: Tenant, owner: string) => void }) {
  const run = useAct();
  const [f, setF] = useState<NewForm>({ name: '', legalName: '', ownerName: '', ownerEmail: '', country: 'India', timezone: ZONE_FOR_COUNTRY.India!, stateCode: '', extra: [], prefix: '' });
  const [tried, setTried] = useState(false);
  const kit = useMemo(() => newTenantKit('preview'), []);
  const zones = useMemo(() => timezones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), []);
  const base = CURRENCY_FOR_COUNTRY[f.country] ?? 'INR';
  const name = f.name.trim();
  const email = f.ownerEmail.trim().toLowerCase();
  const taken = !!name && existing.some((r) => r.tenant.slug === (slugify(name) || 'workspace'));
  const errors = {
    name: !name ? 'Name the workspace.' : taken ? `A workspace called ${name} already exists.` : undefined,
    ownerName: !f.ownerName.trim() ? 'Enter the owner’s name.' : undefined,
    ownerEmail: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Enter the owner’s email address.' : undefined,
  };
  const prefix = (f.prefix.trim() || initialsOf(name)).toUpperCase();

  const create = async () => {
    setTried(true);
    if (errors.name || errors.ownerName || errors.ownerEmail) return;
    const tenant = await run(
      () => createTenant({ name, legalName: f.legalName, ownerName: f.ownerName, ownerEmail: email, timezone: f.timezone, country: f.country, stateCode: f.country === 'India' ? f.stateCode || null : null, baseCurrency: base, currencies: f.extra.filter((c) => c !== base), prefix: f.prefix.trim() || undefined }),
      `${name} created`,
    );
    if (tenant) onCreated(tenant, f.ownerName.trim());
  };

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="New workspace"
      description="A workspace is one company’s separate tenant. Nothing in it is shared with any other."
      onSubmit={create}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            Create workspace
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Workspace name" required error={tried || taken ? errors.name : undefined}>
            <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="The company’s name" />
          </Field>
          <Field label="Legal name" hint="For its invoices. Leave empty to use the workspace name.">
            <Input value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />
          </Field>
          <Field label="Owner’s name" required error={tried ? errors.ownerName : undefined}>
            <Input value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} />
          </Field>
          <Field label="Owner’s email" required error={tried ? errors.ownerEmail : undefined} hint="They are invited as the workspace’s owner. An address already on the platform gets a seat here too.">
            <Input type="email" value={f.ownerEmail} onChange={(e) => setF({ ...f, ownerEmail: e.target.value })} />
          </Field>
          <Field label="Country" hint={`Its own currency will be ${base} (${CURRENCIES[base].name}). This cannot be changed later.`}>
            <Select value={f.country} onChange={(country) => setF({ ...f, country, timezone: ZONE_FOR_COUNTRY[country] ?? f.timezone, extra: f.extra.filter((c) => c !== CURRENCY_FOR_COUNTRY[country]) })} options={COUNTRIES.map((c) => ({ value: c, label: c }))} />
          </Field>
          <Field label="Timezone" hint="Decides what “today” is for the workspace.">
            <Combobox value={f.timezone} onChange={(z) => z && setF({ ...f, timezone: z })} options={zones} searchable />
          </Field>
          {f.country === 'India' ? (
            <Field label="GST state" hint="Its own state, for CGST and SGST against IGST. It can be set later.">
              <Select value={f.stateCode} onChange={(stateCode) => setF({ ...f, stateCode })} options={[{ value: '', label: 'Not set yet' }, ...GST_STATES]} />
            </Field>
          ) : null}
          <Field label="Invoice prefix" hint={`Its first invoice will be numbered ${prefix}/…/001. Leave empty to use its initials.`}>
            <Input value={f.prefix} maxLength={5} onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase() })} placeholder={initialsOf(name)} className="num" />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-xs font-medium text-ink2">Also bills in</span>
          {ALL_CURRENCIES.filter((c) => c !== base).map((c) => (
            <Switch key={c} checked={f.extra.includes(c)} onChange={(on) => setF({ ...f, extra: on ? [...f.extra, c] : f.extra.filter((x) => x !== c) })} label={`${c} · ${CURRENCIES[c].name}`} />
          ))}
        </div>
        <Banner tone="info" title="What a new workspace starts with">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>
              {plural(kit.roles.length, 'role')}: {kit.roles.map((r) => r.name).join(', ')}. The owner holds the first; the rest are ready to hand out.
            </li>
            <li>
              {plural(kit.boards.length, 'board')} with their stages: {kit.boards.map((b) => b.name).join(', ')}.
            </li>
            <li>
              A lead pipeline of {plural(kit.leadStages.length, 'stage')}, and starting lists: {plural(kit.leadSources.length, 'lead source')}, {plural(kit.lostReasons.length, 'lost reason')}, {plural(kit.industries.length, 'industry', 'industries')}, {plural(kit.expenseCategories.length, 'expense category', 'expense categories')}.
            </li>
            <li>
              {plural(kit.shifts.length, 'shift')} and {plural(kit.leaveTypes.length, 'leave type')}, with the default billing and attendance rules.
            </li>
            <li>One person: the owner, invited. No leads, clients, tasks or money, and nothing from any other workspace.</li>
          </ul>
        </Banner>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the console

function Frame({ name, back, children }: { name: string; back: boolean; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="desk min-h-screen bg-bg">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-white px-7">
        <span className="grid size-8 place-items-center rounded-[9px] bg-ink text-white">
          <Icon icon={ShieldCheck} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-md leading-tight font-semibold">Platform console</div>
          <div className="text-xs text-ink3">Signed in as {name}</div>
        </div>
        {back ? (
          <Link to="/" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
            Back to my workspace
          </Link>
        ) : null}
        <Button
          size="sm"
          icon={LogOut}
          onClick={() => {
            signOut();
            navigate('/sign-in', { replace: true });
          }}
        >
          Sign out
        </Button>
      </header>
      <main className="mx-auto flex max-w-[1280px] flex-col gap-4 px-7 py-6">{children}</main>
    </div>
  );
}

function Console() {
  const run = useAct();
  const ts = useNow(60_000);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  // Recounted whenever anything changes; counts only, never a tenant's rows.
  const rows = useMemo(() => {
    void state;
    return listTenants();
  }, [state]);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ name: string; owner: string } | null>(null);
  const active = rows.filter((r) => r.tenant.status === 'active').length;

  const toggle = async (r: TenantSummary) => {
    const t = r.tenant;
    const people = r.members + r.invited;
    if (t.status === 'active') {
      const ok = await confirm({
        title: `Suspend ${t.name}?`,
        body: `Nobody in it can sign in while it is suspended: ${people === 1 ? 'its one person lands' : `each of its ${people} people lands`} on a page saying the workspace is paused. Its public links for client approvals, quotations and job applications stop working. No data is deleted, and restoring it brings everything back as it was.`,
        confirmLabel: 'Suspend workspace',
        danger: true,
      });
      if (ok) await run(() => setTenantStatus(t.id, 'suspended'), `${t.name} suspended`);
      return;
    }
    const ok = await confirm({ title: `Restore ${t.name}?`, body: 'Its people can sign in again and its public links work again. Everything is as it was left.', confirmLabel: 'Restore workspace' });
    if (ok) await run(() => setTenantStatus(t.id, 'active'), `${t.name} restored`);
  };

  return (
    <>
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-[-0.01em]">Workspaces</h1>
          <p className="text-sm text-ink2">Each workspace is a separate tenant. This page shows counts only: the platform cannot open a workspace’s leads, clients or figures.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
          New workspace
        </Button>
      </div>

      <StatStrip
        items={[
          { label: 'Workspaces', value: rows.length },
          { label: 'Active', value: active, tone: 'ok' },
          { label: 'Suspended', value: rows.length - active, tone: rows.length - active ? 'warn' : undefined },
          { label: 'People, all workspaces', value: rows.reduce((n, r) => n + r.members + r.invited, 0) },
        ]}
      />

      {created ? (
        <Banner tone="ok" title={`${created.name} is ready`} action={<Button size="xs" variant="ghost" onClick={() => setCreated(null)}>Dismiss</Button>}>
          {created.owner} is its owner, invited. They appear on the sign-in page under {created.name}; their first sign-in accepts the invitation.
        </Banner>
      ) : null}

      {rows.length ? (
        <Card pad={false}>
          <Table aria-label="Workspaces">
            <THead>
              <tr>
                <Th>Workspace</Th>
                <Th width={120}>Status</Th>
                <Th width={190}>Owner</Th>
                <Th width={110} align="right">
                  People
                </Th>
                <Th width={80} align="right">
                  Clients
                </Th>
                <Th width={100} align="right">
                  Open tasks
                </Th>
                <Th width={70} align="right">
                  Leads
                </Th>
                <Th width={130}>Last activity</Th>
                <Th width={130} aria-label="Actions" />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const t = r.tenant;
                const suspended = t.status === 'suspended';
                return (
                  <Tr key={t.id}>
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 flex-none place-items-center rounded-[9px] text-[12px] font-bold text-white" style={{ background: t.brand.ink }}>
                          {(t.wordmark[0] ?? t.name).slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{t.name}</div>
                          <div className="truncate text-xs text-ink3">
                            {t.country} · {t.baseCurrency} · since {fmtDate(dateOfTs(t.createdAt, t.timezone))}
                          </div>
                        </div>
                      </div>
                    </Td>
                    <Td>{suspended ? <Pill tone="warn" icon={CirclePause}>Suspended</Pill> : <Pill tone="ok">Active</Pill>}</Td>
                    <Td title={r.owners.join(', ')}>{r.owners.length ? r.owners.join(', ') : <span className="text-ink3">No owner</span>}</Td>
                    <Td num align="right">
                      {r.members}
                      {r.invited ? <span className="text-xs text-ink3"> + {r.invited} invited</span> : null}
                    </Td>
                    <Td num align="right">
                      {r.clients}
                    </Td>
                    <Td num align="right">
                      {r.openTasks}
                    </Td>
                    <Td num align="right">
                      {r.leads}
                    </Td>
                    <Td>{r.lastActivity ? timeAgo(r.lastActivity, ts, t.timezone) : <span className="text-ink3">Nothing yet</span>}</Td>
                    <Td align="right">
                      <Button size="xs" icon={suspended ? CirclePlay : CirclePause} disabled={run.pending} onClick={() => void toggle(r)} aria-label={`${suspended ? 'Restore' : 'Suspend'} ${t.name}`}>
                        {suspended ? 'Restore' : 'Suspend'}
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      ) : (
        <EmptyState
          icon={Building2}
          title="No workspaces yet"
          body="Create the first one: it starts with its own roles, boards and lists, and an invited owner."
          action={
            <Button variant="dark" icon={Plus} onClick={() => setAdding(true)}>
              New workspace
            </Button>
          }
        />
      )}
      <Explain>Suspending is how a workspace is switched off: its people cannot sign in and its public links stop, while its data stays exactly as it is. Every suspension and restoration is written to that workspace’s own audit log.</Explain>

      {adding ? (
        <NewWorkspaceDialog
          existing={rows}
          onClose={() => setAdding(false)}
          onCreated={(t, owner) => {
            setAdding(false);
            setCreated({ name: t.name, owner });
          }}
        />
      ) : null}
    </>
  );
}

export default function Platform() {
  const st = useSessionState();
  const user = st.kind === 'ok' ? st.realUser : st.kind === 'signed_out' ? null : st.user;
  if (!user) return null; // The route sends a signed-out visitor to sign-in before this renders.
  const hasWorkspace = st.kind === 'ok' || st.kind === 'suspended';
  if (!user.platformAdmin) {
    return (
      <div className="grid min-h-screen place-items-center bg-bg p-6">
        <NoAccess
          what="the platform console"
          body="It belongs to the people who run the platform itself, not to any one workspace. Nothing here would help with your own workspace’s settings."
          action={
            <Link to="/" className={buttonClass({ variant: 'dark' })}>
              Back to my workspace
            </Link>
          }
        />
      </div>
    );
  }
  return (
    <Frame name={user.name} back={hasWorkspace}>
      <Console />
    </Frame>
  );
}
