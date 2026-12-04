/**
 * Expense claims: who may do what to one, the filters the page keeps in its address, and
 * the rows of its export. Totals are always kept per currency (see `moneyText`).
 */
import type { View } from '@/data';
import type { Expense, ID } from '@/domain/types';
import { fmtDate, monthKey } from '@/lib/dates';
import type { PillTone } from '@/ui';
import type { CsvRow } from './common';

export type ExpenseStatus = Expense['status'];

export const EXPENSE_STATUSES: ExpenseStatus[] = ['submitted', 'approved', 'rejected', 'reimbursed'];

export const EXPENSE_STATUS: Record<ExpenseStatus, { label: string; tone: PillTone }> = {
  submitted: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'info' },
  rejected: { label: 'Rejected', tone: 'bad' },
  reimbursed: { label: 'Paid back', tone: 'ok' },
};

export const isExpenseStatus = (s: string): s is ExpenseStatus => (EXPENSE_STATUSES as string[]).includes(s);

/** The value the category and client filters use for "none". */
export const NONE = 'none';

export interface ExpenseFilters {
  status: string;
  person: string;
  category: string;
  client: string;
  month: string;
}

export function filterExpenses(rows: readonly Expense[], f: ExpenseFilters, opts: { ignoreStatus?: boolean } = {}): Expense[] {
  return rows.filter((e) => {
    if (!opts.ignoreStatus && f.status && e.status !== f.status) return false;
    if (f.person && e.submittedBy !== f.person) return false;
    if (f.category && (f.category === NONE ? e.categoryId != null : e.categoryId !== f.category)) return false;
    if (f.client && (f.client === NONE ? e.clientId != null : e.clientId !== f.client)) return false;
    if (f.month && monthKey(e.spentOn) !== f.month) return false;
    return true;
  });
}

/** Approve or reject: needs the permission, and nobody but the owner decides their own claim. */
export function canDecideExpense(v: View, e: Expense): boolean {
  return v.can('expenses.approve') && e.status === 'submitted' && (e.submittedBy !== v.me || v.session.role.system === 'owner');
}

/** A claim of your own that is still waiting, and so cannot be decided by you. */
export function isOwnWaiting(v: View, e: Expense): boolean {
  return v.can('expenses.approve') && e.status === 'submitted' && e.submittedBy === v.me && v.session.role.system !== 'owner';
}

export function canReimburse(v: View, e: Expense): boolean {
  return v.can('expenses.approve') && e.status === 'approved';
}

/** Edit or withdraw: only the person who claimed it, and only until it is decided. */
export function canChangeExpense(v: View, e: Expense): boolean {
  return e.submittedBy === v.me && e.status === 'submitted';
}

export function categoryName(v: View, id: ID | null): string {
  return id ? (v.expenseCategories.find((c) => c.id === id)?.name ?? 'Removed category') : 'No category';
}

/** A shoot's title, when this person can see the shoot. */
export function shootTitle(v: View, id: ID | null): string | null {
  if (!id) return null;
  return v.shoots.find((s) => s.id === id)?.title ?? null;
}

/** Rows grouped by a key, largest group first by number of claims, each with its own rows. */
export function groupExpenses(rows: readonly Expense[], key: (e: Expense) => ID | null): Array<{ id: ID | null; rows: Expense[] }> {
  const m = new Map<ID | null, Expense[]>();
  for (const e of rows) {
    const k = key(e);
    const list = m.get(k);
    if (list) list.push(e);
    else m.set(k, [e]);
  }
  return [...m.entries()].map(([id, list]) => ({ id, rows: list })).sort((a, b) => b.rows.length - a.rows.length);
}

export function expenseCsv(v: View, rows: readonly Expense[]): CsvRow[] {
  return rows.map((e) => ({
    'Spent on': e.spentOn,
    'Claimed by': v.name(e.submittedBy),
    Category: categoryName(v, e.categoryId),
    Client: v.clientLabel(e.clientId)?.name ?? '',
    Shoot: shootTitle(v, e.shootId) ?? '',
    'Paid to': e.payee,
    Note: e.note,
    Amount: e.amount,
    Currency: e.currency,
    Status: EXPENSE_STATUS[e.status].label,
    'Decided by': e.decidedBy ? v.name(e.decidedBy) : '',
    'Decision note': e.decisionNote,
    Bill: e.billUrl ?? '',
  }));
}

export function expenseTitle(v: View, e: Expense): string {
  return e.note || e.payee || `${categoryName(v, e.categoryId)} on ${fmtDate(e.spentOn)}`;
}
