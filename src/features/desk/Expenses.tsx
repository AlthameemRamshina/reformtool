/**
 * /hr/expenses — expense claims.
 *
 * With "their own claims" a person sees and submits their own. With "every claim" they see
 * the team's. Approving, rejecting and marking as paid back need the approve permission,
 * and nobody but the owner decides a claim of their own. Totals are kept per currency.
 *
 * In the address: status, person, category, client, month (filters); expense (the open
 * claim); new=1 with optional shootId and clientId (the claim form, already linked).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, HandCoins, Pencil, Plus, Receipt, Trash2, X } from 'lucide-react';
import { useAct, useView } from '@/data';
import { decideExpense, deleteExpense, reimburseExpense } from '@/data/actions';
import type { Expense } from '@/domain/types';
import { fmtDate, fmtMonth, isMonthKey, monthKey, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { sortBy, uniq } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import {
  Banner,
  Button,
  Card,
  CardHeader,
  Combobox,
  confirm,
  DL,
  Drawer,
  EmptyState,
  linkClass,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  promptText,
  Segmented,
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
  useSort,
  Who,
  type ComboOption,
} from '@/ui';
import { Ext, ExportButton, moneyText } from './common';
import { ExpenseDialog } from './ExpenseDialog';
import {
  canChangeExpense,
  canDecideExpense,
  canReimburse,
  categoryName,
  expenseCsv,
  expenseTitle,
  EXPENSE_STATUS,
  EXPENSE_STATUSES,
  filterExpenses,
  groupExpenses,
  isExpenseStatus,
  isOwnWaiting,
  NONE,
  shootTitle,
  type ExpenseFilters,
} from './expensesLib';

const FILTER_KEYS = ['status', 'person', 'category', 'client', 'month'] as const;
/** Keys that are not filters: the open claim and the claim form. */
const OTHER_KEYS = ['expense', 'new', 'shootId', 'clientId'] as const;

export default function Expenses() {
  const v = useView();
  if (v.scope('expenses.view') === 'none') {
    return (
      <>
        <PageHeader title="Expenses" />
        <NoAccess what="expenses" />
      </>
    );
  }
  return <ExpensesPage />;
}

