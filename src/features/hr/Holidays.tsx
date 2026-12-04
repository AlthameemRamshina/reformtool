/**
 * /hr/holidays?year= — the holiday calendar.
 *
 * Open to everyone. A holiday is never an absence and never a day of leave, so adding one
 * changes attendance and balances by itself; the dialog says what already sits on the day
 * before it is saved. Adding, editing and removing need `settings.hr`.
 */
import { useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { useAct, useView } from '@/data';
import { removeHoliday, saveHoliday } from '@/data/actions';
import { workingDays } from '@/domain/plans';
import type { Holiday, ISODate } from '@/domain/types';
import { diffDays, fmtDate, MONTHS, monthEnd, monthStart, plural, weekday, WEEKDAYS } from '@/lib/dates';
import { useQuery } from '@/shell/params';
import { Banner, Button, Card, CardHeader, confirm, DateInput, Dialog, EmptyState, Field, GroupHeader, IconButton, Input, PageHeader, Pill, Table, TBody, Td, Th, THead, Toolbar, Tr } from '@/ui';

export function Holidays() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const [editing, setEditing] = useState<Holiday | 'new' | null>(null);
  const thisYear = v.today.slice(0, 4);
  const rawYear = q.get('year');
  const year = /^\d{4}$/.test(rawYear) ? rawYear : thisYear;
  const manage = v.can('settings.hr');

  const list = v.holidays.filter((h) => h.date.startsWith(`${year}-`));
  const upcoming = list.filter((h) => h.date >= v.today);
  const past = list.filter((h) => h.date < v.today).reverse();
  const onWorkingDay = (d: ISODate) => !v.cal.off.has(weekday(d));
  const lost = list.filter((h) => onWorkingDay(h.date)).length;

  const months = MONTHS.map((name, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`;
    const left = workingDays(monthStart(key), monthEnd(key), v.cal).length;
    const out = list.filter((h) => h.date.startsWith(`${key}-`) && onWorkingDay(h.date)).length;
    return { key, name, left, out };
  });

  const goYear = (y: number) => q.set({ year: String(y) === thisYear ? null : String(y) });
  const remove = async (h: Holiday) => {
    if (!(await confirm({ title: `Remove ${h.name}?`, body: `${fmtDate(h.date)} becomes an ordinary day again: anyone without a check-in on it reads as absent, and leave across it counts the day.`, confirmLabel: 'Remove', danger: true }))) return;
    await run(() => removeHoliday(h.id), 'Holiday removed');
  };

  const when = (d: ISODate): string => {
    const n = diffDays(d, v.today);
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    return n > 0 ? `In ${plural(n, 'day')}` : `${plural(-n, 'day')} ago`;
  };

  const row = (h: Holiday) => (
    <Tr key={h.id}>
      <Td num>{fmtDate(h.date)}</Td>
      <Td>{WEEKDAYS[weekday(h.date)]}</Td>
      <Td>
        <span className="font-semibold">{h.name}</span>
      </Td>
      <Td>{onWorkingDay(h.date) ? <Pill tone="pur">Takes out a working day</Pill> : <Pill>Falls on a weekly off</Pill>}</Td>
      <Td>
        <span className="text-ink2">{when(h.date)}</span>
      </Td>
      {manage ? (
        <Td align="right">
          <span className="inline-flex gap-1">
            <IconButton icon={Pencil} label={`Edit ${h.name}`} variant="ghost" size="sm" onClick={() => setEditing(h)} />
            <IconButton icon={Trash2} label={`Remove ${h.name}`} variant="ghost" size="sm" onClick={() => remove(h)} disabled={run.pending} />
          </span>
        </Td>
      ) : null}
    </Tr>
  );

  return (
    <>
      <PageHeader
        title="Holidays"
        sub={`${year} · ${plural(list.length, 'holiday')}, ${lost} on working days`}
        actions={
          manage ? (
            <Button variant="primary" icon={CalendarPlus} onClick={() => setEditing('new')}>
              Add a holiday
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <IconButton icon={ChevronLeft} label="The year before" size="sm" onClick={() => goYear(Number(year) - 1)} />
        <span className="num px-1 text-base font-semibold">{year}</span>
        <IconButton icon={ChevronRight} label="The year after" size="sm" onClick={() => goYear(Number(year) + 1)} />
        {year !== thisYear ? (
          <Button size="sm" variant="ghost" onClick={() => goYear(Number(thisYear))}>
            This year
          </Button>
        ) : null}
      </Toolbar>
      <div className="grid grid-cols-[1fr_340px] items-start gap-4">
        {list.length === 0 ? (
          <EmptyState
            title={`No holidays are set for ${year}`}
            body={manage ? 'Add the year’s holidays so they never count as absences or as days of leave.' : 'Whoever manages attendance adds the year’s holidays here.'}
            action={
              manage ? (
                <Button variant="outline" icon={CalendarPlus} onClick={() => setEditing('new')}>
                  Add a holiday
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Card pad={false}>
            {upcoming.length > 0 ? <GroupHeader count={upcoming.length}>Coming up</GroupHeader> : null}
            <Table aria-label={`Holidays in ${year}`}>
              <THead>
                <tr>
                  <Th width={130}>Date</Th>
                  <Th width={120}>Day</Th>
                  <Th>Holiday</Th>
                  <Th width={210}>Working days</Th>
                  <Th width={120}>When</Th>
                  {manage ? <Th width={90} /> : null}
                </tr>
              </THead>
              <TBody>
                {upcoming.map(row)}
                {past.length > 0 && upcoming.length > 0 ? (
                  <tr>
                    <td colSpan={manage ? 6 : 5} className="p-0">
                      <GroupHeader count={past.length}>Past</GroupHeader>
                    </td>
                  </tr>
                ) : null}
                {past.map(row)}
              </TBody>
            </Table>
          </Card>
        )}
        <Card pad={false}>
          <CardHeader className="px-[18px] pt-[18px]" title="Working days by month" sub="On the workspace’s default shift, holidays taken out" />
          <Table className="mt-2" aria-label={`Working days by month in ${year}`}>
            <THead>
              <tr>
                <Th>Month</Th>
                <Th width={90} align="right">
                  Holidays
                </Th>
                <Th width={110} align="right">
                  Working days
                </Th>
              </tr>
            </THead>
            <TBody>
              {months.map((mo) => (
                <Tr key={mo.key}>
                  <Td>{mo.name}</Td>
                  <Td num align="right">
                    {mo.out > 0 ? <span className="font-semibold text-purple">−{mo.out}</span> : <span className="text-ink3">—</span>}
                  </Td>
                  <Td num align="right">
                    {mo.left}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      </div>
      {editing ? <HolidayDialog holiday={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function HolidayDialog({ holiday, onClose }: { holiday: Holiday | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [date, setDate] = useState<ISODate | ''>(holiday?.date ?? '');
  const [name, setName] = useState(holiday?.name ?? '');
  const [tried, setTried] = useState(false);

  const clash = date ? v.holidays.find((h) => h.date === date && h.id !== holiday?.id) : undefined;
  const moved = date !== '' && date !== holiday?.date;
  // What already sits on the day: work the viewer can see, and approved leave (open to everyone).
  const due = moved ? v.tasks.filter((t) => !t.completedAt && !t.cancelledAt && t.dueOn === date).length : 0;
  const away = moved ? v.activeMembers.filter((m) => v.away.get(m.userId)?.has(date)).length : 0;
  const off = date !== '' && v.cal.off.has(weekday(date));

  const submit = async () => {
    setTried(true);
    if (!date || !name.trim() || clash) return;
    if (await run(() => saveHoliday({ id: holiday?.id, date, name }), holiday ? 'Holiday saved' : 'Holiday added')) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={holiday ? `Edit ${holiday.name}` : 'Add a holiday'}
      description="A holiday is not a working day for anyone: no absence, no late mark, and leave across it does not count the day."
      size="md"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={!!clash}>
            {holiday ? 'Save holiday' : 'Add holiday'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" required error={tried && !date ? 'Choose the date.' : undefined}>
            <DateInput value={date} onChange={setDate} />
          </Field>
          <Field label="Name" required error={tried && !name.trim() ? 'Name the holiday.' : undefined}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Onam" />
          </Field>
        </div>
        {clash ? <Banner tone="bad">{clash.name} is already on that date.</Banner> : null}
        {!clash && off ? <Banner tone="info">That is a {WEEKDAYS[weekday(date)]}, a weekly off on the default shift, so it takes out no working day for most people.</Banner> : null}
        {!clash && (due > 0 || away > 0) ? (
          <Banner tone="warn" title="This day already has work or leave on it">
            {due > 0 ? `${plural(due, 'open task')} ${due === 1 ? 'is' : 'are'} due that day; due dates do not move by themselves. ` : ''}
            {away > 0 ? `${plural(away, 'person has', 'people have')} approved leave that day; it stops counting against their balance.` : ''}
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}
