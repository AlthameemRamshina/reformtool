// @vitest-environment jsdom
/**
 * The HR calendar: one month of holidays, company days, birthdays and leave, open to
 * everyone, that gives away nothing the rest of the app holds back (a year of birth, why
 * someone is away, a request not yet decided), and whose company days only whoever holds
 * the attendance settings can change.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeCompanyDay, saveCompanyDay, updatePerson } from '@/data/actions';
import { canSeeLeave } from '@/domain/access';
import type { ISODate } from '@/domain/types';
import { visibleNav } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { calendarEntries, comingUp, countKinds, entryTitle, shortName } from './calendarDays';
import { patient, pickDate } from './testkit';

patient();
beforeAll(installDom);
beforeEach(freshData);
afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const R = SEED.reformTenantId;
const days = () => tables().companyDays.filter((d) => d.tenantId === R);
const DEC: [ISODate, ISODate] = ['2026-12-01', '2026-12-31'];
const person = (userId: string) => tables().members.find((m) => m.userId === userId && m.tenantId === R)!;
const basil = () => person('u_basil');
const asUser = (userId: string, tenantId: string = R) => {
  signInAs(userId, tenantId);
  return currentView();
};
/** The calendar with everything that depends on who is looking taken out. */
const openToAll = (userId: string, from: ISODate, to: ISODate) =>
  calendarEntries(asUser(userId), from, to)
    .filter((e) => !(e.kind === 'leave' && e.pending))
    .map((e) => (e.kind === 'leave' ? `${e.date} leave ${e.userId} ${e.share}` : e.kind === 'birthday' ? `${e.date} birthday ${e.userId}` : e.kind === 'holiday' ? `${e.date} holiday ${e.holiday.name}` : `${e.date} company ${e.day.name} ${e.years}`));