function ExpensesPage() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const everyone = v.scope('expenses.view') === 'all';
  const [editing, setEditing] = useState<Expense | null>(null);

  const status = q.get('status');
  const filters: ExpenseFilters = {
    status: isExpenseStatus(status) ? status : '',
    person: everyone ? q.get('person') : '',
    category: q.get('category'),
    client: q.get('client'),
    month: isMonthKey(q.get('month')) ? q.get('month') : '',
  };
  const filterKey = FILTER_KEYS.map((k) => filters[k]).join('|');

  // Everything but the status: what the segments count and the strip totals.
  const pool = useMemo(() => filterExpenses(v.expenses, filters, { ignoreStatus: true }), [v.expenses, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => filterExpenses(pool, { ...filters, person: '', category: '', client: '', month: '' }), [pool, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const { sorted, sort, onSort } = useSort(
    rows,
    {
      spentOn: (e) => e.spentOn,
      who: (e) => v.name(e.submittedBy),
      category: (e) => categoryName(v, e.categoryId),
      client: (e) => v.clientLabel(e.clientId)?.name ?? '',
      amount: (e) => e.amount,
      status: (e) => EXPENSE_STATUSES.indexOf(e.status),
    },
    { key: 'spentOn', dir: 'desc' },
  );
  const pg = usePaged(sorted, 25);

  const open = q.get('expense') ? (v.expenses.find((e) => e.id === q.get('expense')) ?? null) : null;
  const creating = q.get('new') === '1';
  const closeForm = () => {
    setEditing(null);
    if (creating) q.set({ new: null, shootId: null, clientId: null });
  };

  // ---- what the filters offer: only values that occur in the claims this person can see
  const people = useMemo<ComboOption[]>(
    () =>
      sortBy(uniq(v.expenses.map((e) => e.submittedBy)), (id) => v.name(id)).map((id) => ({ value: id, label: v.name(id), tone: v.user(id)?.tone, avatar: true, sub: v.member(id)?.title })),
    [v],
  );
  const categories = useMemo<ComboOption[]>(() => {
    const used = new Set(v.expenses.map((e) => e.categoryId));
    const list: ComboOption[] = sortBy(v.expenseCategories.filter((c) => used.has(c.id)), (c) => c.position).map((c) => ({ value: c.id, label: c.name }));
    if (used.has(null)) list.push({ value: NONE, label: 'No category' });
    return list;
  }, [v.expenses, v.expenseCategories]);
  const clients = useMemo<ComboOption[]>(() => {
    const used = uniq(v.expenses.map((e) => e.clientId));
    const list: ComboOption[] = sortBy(
      used.filter((id): id is string => !!id).map((id) => ({ value: id, label: v.clientLabel(id)?.name ?? 'A client' })),
      (o) => o.label,
    );
    if (used.includes(null)) list.push({ value: NONE, label: 'No client' });
    return list;
  }, [v]);
  const months = useMemo<ComboOption[]>(
    () => sortBy(uniq(v.expenses.map((e) => monthKey(e.spentOn))), { by: (m) => m, desc: true }).map((m) => ({ value: m, label: fmtMonth(m) })),
    [v.expenses],
  );

  // ---- actions
  const approve = async (e: Expense) => {
    const note = await promptText({
      title: 'Approve this claim',
      label: 'Note (optional)',
      body: `${fmtMoney(e.amount, e.currency)} claimed by ${v.name(e.submittedBy)}. It moves to "to pay back".`,
      confirmLabel: 'Approve claim',
    });
    if (note == null) return;
    await run(() => decideExpense(e.id, 'approved', note), 'Claim approved');
  };
  const reject = async (e: Expense) => {
    const note = await promptText({
      title: 'Reject this claim',
      label: 'Why it is rejected',
      body: `${v.name(e.submittedBy)} is told why.`,
      required: true,
      multiline: true,
      confirmLabel: 'Reject claim',
      danger: true,
    });
    if (note == null) return;
    await run(() => decideExpense(e.id, 'rejected', note), 'Claim rejected');
  };
  const payBack = async (e: Expense) => {
    if (!(await confirm({ title: 'Mark this claim as paid back?', body: `${fmtMoney(e.amount, e.currency)} to ${v.name(e.submittedBy)}. This closes the claim.`, confirmLabel: 'Mark paid back' }))) return;
    await run(() => reimburseExpense(e.id), 'Marked as paid back');
  };
  const withdraw = async (e: Expense) => {
    if (!(await confirm({ title: 'Withdraw this claim?', body: 'It is deleted. You can submit it again later.', confirmLabel: 'Withdraw', danger: true }))) return;
    const done = await run(() => deleteExpense(e.id).then(() => true), 'Claim withdrawn');
    if (done) q.set({ expense: null });
  };

  const rowActions = (e: Expense) => {
    if (canDecideExpense(v, e)) {
      return (
        <>
          <Button size="xs" variant="soft" icon={Check} onClick={() => approve(e)}>
            Approve
          </Button>
          <Button size="xs" variant="ghost" icon={X} onClick={() => reject(e)}>
            Reject
          </Button>
        </>
      );
    }
    if (canReimburse(v, e)) {
      return (
        <Button size="xs" variant="soft" icon={HandCoins} onClick={() => payBack(e)}>
          Mark paid back
        </Button>
      );
    }
    if (canChangeExpense(v, e)) {
      return (
        <Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEditing(e)}>
          Edit
        </Button>
      );
    }
    return null;
  };

  const base = v.tenant.baseCurrency;
  const of = (s: Expense['status']) => pool.filter((e) => e.status === s);
  const filtersOn = q.activeCount(OTHER_KEYS) > 0;
  const byCategory = groupExpenses(rows, (e) => e.categoryId);
  const byClient = groupExpenses(rows, (e) => e.clientId);

  return (
    <>
      <PageHeader
        title="Expenses"
        sub={everyone ? `${plural(v.expenses.length, 'claim')} from the team` : `My claims · ${v.expenses.length}`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => q.set({ new: '1' })}>
            New claim
          </Button>
        }
      />

      <Segmented
        aria-label="Status"
        value={filters.status}
        onChange={(s) => q.set({ status: s })}
        options={[{ value: '', label: 'All', count: pool.length }, ...EXPENSE_STATUSES.map((s) => ({ value: s as string, label: EXPENSE_STATUS[s].label, count: of(s).length }))]}
        className="self-start"
      />

      <StatStrip
        items={[
          { label: 'Waiting for a decision', value: moneyText(of('submitted'), base), sub: plural(of('submitted').length, 'claim'), tone: of('submitted').length ? 'warn' : undefined },
          { label: 'Approved, to pay back', value: moneyText(of('approved'), base), sub: plural(of('approved').length, 'claim') },
          { label: 'Paid back', value: moneyText(of('reimbursed'), base), sub: plural(of('reimbursed').length, 'claim'), tone: 'ok' },
          { label: 'Rejected', value: moneyText(of('rejected'), base), sub: plural(of('rejected').length, 'claim') },
        ]}
      />

      <Toolbar>
        {everyone ? <Combobox variant="chip" label="Person" value={filters.person || null} onChange={(id) => q.set({ person: id })} options={people} clearable searchable /> : null}
        <Combobox variant="chip" label="Category" value={filters.category || null} onChange={(id) => q.set({ category: id })} options={categories} clearable />
        <Combobox variant="chip" label="Client" value={filters.client || null} onChange={(id) => q.set({ client: id })} options={clients} clearable />
        <Combobox variant="chip" label="Month" value={filters.month || null} onChange={(m) => q.set({ month: m })} options={months} clearable />
        {filtersOn ? (
          <Button size="sm" variant="ghost" onClick={() => q.clear(OTHER_KEYS)}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
        <SaveViewButton suggestedName={filters.status ? `${EXPENSE_STATUS[filters.status as keyof typeof EXPENSE_STATUS].label} claims` : 'Expense claims'} />
        <ExportButton filename={`expenses-${v.today}`} rows={() => expenseCsv(v, sorted)} noun="claim" />
      </Toolbar>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={Receipt}
            title={v.expenses.length === 0 ? (everyone ? 'No expense claims yet' : 'You have not claimed anything yet') : 'No claims match these filters'}
            body={v.expenses.length === 0 ? 'Shoot props, travel, a courier: claim it here with a link to the bill.' : 'Take a filter off, or pick another status.'}
            action={
              v.expenses.length === 0 ? null : (
                <Button onClick={() => q.clear(OTHER_KEYS)}>Clear filters</Button>
              )
            }
          />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label="Expense claims">
            <THead>
              <tr>
                <Th sortKey="spentOn" sort={sort} onSort={onSort} width={108}>
                  Spent on
                </Th>
                {everyone ? (
                  <Th sortKey="who" sort={sort} onSort={onSort} width={172}>
                    Claimed by
                  </Th>
                ) : null}
                <Th sortKey="category" sort={sort} onSort={onSort} width={128}>
                  Category
                </Th>
                <Th sortKey="client" sort={sort} onSort={onSort} width={150}>
                  For
                </Th>
                <Th>What</Th>
                <Th sortKey="amount" sort={sort} onSort={onSort} width={100} align="right">
                  Amount
                </Th>
                <Th sortKey="status" sort={sort} onSort={onSort} width={104}>
                  Status
                </Th>
                <Th width={190} aria-label="Actions" />
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((e) => {
                const who = v.person(e.submittedBy);
                const shoot = shootTitle(v, e.shootId);
                return (
                  <Tr key={e.id} onClick={() => q.set({ expense: e.id }, { push: true })} selected={open?.id === e.id}>
                    <Td num>{fmtDate(e.spentOn)}</Td>
                    {everyone ? (
                      <Td>
                        <Who name={who?.name ?? v.name(e.submittedBy)} tone={who?.tone} sub={who?.title} />
                      </Td>
                    ) : null}
                    <Td>{categoryName(v, e.categoryId)}</Td>
                    <Td>
                      <div className="truncate">{v.clientLabel(e.clientId)?.name ?? <span className="text-ink3">No client</span>}</div>
                      {e.shootId ? <div className="truncate text-xs text-ink3">{shoot ? `Shoot: ${shoot}` : 'Linked to a shoot'}</div> : null}
                    </Td>
                    <Td>
                      <div className="truncate">{e.note || <span className="text-ink3">No note</span>}</div>
                      {e.payee ? <div className="truncate text-xs text-ink3">Paid to {e.payee}</div> : null}
                    </Td>
                    <Td num align="right" className="font-semibold">
                      {fmtMoney(e.amount, e.currency)}
                    </Td>
                    <Td>
                      <Pill tone={EXPENSE_STATUS[e.status].tone}>{EXPENSE_STATUS[e.status].label}</Pill>
                    </Td>
                    <Td align="right">
                      <span className="inline-flex items-center gap-1">{rowActions(e)}</span>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="claims" />
        </Card>
      )}

      {rows.length > 0 ? (
        <div className="grid grid-cols-2 gap-4">
          <Card>
            <CardHeader title="By category" sub={`${plural(rows.length, 'claim')} shown · each currency on its own`} />
            <ul aria-label="Totals by category" className="mt-3 flex flex-col">
              {byCategory.map((g) => (
                <li key={g.id ?? NONE} className="flex items-center gap-3 border-t border-line2 py-2 text-base first:border-t-0">
                  <span className="min-w-0 flex-1 truncate">{categoryName(v, g.id)}</span>
                  <span className="num text-xs text-ink3">{plural(g.rows.length, 'claim')}</span>
                  <span className="num font-semibold">{moneyText(g.rows)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="By client" sub="What was spent for whom" />
            <ul aria-label="Totals by client" className="mt-3 flex flex-col">
              {byClient.map((g) => (
                <li key={g.id ?? NONE} className="flex items-center gap-3 border-t border-line2 py-2 text-base first:border-t-0">
                  <span className="min-w-0 flex-1 truncate">{g.id ? (v.clientLabel(g.id)?.name ?? 'A client') : 'No client'}</span>
                  <span className="num text-xs text-ink3">{plural(g.rows.length, 'claim')}</span>
                  <span className="num font-semibold">{moneyText(g.rows)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      <ExpenseDrawer
        expense={open}
        missing={!!q.get('expense') && !open}
        onClose={() => q.set({ expense: null })}
        onApprove={approve}
        onReject={reject}
        onPayBack={payBack}
        onEdit={setEditing}
        onWithdraw={withdraw}
        busy={run.pending}
      />

      <ExpenseDialog
        open={creating || !!editing}
        onOpenChange={(o) => !o && closeForm()}
        expense={editing}
        shootId={creating ? q.get('shootId') || null : null}
        clientId={creating ? q.get('clientId') || null : null}
      />
    </>
  );
}

function ExpenseDrawer({
  expense,
  missing,
  onClose,
  onApprove,
  onReject,
  onPayBack,
  onEdit,
  onWithdraw,
  busy,
}: {
  expense: Expense | null;
  missing: boolean;
  onClose: () => void;
  onApprove: (e: Expense) => void;
  onReject: (e: Expense) => void;
  onPayBack: (e: Expense) => void;
  onEdit: (e: Expense) => void;
  onWithdraw: (e: Expense) => void;
  busy: boolean;
}) {
  const v = useView();
  if (!expense) {
    return (
      <Drawer open={missing} onOpenChange={(o) => !o && onClose()} title="Claim not found">
        <EmptyState compact icon={Receipt} title="This claim is not here" body="It may have been withdrawn, or it is not yours to see." />
      </Drawer>
    );
  }
  const e = expense;
  const meta = EXPENSE_STATUS[e.status];
  const shoot = shootTitle(v, e.shootId);
  const decide = canDecideExpense(v, e);
  const pay = canReimburse(v, e);
  const change = canChangeExpense(v, e);
  const who = v.person(e.submittedBy);
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={fmtMoney(e.amount, e.currency)}
      sub={expenseTitle(v, e)}
      headerRight={<Pill tone={meta.tone}>{meta.label}</Pill>}
      footer={
        decide || pay || change ? (
          <>
            {change ? (
              <>
                <Button variant="ghost" icon={Trash2} onClick={() => onWithdraw(e)} disabled={busy}>
                  Withdraw
                </Button>
                <Button icon={Pencil} onClick={() => onEdit(e)} disabled={busy}>
                  Edit claim
                </Button>
              </>
            ) : null}
            <span className="flex-1" />
            {decide ? (
              <>
                <Button variant="danger" onClick={() => onReject(e)} disabled={busy}>
                  Reject
                </Button>
                <Button variant="dark" icon={Check} onClick={() => onApprove(e)} disabled={busy}>
                  Approve
                </Button>
              </>
            ) : null}
            {pay ? (
              <Button variant="dark" icon={HandCoins} onClick={() => onPayBack(e)} disabled={busy}>
                Mark paid back
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {isOwnWaiting(v, e) ? <Banner tone="info" title="Someone else has to decide your own claim">You can approve other people’s claims, not this one.</Banner> : null}
      {e.status === 'rejected' ? (
        <Banner tone="bad" title={`Rejected by ${v.name(e.decidedBy)}`}>
          {e.decisionNote || 'No reason was given.'}
        </Banner>
      ) : null}
      <DL
        items={[
          { label: 'Claimed by', value: <Who name={who?.name ?? v.name(e.submittedBy)} tone={who?.tone} sub={who?.title} /> },
          { label: 'Claimed', value: fmtStamp(e.at, v.tz) },
          { label: 'Spent on', value: fmtDate(e.spentOn) },
          { label: 'Category', value: categoryName(v, e.categoryId) },
          { label: 'Client', value: v.clientLabel(e.clientId)?.name ?? <span className="text-ink3">No client</span> },
          {
            label: 'Shoot',
            value: !e.shootId ? (
              <span className="text-ink3">No shoot</span>
            ) : shoot && v.can('shoots.view') ? (
              <Link to={`/projects/shoots?shoot=${e.shootId}`} className={linkClass()}>
                {shoot}
              </Link>
            ) : (
              (shoot ?? 'Linked to a shoot')
            ),
          },
          { label: 'Paid to', value: e.payee || <span className="text-ink3">Not given</span> },
          { label: 'Bill', value: e.billUrl ? <Ext href={e.billUrl}>Open the bill</Ext> : <span className="text-ink3">No bill attached</span> },
          { label: 'What it was for', value: e.note ? <span className="font-normal whitespace-pre-wrap">{e.note}</span> : <span className="text-ink3">No note</span>, wide: true },
          e.decidedBy && e.status !== 'rejected'
            ? { label: 'Approved by', value: `${v.name(e.decidedBy)}${e.decidedAt ? ` · ${fmtStamp(e.decidedAt, v.tz)}` : ''}`, wide: true }
            : null,
          e.decisionNote && e.status !== 'rejected' ? { label: 'Decision note', value: <span className="font-normal whitespace-pre-wrap">{e.decisionNote}</span>, wide: true } : null,
        ]}
      />
      {e.status === 'approved' ? <Banner tone="info">Approved and waiting to be paid back.</Banner> : null}
      {e.status === 'reimbursed' ? <Banner tone="ok">Paid back. This claim is closed.</Banner> : null}
    </Drawer>
  );
}
