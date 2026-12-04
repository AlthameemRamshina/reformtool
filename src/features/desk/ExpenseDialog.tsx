/**
 * Claim an expense, or change one of your own while it waits for a decision.
 */
import { useEffect, useMemo, useState } from 'react';
import { useAct, useView } from '@/data';
import { submitExpense, updateExpense, type ExpenseInput } from '@/data/actions';
import type { Expense, ID, ISODate } from '@/domain/types';
import { fmtDate } from '@/lib/dates';
import { CURRENCIES, type Currency } from '@/lib/money';
import { sortBy } from '@/lib/util';
import { Button, Combobox, DateInput, Dialog, Field, Input, MoneyInput, Select, Textarea, type ComboOption } from '@/ui';
import { linkError } from './common';

export interface ExpenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The claim to edit. Leave out to make a new one. */
  expense?: Expense | null;
  /** For a new claim: the shoot and client it starts linked to. */
  shootId?: ID | null;
  clientId?: ID | null;
}

interface Errors {
  spentOn?: string;
  amount?: string;
  billUrl?: string;
}

export function ExpenseDialog({ open, onOpenChange, expense, shootId: startShoot, clientId: startClient }: ExpenseDialogProps) {
  const v = useView();
  const run = useAct();
  const [spentOn, setSpentOn] = useState<ISODate | ''>(v.today);
  const [amount, setAmount] = useState<number | null>(null);
  const [currency, setCurrency] = useState<Currency>(v.tenant.baseCurrency);
  const [categoryId, setCategoryId] = useState('');
  const [clientId, setClientId] = useState<ID | null>(null);
  const [shootId, setShootId] = useState<ID | null>(null);
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [billUrl, setBillUrl] = useState('');
  const [errors, setErrors] = useState<Errors>({});

  const editId = expense?.id ?? null;
  useEffect(() => {
    if (!open) return;
    const shoot = startShoot ? v.shoots.find((s) => s.id === startShoot) : undefined;
    setSpentOn(expense?.spentOn ?? v.today);
    setAmount(expense?.amount ?? null);
    setCurrency(expense?.currency ?? v.tenant.baseCurrency);
    setCategoryId(expense?.categoryId ?? '');
    setClientId(expense ? expense.clientId : (startClient ?? shoot?.clientId ?? null));
    setShootId(expense ? expense.shootId : (shoot?.id ?? null));
    setPayee(expense?.payee ?? '');
    setNote(expense?.note ?? '');
    setBillUrl(expense?.billUrl ?? '');
    setErrors({});
    // Filled once each time the dialog opens; typing is not overwritten by a data change behind it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const categories = useMemo(
    () => [{ value: '', label: 'No category' }, ...sortBy(v.expenseCategories.filter((c) => !c.archivedAt || c.id === categoryId), (c) => c.position).map((c) => ({ value: c.id, label: c.name }))],
    [v.expenseCategories, categoryId],
  );
  const clients = useMemo<ComboOption[]>(
    () => sortBy(v.clients.filter((c) => !c.archivedAt || c.id === clientId), (c) => c.name).map((c) => ({ value: c.id, label: c.name, tone: c.tone, avatar: true })),
    [v.clients, clientId],
  );
  const shoots = useMemo<ComboOption[]>(
    () =>
      sortBy(v.shoots.filter((s) => s.status !== 'cancelled' || s.id === shootId), { by: (s) => s.date, desc: true }).map((s) => ({
        value: s.id,
        label: s.title,
        sub: [fmtDate(s.date), v.clientLabel(s.clientId)?.name].filter(Boolean).join(' · '),
      })),
    [v, shootId],
  );
  const currencies = v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].symbol} ${c}` }));

  const save = async () => {
    const next: Errors = {};
    if (!spentOn) next.spentOn = 'Choose the day the money was spent.';
    else if (spentOn > v.today) next.spentOn = 'Choose a day up to today.';
    if (!(amount != null && amount > 0)) next.amount = 'Enter the amount.';
    const bad = linkError(billUrl);
    if (bad) next.billUrl = 'The bill link starts with https://';
    setErrors(next);
    if (Object.keys(next).length || !spentOn || amount == null) return;
    const input: ExpenseInput = { spentOn, amount, currency, categoryId: categoryId || null, clientId, shootId, payee, note, billUrl: billUrl.trim() || null };
    const saved = await run(() => (expense ? updateExpense(expense.id, input) : submitExpense(input)), expense ? 'Claim updated' : 'Claim submitted');
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={expense ? 'Edit the claim' : 'New expense claim'}
      description={expense ? 'A claim can be changed until someone decides it.' : 'Money you spent for work. Whoever approves expenses is told as soon as you submit.'}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {expense ? 'Save claim' : 'Submit claim'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="Spent on" required error={errors.spentOn}>
          <DateInput value={spentOn} onChange={setSpentOn} max={v.today} />
        </Field>
        <Field label="Category">
          <Select value={categoryId} onChange={setCategoryId} options={categories} />
        </Field>
        <Field label="Amount" required error={errors.amount} className={currencies.length > 1 ? '' : 'col-span-2'}>
          <MoneyInput value={amount} onChange={setAmount} currency={currency} placeholder="0" />
        </Field>
        {currencies.length > 1 ? (
          <Field label="Currency">
            <Select value={currency} onChange={setCurrency} options={currencies} />
          </Field>
        ) : null}
        <Field label="Client" hint="If it was spent for a client.">
          <Combobox
            value={clientId}
            onChange={setClientId}
            options={clients}
            clearable
            searchable
            placeholder="No client"
          />
        </Field>
        <Field label="Shoot" hint="If it was spent on a shoot.">
          <Combobox
            value={shootId}
            onChange={(id) => {
              setShootId(id);
              const s = id ? v.shoots.find((x) => x.id === id) : undefined;
              if (s?.clientId && !clientId) setClientId(s.clientId);
            }}
            options={shoots}
            clearable
            searchable
            placeholder="No shoot"
            emptyText="No shoots you can see"
          />
        </Field>
        <Field label="Paid to" className="col-span-2">
          <Input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="The shop, driver or supplier" />
        </Field>
        <Field label="What it was for" className="col-span-2">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        </Field>
        <Field label="Bill link" hint="A link to a photo of the bill." error={errors.billUrl} className="col-span-2">
          <Input value={billUrl} onChange={(e) => setBillUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
      </div>
    </Dialog>
  );
}