describe('what the calendar holds', () => {
  it('shows a designer and the founder the same holidays, company days, birthdays and days away', () => {
    const founder = openToAll(SEED.ownerUserId, '2026-11-01', '2027-03-31');
    const designer = openToAll('u_anjali', '2026-11-01', '2027-03-31');
    expect(designer).toEqual(founder);
    expect(founder.some((x) => x.includes(' holiday Christmas'))).toBe(true);
    expect(founder).toContain('2027-03-14 company Reform Media’s birthday 8');
    expect(founder.filter((x) => x.includes(' birthday ')).length).toBeGreaterThan(5);
    expect(founder.filter((x) => x.includes(' leave ')).length).toBeGreaterThan(0);
  });

  it('gives a birthday as a day and a month, and never a year of birth', () => {
    const v = asUser('u_anjali');
    const raw = tables().members.filter((m) => m.tenantId === R && m.status !== 'deactivated' && m.hr.dob);
    expect(raw.length).toBeGreaterThan(20);
    // Everyone with a date of birth has a birthday on the calendar, as 'MM-DD'.
    expect([...v.birthdays.keys()].sort()).toEqual(raw.map((m) => m.userId).sort());
    for (const m of raw) expect(v.birthdays.get(m.userId)).toBe(m.hr.dob!.slice(5));
    // The record itself stays closed: a designer's view holds nobody else's date of birth.
    expect(v.members.filter((m) => m.userId !== v.me && m.hr.dob)).toEqual([]);
    const said = JSON.stringify(calendarEntries(v, '2026-01-01', '2027-12-31'));
    for (const m of raw) expect(said.includes(m.hr.dob!), `${m.userId}'s date of birth`).toBe(false);
    // Someone who has left has no birthday on it; neither has someone with no date on record.
    const gone = tables().members.filter((m) => m.tenantId === R && m.status === 'deactivated');
    expect(gone.length).toBeGreaterThan(0);
    for (const m of gone) expect(v.birthdays.has(m.userId)).toBe(false);
    expect(v.birthdays.has('u_basil')).toBe(false);
  });

  it('says why someone is away only to a person who may see their leave', () => {
    const approved = tables().leaveRequests.find((r) => r.tenantId === R && r.status === 'approved' && r.userId !== 'u_anjali' && r.to >= '2026-10-01')!;
    expect(approved, 'the sample data has approved leave').toBeTruthy();
    const typeName = tables().leaveTypes.find((t) => t.id === approved.typeId)!.name;
    const mine = (userId: string) => calendarEntries(asUser(userId), approved.from, approved.to).filter((e) => e.kind === 'leave' && e.userId === approved.userId && !e.pending);

    const designer = mine('u_anjali');
    expect(canSeeLeave(currentView().access, approved.userId)).toBe(false);
    expect(designer.length).toBeGreaterThan(0);
    for (const e of designer) expect(e.kind === 'leave' && e.type).toBeNull();

    const hr = mine('u_divya');
    expect(hr.map((e) => e.date)).toEqual(designer.map((e) => e.date));
    for (const e of hr) expect(e.kind === 'leave' && e.type).toBe(typeName);
  });

  it('lists a request still waiting only for someone who may see or decide it', () => {
    const waiting = tables().leaveRequests.filter((r) => r.tenantId === R && r.status === 'pending');
    expect(waiting.length, 'the sample data has leave waiting').toBeGreaterThan(0);
    const from = waiting.map((r) => r.from).sort()[0];
    const to = waiting.map((r) => r.to).sort().reverse()[0];
    const pendingFor = (userId: string) => calendarEntries(asUser(userId), from, to).filter((e) => e.kind === 'leave' && e.pending);

    const hr = pendingFor('u_divya');
    expect(new Set(hr.map((e) => (e.kind === 'leave' ? e.userId : '')))).toEqual(new Set(waiting.map((r) => r.userId)));
    // A designer sees their own request waiting, and nobody else's.
    for (const e of pendingFor('u_anjali')) expect(e.kind === 'leave' && e.userId).toBe('u_anjali');
    // Counting people away leaves out what has not been approved.
    const v = asUser('u_divya');
    const all = calendarEntries(v, from, to);
    expect(countKinds(all).leave).toBe(new Set(all.filter((e) => e.kind === 'leave' && !e.pending).map((e) => (e.kind === 'leave' ? e.userId : ''))).size);
  });

  it('keeps each workspace’s days to itself', () => {
    const second = asUser(SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(second.companyDays.map((d) => d.name)).toEqual(['Saltwater Studio’s birthday']);
    const reformPeople = new Set(tables().members.filter((m) => m.tenantId === R).map((m) => m.userId));
    const theirs = new Set(tables().members.filter((m) => m.tenantId === SEED.secondTenantId).map((m) => m.userId));
    for (const id of second.birthdays.keys()) expect(theirs.has(id)).toBe(true);
    for (const e of calendarEntries(second, '2026-01-01', '2027-12-31')) {
      if (e.kind === 'company') expect(e.day.tenantId).toBe(SEED.secondTenantId);
      if (e.kind === 'holiday') expect(e.holiday.tenantId).toBe(SEED.secondTenantId);
      if (e.kind === 'birthday' || e.kind === 'leave') expect(theirs.has(e.userId) || !reformPeople.has(e.userId)).toBe(true);
    }
    expect(asUser(SEED.ownerUserId).companyDays.map((d) => d.name).sort()).toEqual(['Annual day', 'Reform Media’s birthday', 'Team outing']);
  });

  it('lists what is coming up from today, nearest first, without leave', () => {
    const v = asUser('u_anjali');
    const list = comingUp(v);
    expect(list.every((e) => e.kind !== 'leave' && e.date >= TODAY && e.date <= '2027-01-31')).toBe(true);
    expect(list.map((e) => e.date)).toEqual([...list.map((e) => e.date)].sort());
    const names = list.map((e) => (e.kind === 'holiday' ? e.holiday.name : e.kind === 'company' ? e.day.name : 'birthday'));
    expect(names).toContain('Christmas');
    expect(names).toContain('Team outing');
    // The birthday in March and the annual day in August are too far off.
    expect(names).not.toContain('Reform Media’s birthday');
    expect(names).not.toContain('Annual day');
  });
});

describe('names on the grid', () => {
  it('keeps the first name and the surname’s initial in a cell, and the whole name everywhere else', () => {
    expect(shortName('Shaan Mohammed')).toBe('Shaan M.');
    expect(shortName('Ayisha Hida')).toBe('Ayisha H.');
    expect(shortName('Mary Anne Thomas')).toBe('Mary T.');
    expect(shortName('Vipin')).toBe('Vipin');
    const v = asUser('u_anjali');
    const someone = calendarEntries(v, '2026-01-01', '2026-12-31').find((e) => e.kind === 'birthday')!;
    const full = entryTitle(v, someone);
    expect(full).toBe(v.name(someone.kind === 'birthday' ? someone.userId : ''));
    expect(entryTitle(v, someone, true)).toBe(shortName(full));
    // A holiday or a company day is never shortened.
    const xmas = calendarEntries(v, ...DEC).find((e) => e.kind === 'holiday')!;
    expect(entryTitle(v, xmas, true)).toBe('Christmas');
  });
});

describe('company days: who may change them, and the rules', () => {
  it('lets HR add a day, and refuses a designer', async () => {
    asUser('u_anjali');
    await expect(saveCompanyDay({ kind: 'event', name: 'Onam lunch', date: '2027-08-27' })).rejects.toThrow();
    await expect(removeCompanyDay('cday_outing')).rejects.toThrow();
    expect(days()).toHaveLength(3);

    asUser('u_divya');
    const row = await saveCompanyDay({ kind: 'event', name: '  Onam lunch ', date: '2027-08-27', yearly: false, note: ' Sadya at 1. ' });
    expect(row).toMatchObject({ tenantId: R, kind: 'event', name: 'Onam lunch', date: '2027-08-27', yearly: false, note: 'Sadya at 1.', createdBy: 'u_divya' });
    expect(tables().audit.some((a) => a.tenantId === R && a.action === 'company_day_added' && a.entityId === row.id)).toBe(true);
    // It is a working day like any other: the holiday list and the working calendar are untouched.
    expect(currentView().cal.holidays.has('2027-08-27')).toBe(false);
    expect(tables().holidays.some((h) => h.date === '2027-08-27' && h.tenantId === R)).toBe(false);

    await removeCompanyDay(row.id);
    expect(days().some((d) => d.id === row.id)).toBe(false);
    expect(tables().audit.some((a) => a.action === 'company_day_removed' && a.entityId === row.id)).toBe(true);
  });

  it('keeps one company birthday, on a day that has already happened, every year', async () => {
    asUser('u_divya');
    await expect(saveCompanyDay({ kind: 'birthday', name: 'Founders’ day', date: '2018-01-10' })).rejects.toThrow(/already set as the company’s birthday/);
    await expect(saveCompanyDay({ id: 'cday_birthday', kind: 'birthday', name: 'Reform Media’s birthday', date: '2027-01-01' })).rejects.toThrow(/cannot be in the future/);
    // Moving it is an edit of the one there is, and it stays yearly whatever is sent.
    const moved = await saveCompanyDay({ id: 'cday_birthday', kind: 'birthday', name: 'Reform Media’s birthday', date: '2018-06-01', yearly: false });
    expect(moved).toMatchObject({ date: '2018-06-01', yearly: true });
    const june = calendarEntries(currentView(), '2027-06-01', '2027-06-30').find((e) => e.kind === 'company');
    expect(june && june.kind === 'company' && [june.date, june.years]).toEqual(['2027-06-01', 9]);
  });

  it('refuses a day with no name, no date, or the same name on the same date', async () => {
    asUser('u_divya');
    await expect(saveCompanyDay({ kind: 'event', name: '   ', date: '2027-02-01' })).rejects.toThrow('Name the day.');
    await expect(saveCompanyDay({ kind: 'event', name: 'Review', date: 'soon' as ISODate })).rejects.toThrow('Choose the date.');
    const outing = days().find((d) => d.id === 'cday_outing')!;
    await expect(saveCompanyDay({ kind: 'event', name: 'team OUTING', date: outing.date })).rejects.toThrow(/already on that date/);
    expect(days()).toHaveLength(3);
  });

  it('cannot reach another workspace’s day', async () => {
    asUser(SEED.ownerUserId);
    await expect(removeCompanyDay('t2_cday_birthday')).rejects.toThrow();
    await expect(saveCompanyDay({ id: 't2_cday_birthday', kind: 'event', name: 'Ours now', date: '2026-12-10' })).rejects.toThrow();
    expect(tables().companyDays.find((d) => d.id === 't2_cday_birthday')).toMatchObject({ tenantId: SEED.secondTenantId, name: 'Saltwater Studio’s birthday' });
  });
});

describe('the calendar page', () => {
  it('is in everyone’s HR menu', () => {
    for (const m of tables().members.filter((x) => x.tenantId === R && x.status === 'active')) {
      signInAs(m.userId);
      const hr = visibleNav(currentView()).find((s) => s.key === 'hr');
      expect(hr?.items.some((i) => i.to === '/hr/calendar'), m.userId).toBe(true);
    }
  });

  it('shows a designer the month, what is coming up, and nothing to change', async () => {
    await openApp('/hr/calendar', 'u_anjali');
    expect(await screen.findByRole('heading', { name: 'Calendar' })).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: /^December 2026/ });
    const xmas = within(grid).getByRole('group', { name: 'Friday 25 December' });
    expect(within(xmas).getByRole('img', { name: 'Holiday: Christmas' })).toBeInTheDocument();
    expect(within(grid).getByRole('group', { name: 'Wednesday 2 December, today' })).toBeInTheDocument();
    const outing = days().find((d) => d.id === 'cday_outing')!;
    expect(within(grid).getByRole('img', { name: `Team outing. ${outing.note}` })).toBeInTheDocument();

    const coming = screen.getByRole('list', { name: 'Coming up' });
    expect(within(coming).getByText('Christmas')).toBeInTheDocument();
    expect(within(coming).getByText('Team outing')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Company days' })).getByText(/14 Mar, every year · founded 2019/)).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: 'Add a company day' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add birthdays' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Team outing' })).not.toBeInTheDocument();
    // No year of birth anywhere on the page.
    const dobs = tables().members.filter((m) => m.tenantId === R && m.hr.dob && m.userId !== 'u_anjali').map((m) => m.hr.dob!.slice(0, 4));
    for (const year of new Set(dobs)) expect(document.body.textContent).not.toContain(`${year}-`);
  });

  it('hides a kind when its toggle is turned off, and keeps that in the address', async () => {
    const { user, url } = await openApp('/hr/calendar', 'u_anjali');
    const grid = await screen.findByRole('grid', { name: /^December 2026/ });
    const toggles = screen.getByRole('group', { name: 'What the calendar shows' });
    const holidays = within(toggles).getByRole('button', { name: /^Holidays/ });
    expect(holidays).toHaveAttribute('aria-pressed', 'true');
    await user.click(holidays);
    await waitFor(() => expect(within(grid).queryByRole('img', { name: 'Holiday: Christmas' })).not.toBeInTheDocument());
    expect(holidays).toHaveAttribute('aria-pressed', 'false');
    expect(url()).toBe('/hr/calendar?hide=holiday');
    // The other kinds are still there, and the count on the toggle still says what the month holds.
    expect(within(grid).getByRole('img', { name: /^Team outing/ })).toBeInTheDocument();
    expect(holidays).toHaveTextContent('1');
    await user.click(holidays);
    await waitFor(() => expect(url()).toBe('/hr/calendar'));
  });

  it('opens on the month in the address, and counts the company’s years on its birthday', async () => {
    await openApp('/hr/calendar?month=2027-03', 'u_anjali');
    const grid = await screen.findByRole('grid', { name: /^March 2027/ });
    const day = within(grid).getByRole('group', { name: 'Sunday 14 March' });
    expect(within(day).getByRole('img', { name: 'Reform Media’s birthday: 8th birthday' })).toHaveTextContent('8th');
  });

  it('HR adds a company day from the page and it lands on the grid', async () => {
    const { user } = await openApp('/hr/calendar', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add a company day' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a company day' });
    // The company already has its birthday, so only another day can be added.
    expect(within(dialog).getByRole('radio', { name: 'The company’s birthday' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Add company day' }));
    expect(await within(dialog).findByText('Name the day.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose the date.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/^Name/), 'Secret Santa');
    await pickDate(user, within(dialog).getByLabelText(/^Date/), '2026-12-23');
    await user.click(within(dialog).getByRole('switch', { name: 'Comes round on this day every year' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add company day' }));
    await waitFor(() => expect(days().some((d) => d.name === 'Secret Santa')).toBe(true));
    expect(days().find((d) => d.name === 'Secret Santa')).toMatchObject({ kind: 'event', date: '2026-12-23', yearly: true, createdBy: 'u_divya' });

    const grid = screen.getByRole('grid', { name: /^December 2026/ });
    const day = within(grid).getByRole('group', { name: 'Wednesday 23 December' });
    // For someone who can change it, the day on the grid opens it for editing.
    expect(await within(day).findByRole('button', { name: 'Secret Santa, every year. Edit' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Company days' })).getByText('Secret Santa')).toBeInTheDocument();
  });

  it('HR fills in a missing birthday as a day and a month, with no year asked for', async () => {
    expect(basil().hr).toMatchObject({ dob: null });
    const { user } = await openApp('/hr/calendar', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add birthdays' }));
    const dialog = await screen.findByRole('dialog', { name: 'Birthdays' });
    const list = within(dialog).getByRole('list', { name: 'Birthdays, person by person' });
    const name = tables().users.find((u) => u.id === 'u_basil')!.name;
    expect(within(list).getByText(name)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    // Someone whose date of birth is on record is shown, and is not asked again.
    const anjali = tables().users.find((u) => u.id === 'u_anjali')!.name;
    expect(within(list).queryByLabelText(`Month of ${anjali}’s birthday`)).not.toBeInTheDocument();
    expect(within(list).getAllByText('from the date of birth on record').length).toBeGreaterThan(5);

    // A month with no day is not a birthday.
    await user.selectOptions(within(list).getByLabelText(`Month of ${name}’s birthday`), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Save 1 birthday' }));
    expect(await within(list).findByText('Give both the day and the month, or neither.')).toBeInTheDocument();
    // Nor is a day the month does not have.
    await user.type(within(list).getByLabelText(`Day of ${name}’s birthday`), '30');
    await user.click(within(dialog).getByRole('button', { name: 'Save 1 birthday' }));
    expect(await within(list).findByText('February has no 30th.')).toBeInTheDocument();
    expect(basil().hr.birthday ?? null).toBeNull();

    await user.selectOptions(within(list).getByLabelText(`Month of ${name}’s birthday`), '11');
    await user.clear(within(list).getByLabelText(`Day of ${name}’s birthday`));
    await user.type(within(list).getByLabelText(`Day of ${name}’s birthday`), '20');
    await user.click(within(dialog).getByRole('button', { name: 'Save 1 birthday' }));
    await waitFor(() => expect(basil().hr.birthday).toBe('11-20'));
    expect(basil().hr.dob).toBeNull();
    expect(currentView().birthdays.get('u_basil')).toBe('11-20');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Birthdays' })).not.toBeInTheDocument());
    // Nobody is missing now, so the button is for changing them.
    expect(await screen.findByRole('button', { name: 'Edit birthdays' })).toBeInTheDocument();
    // A designer now sees it on 20 November, with no year.
    const nov = calendarEntries(asUser('u_anjali'), '2027-11-01', '2027-11-30').filter((e) => e.kind === 'birthday' && e.userId === 'u_basil');
    expect(nov.map((e) => e.date)).toEqual(['2027-11-20']);
  });

  it('lets someone with no birthday on record add their own, then change it', async () => {
    // Anjali's date of birth is taken off her record, as if HR had never been given it.
    asUser('u_divya');
    await updatePerson('u_anjali', { hr: { dob: null } });
    const { user } = await openApp('/hr/calendar', 'u_anjali');
    await user.click(await screen.findByRole('button', { name: 'Add your birthday' }));
    const dialog = await screen.findByRole('dialog', { name: 'Your birthday' });
    const me = currentView().name('u_anjali');
    // Only her own row: she is not handed everyone else's.
    expect(within(within(dialog).getByRole('list', { name: 'Your birthday' })).getAllByRole('listitem')).toHaveLength(1);
    await user.selectOptions(within(dialog).getByLabelText(`Month of ${me}’s birthday`), '3');
    await user.type(within(dialog).getByLabelText(`Day of ${me}’s birthday`), '9');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(person('u_anjali').hr.birthday).toBe('03-09'));
    expect(await screen.findByText('9 March')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add your birthday' })).not.toBeInTheDocument();
    // And it is on the calendar for everyone else.
    expect(asUser('u_divya').birthdays.get('u_anjali')).toBe('03-09');
  });

  it('shows a birthday kept without a year on the person’s record, as a birthday', async () => {
    asUser('u_divya');
    await updatePerson('u_basil', { hr: { birthday: '11-20' } });
    await openApp('/hr/people/u_basil?tab=record', 'u_divya');
    const label = await screen.findByText('Birthday');
    expect(label.parentElement).toHaveTextContent('20 November');
    expect(screen.queryByText('Date of birth')).not.toBeInTheDocument();
  });
});

describe('a birthday on a person’s record', () => {
  it('is a day and a month that exist, and can be taken off again', async () => {
    asUser('u_divya');
    await expect(updatePerson('u_basil', { hr: { birthday: '02-30' } })).rejects.toThrow('A birthday is a day and a month that exist.');
    await expect(updatePerson('u_basil', { hr: { birthday: '1994-11-05' } })).rejects.toThrow('A birthday is a day and a month that exist.');
    expect(basil().hr.birthday ?? null).toBeNull();
    await updatePerson('u_basil', { hr: { birthday: '02-29' } });
    expect(currentView().birthdays.get('u_basil')).toBe('02-29');
    // 29 February is kept on the 28th in a year without one.
    expect(calendarEntries(currentView(), '2027-02-01', '2027-03-01').filter((e) => e.kind === 'birthday' && e.userId === 'u_basil').map((e) => e.date)).toEqual(['2027-02-28']);
    await updatePerson('u_basil', { hr: { birthday: null } });
    expect(currentView().birthdays.has('u_basil')).toBe(false);
  });

  it('is the person’s own to set, and HR’s, and nobody else’s', async () => {
    asUser('u_anjali');
    await updatePerson('u_anjali', { hr: { birthday: '03-09' } });
    expect(person('u_anjali').hr.birthday).toBe('03-09');
    await expect(updatePerson('u_basil', { hr: { birthday: '11-20' } })).rejects.toThrow();
    expect(basil().hr.birthday ?? null).toBeNull();
  });

  it('gives way to the date of birth once that is on record', async () => {
    asUser('u_divya');
    await updatePerson('u_basil', { hr: { birthday: '11-20' } });
    await updatePerson('u_basil', { hr: { dob: '1996-04-02' } });
    expect(currentView().birthdays.get('u_basil')).toBe('04-02');
    // Anyone else still gets the day and the month, and no year.
    const v = asUser('u_anjali');
    expect(v.birthdays.get('u_basil')).toBe('04-02');
    expect(v.member('u_basil')?.hr.dob ?? null).toBeNull();
  });
});
