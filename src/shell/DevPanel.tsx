/**
 * Demo tools. Not part of the product: they exist so the workspace can be tested
 * from every seat and on any date.
 *
 *   View as      — see the workspace exactly as another member's role lets them
 *   Clock        — move "now": month ends, the 1st, a renewal date
 *   Sample data  — throw everything away and build it again around the current date
 */
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, FlaskConical, RotateCcw, UserRound } from 'lucide-react';
import { clockOffset, isTravelling, now, resetDemo, travelTo, useNow, useSessionState, useView, viewAs } from '@/data';
import { addDays, addMonths, dateOfTs, fmtLong, monthEnd, monthKey, monthStart, timeOfTs } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { Banner, Button, Combobox, confirm, DateInput, Dialog, Field, SectionLabel, TimeInput, toast, type ComboOption } from '@/ui';

export function useDemoShortcut(open: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
}

export function DevPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const st = useSessionState();
  const ts = useNow(15_000);
  const [busy, setBusy] = useState(false);
  const realUser = st.kind === 'ok' ? st.realUser : v.session.user;
  const acting = st.kind === 'ok' && st.acting;
  const today = dateOfTs(ts, v.tz);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState(timeOfTs(ts, v.tz));
  useEffect(() => {
    if (open) {
      setDate(dateOfTs(now(), v.tz));
      setTime(timeOfTs(now(), v.tz));
    }
  }, [open, v.tz]);

  const people = useMemo<ComboOption[]>(
    () =>
      sortBy(v.activeMembers, (m) => v.role(m.roleId)?.position ?? 99, (m) => v.name(m.userId)).map((m) => {
        const u = v.user(m.userId);
        return { value: m.userId, label: v.name(m.userId), sub: [v.role(m.roleId)?.name, m.title].filter(Boolean).join(' · '), tone: u?.tone, avatar: true, keywords: v.role(m.roleId)?.name };
      }),
    [v],
  );

  const go = (d: string, t = time) => {
    travelTo(d, v.tz, t);
    setDate(d);
    toast.success(`The clock now reads ${fmtLong(d)}`);
  };
  const month = monthKey(today);
  const jumps: Array<[string, () => void]> = [
    ['Tomorrow', () => go(addDays(today, 1))],
    ['In a week', () => go(addDays(today, 7))],
    ['Last day of this month', () => go(monthEnd(month), '17:00')],
    ['1st of next month', () => go(monthStart(addMonths(month, 1)), '09:00')],
    ['Three months on', () => go(monthStart(addMonths(month, 3)), '09:00')],
  ];

  const reset = async () => {
    if (!(await confirm({ title: 'Build the starting data again?', body: 'Everything entered in this browser is thrown away, in every workspace, and the workspace is rebuilt as it started, around the date the clock shows.', confirmLabel: 'Rebuild', danger: true }))) return;
    setBusy(true);
    try {
      viewAs(null);
      await resetDemo();
      toast.success('Starting data rebuilt');
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="md" title="Demo tools" description="For trying the workspace out. None of this ships to the people who use it.">
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2.5">
          <SectionLabel>
            <span className="inline-flex items-center gap-1.5">
              <UserRound size={13} /> View as
            </span>
          </SectionLabel>
          <p className="text-sm text-ink2">
            See {v.tenant.name} as someone else’s role lets them: their navigation, their rows, their buttons. You stay signed in as {realUser.name}.
          </p>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Combobox options={people} value={v.me} onChange={(id) => id && viewAs(id)} searchable label="Person" placeholder="Choose a person" />
            </div>
            <Button variant="outline" disabled={!acting} onClick={() => viewAs(null)}>
              Back to me
            </Button>
          </div>
        </section>

        <section className="flex flex-col gap-2.5">
          <SectionLabel>
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock size={13} /> Clock
            </span>
          </SectionLabel>
          <p className="text-sm text-ink2">
            It is <b className="font-semibold text-ink">{fmtStamp(ts, v.tz)}</b> in the workspace{isTravelling() ? ', which is not the real time' : ''}. Moving forward does what time would: the 1st creates the month’s tasks, retainer invoices are drafted, reminders go out.
          </p>
          <div className="grid grid-cols-[1fr_130px_auto] items-end gap-2">
            <Field label="Date">
              <DateInput value={date} onChange={(d) => setDate(d || today)} />
            </Field>
            <Field label="Time">
              <TimeInput value={time} onChange={setTime} />
            </Field>
            <Button variant="dark" onClick={() => go(date)}>
              Set
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {jumps.map(([label, fn]) => (
              <Button key={label} size="xs" variant="soft" onClick={fn}>
                {label}
              </Button>
            ))}
            <Button
              size="xs"
              variant="outline"
              disabled={clockOffset() === 0}
              onClick={() => {
                travelTo(null, v.tz);
                toast.success('Back to the real date and time');
              }}
            >
              Real time
            </Button>
          </div>
          {isTravelling() ? <Banner tone="warn">Going back in time does not undo what was created on the way forward. Build the starting data again for a clean start.</Banner> : null}
        </section>

        <section className="flex flex-col gap-2.5">
          <SectionLabel>
            <span className="inline-flex items-center gap-1.5">
              <FlaskConical size={13} /> Sample data
            </span>
          </SectionLabel>
          <p className="text-sm text-ink2">Every client, person and number here is invented. Changes are kept in this browser only, until a real backend is connected.</p>
          <div>
            <Button variant="outline" icon={RotateCcw} onClick={reset} loading={busy}>
              Build the starting data again
            </Button>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
