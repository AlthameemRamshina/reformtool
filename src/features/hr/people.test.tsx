// @vitest-environment jsdom
/**
 * The directory and a person's page in the real app: what each role is shown of other
 * people's records, and what can be done to a seat (add, edit, change role, documents,
 * deactivate with a hand-over).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { invitePerson, openWorkFor } from '@/data/actions';
import { leaveBalances } from '@/data/select';
import { fmtDate } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, openApp, SEED, tables, TODAY } from '@/test/app';
import { catchDownload, memberOf, patient, rowOf } from './testkit';

patient();
beforeAll(installDom);
beforeEach(freshData);
afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const FOUNDER = SEED.ownerUserId;
const page = () => document.body.textContent ?? '';
const tabNames = () => within(screen.getByRole('tablist')).getAllByRole('tab').map((t) => t.textContent);

describe('the directory, by role', () => {
  it('shows a designer everyone’s name, team and manager, and nothing of anyone’s record or pay', async () => {
    const { user, url } = await openApp('/hr/people', 'u_anjali');
    const table = await screen.findByRole('table');
    expect(rowOf(table, 'Meera Thomas')).toBeInTheDocument();
    expect(within(rowOf(table, 'Liya Joseph')).getByText('Sneha Krishnan')).toBeInTheDocument();
    // Who is on leave is open to everyone; whether someone has checked in is not.
    expect(within(rowOf(table, 'Shaan Mohammed')).getByText('On leave')).toBeInTheDocument();
    expect(within(rowOf(table, 'Meera Thomas')).queryByText(/In since|Not in yet|Checked out/)).not.toBeInTheDocument();
    expect(within(rowOf(table, 'Anjali Nair')).getByText(/In since|Not in yet|Checked out/)).toBeInTheDocument();
    // No invited or departed seats, no HR columns, no buttons.
    expect(within(table).queryByText('Basil Navas')).not.toBeInTheDocument();
    expect(within(table).queryByText('Sharon Elias')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Status' })).not.toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: /Employment/ })).not.toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: /Joined/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a person' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(page()).not.toMatch(/salary/i);
    expect(currentView().members.every((m) => m.hr.salary === null)).toBe(true);

    await user.click(within(rowOf(table, 'Meera Thomas')).getAllByText('Meera Thomas')[0]);
    await waitFor(() => expect(url()).toBe('/hr/people/u_meera'));
    expect(await screen.findByRole('heading', { name: 'Meera Thomas', level: 2 })).toBeInTheDocument();
    expect(tabNames()).toEqual(['Overview', 'Work']);
    const meera = memberOf('u_meera');
    expect(page()).not.toContain(meera.hr.employeeCode);
    expect(page()).not.toContain(fmtDate(meera.joinedOn));
    expect(page()).not.toMatch(/salary/i);
  });

  it('refuses a designer another person’s record, attendance and leave by address, and shows her own without pay', async () => {
    await openApp('/hr/people/u_meera?tab=record', 'u_anjali');
    expect(await screen.findByText('You do not have access to Meera’s record')).toBeInTheDocument();
    closeApp();
    await openApp('/hr/people/u_meera?tab=attendance', 'u_anjali');
    expect(await screen.findByText('You do not have access to Meera’s attendance')).toBeInTheDocument();
    closeApp();
    await openApp('/hr/people/u_meera?tab=leave', 'u_anjali');
    expect(await screen.findByText('You do not have access to Meera’s leave')).toBeInTheDocument();
    closeApp();

    await openApp('/hr/people/u_anjali?tab=record', 'u_anjali');
    const me = memberOf('u_anjali');
    expect(await screen.findByText(me.hr.employeeCode)).toBeInTheDocument();
    expect(screen.getByText(me.hr.emergency!.name, { exact: false })).toBeInTheDocument();
    expect(tabNames()).toEqual(['Overview', 'Attendance', 'Leave', 'Work', 'Record']);
    expect(page()).not.toMatch(/salary/i);
    expect(me.hr.salary, 'the pay is on the stored record all along').not.toBeNull();
  });

  it('shows a team lead the records of the people who report to her, and only those', async () => {
    await openApp('/hr/people', 'u_sneha');
    const table = await screen.findByRole('table');
    expect(screen.getByRole('radiogroup', { name: 'Status' })).toBeInTheDocument();
    const anjali = rowOf(table, 'Anjali Nair');
    expect(within(anjali).getByText('Full time')).toBeInTheDocument();
    expect(within(anjali).getByText(fmtDate(memberOf('u_anjali').joinedOn))).toBeInTheDocument();
    expect(within(anjali).getByText(/In since|Not in yet|Checked out|leave/)).toBeInTheDocument();
    const meera = rowOf(table, 'Meera Thomas');
    expect(within(meera).queryByText('Full time')).not.toBeInTheDocument();
    expect(within(meera).getAllByTitle('Not visible to your role')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Add a person' })).not.toBeInTheDocument();
    closeApp();

    await openApp('/hr/people/u_anjali?tab=record', 'u_sneha');
    expect(await screen.findByText(memberOf('u_anjali').hr.employeeCode)).toBeInTheDocument();
    expect(tabNames()).toEqual(['Overview', 'Attendance', 'Leave', 'Work', 'Record']);
    expect(page()).not.toMatch(/salary/i);
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    closeApp();

    await openApp('/hr/people/u_faris', 'u_sneha');
    await screen.findByRole('heading', { name: 'Faris Ali', level: 2 });
    expect(tabNames()).toEqual(['Overview', 'Work']);
  });

  it('shows HR every record but no pay, and the founder the pay too', async () => {
    await openApp('/hr/people/u_anjali?tab=record', 'u_divya');
    const m = memberOf('u_anjali');
    expect(await screen.findByText(m.hr.employeeCode)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByText('Offer letter.pdf')).toBeInTheDocument();
    expect(page()).not.toMatch(/salary/i);
    expect(currentView().members.every((x) => x.hr.salary === null)).toBe(true);
    closeApp();

    await openApp('/hr/people/u_anjali?tab=record', FOUNDER);
    expect(await screen.findByText('Monthly salary')).toBeInTheDocument();
    expect(screen.getByText('₹34,000')).toBeInTheDocument();
  });

  it('exports the list for HR without pay, and with it for the founder', async () => {
    let read = catchDownload();
    const first = await openApp('/hr/people', 'u_divya');
    await first.user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    let csv = await read();
    const active = tables().members.filter((m) => m.tenantId === SEED.reformTenantId && m.status === 'active').length;
    expect(csv.trim().split('\r\n')).toHaveLength(active + 1);
    expect(csv).toContain('Anjali Nair');
    expect(csv).toContain('Employee code');
    expect(csv).not.toMatch(/salary/i);
    expect(csv).not.toContain('34000');
    closeApp();
    vi.restoreAllMocks();

    read = catchDownload();
    const second = await openApp('/hr/people', FOUNDER);
    await second.user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    csv = await read();
    expect(csv).toContain('Monthly salary');
    expect(csv).toMatch(/Anjali Nair.*34000,INR/);
  });

  it('filters by team, role, status and search from the address, and keeps them there', async () => {
    const { user, url } = await openApp('/hr/people?team=design', FOUNDER);
    const table = await screen.findByRole('table');
    expect(rowOf(table, 'Meera Thomas')).toBeInTheDocument();
    expect(within(table).queryByText('Rahul Das')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Team: Design/ })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Left/ }));
    await waitFor(() => expect(url()).toContain('status=deactivated'));
    const left = await screen.findByRole('table');
    expect(within(left).getByText('Sharon Elias')).toBeInTheDocument();
    expect(within(rowOf(left, 'Sharon Elias')).getAllByText(fmtDate(memberOf('u_sharon').leftOn!)).length).toBeGreaterThan(0);
    closeApp();

    await openApp('/hr/people?team=Sales&role=role_sales&q=akhil', FOUNDER);
    const sales = await screen.findByRole('table');
    expect(within(sales).getAllByRole('row')).toHaveLength(2);
    expect(within(sales).getByText('Akhil Ramesh')).toBeInTheDocument();
    closeApp();

    await openApp('/hr/people?q=zzzz', FOUNDER);
    expect(await screen.findByText('Nobody matches these filters')).toBeInTheDocument();
  });
});

describe('seats that are not ordinary', () => {
  it('reads an invited person as invited, with what to do if they lost the link', async () => {
    await openApp('/hr/people?status=invited', 'u_divya');
    const table = await screen.findByRole('table');
    const basil = memberOf('u_basil');
    expect(within(rowOf(table, 'Basil Navas')).getByText('Has not signed in yet')).toBeInTheDocument();
    expect(within(rowOf(table, 'Basil Navas')).getByText(fmtDate(basil.joinedOn))).toBeInTheDocument();
    closeApp();

    await openApp('/hr/people/u_basil?tab=record', 'u_divya');
    expect(await screen.findByText('Invited, has not signed in yet')).toBeInTheDocument();
    expect(screen.getByText(/The invitation is accepted the first time Basil signs in with basil@reformmedia.example/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy sign-in link' })).toBeInTheDocument();
    // Nothing was filled in for him yet, and the page says so instead of drawing blanks.
    expect(screen.getAllByText('Not on record').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('No documents on this record')).toBeInTheDocument();
  });

  it('reads someone who left as left on their last day, with attendance that stops there', async () => {
    const sharon = memberOf('u_sharon');
    await openApp(`/hr/people/u_sharon?tab=attendance&month=${sharon.leftOn!.slice(0, 7)}`, 'u_divya');
    expect(await screen.findByText(`Left on ${fmtDate(sharon.leftOn!)}`)).toBeInTheDocument();
    expect(screen.getByText(`Sharon Elias’s last day was ${fmtDate(sharon.leftOn!)}. The days after that are not counted.`)).toBeInTheDocument();
    const after = screen.getAllByRole('button', { name: /: After the last day$/ });
    expect(after.length).toBeGreaterThan(5);
    expect(screen.queryByRole('button', { name: /: Absent/ })).toBe(null);
    closeApp();

    // The month after: nothing is counted at all.
    await openApp('/hr/people/u_sharon?tab=attendance', 'u_divya');
    expect(await screen.findByText(`Sharon Elias left on ${fmtDate(sharon.leftOn!)}, so nothing in this month is counted.`)).toBeInTheDocument();
    expect(screen.getByText('of 0 employed')).toBeInTheDocument();
  });

  it('counts someone who joined this month from their first day: attendance, and a share of the year’s leave', async () => {
    const neha = memberOf('u_neha');
    expect(neha.joinedOn.slice(0, 7)).toBe(TODAY.slice(0, 7));
    await openApp('/hr/people/u_neha?tab=attendance&month=2026-11', 'u_divya');
    expect(await screen.findByText(`Neha Balan joins on ${fmtDate(neha.joinedOn)}, so nothing in this month is counted.`)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /: Before joining$/ })).toHaveLength(30);
    closeApp();

    await openApp('/hr/people/u_neha?tab=leave', 'u_divya');
    const table = await screen.findByRole('table', { name: /Leave balances/ });
    // Twelve days a year, joined in the last month of it: one day.
    const casual = leaveBalances(currentView(), 'u_neha').find((b) => b.typeId === 'lt_casual')!;
    expect(casual.entitled).toBe(1);
    const cells = within(rowOf(table, 'Casual leave')).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent(/^1$/);
    expect(screen.getByText(new RegExp(`Joined on ${fmtDate(neha.joinedOn)}, so this year’s allowance is a share`))).toBeInTheDocument();
  });
});

describe('adding a person', () => {
  it('offers HR every role but the owner’s, and creates an invited seat', async () => {
    const { user, url } = await openApp('/hr/people', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    const role = within(dialog).getByLabelText(/^Role/) as HTMLSelectElement;
    const offered = [...role.options].map((o) => o.textContent);
    const ownerRole = tables().roles.find((r) => r.id === 'role_founder')!;
    expect(offered).toContain('Team lead');
    expect(offered).not.toContain(ownerRole.name);
    expect(within(dialog).getByText('Only an owner can make someone an owner, so that role is not offered.')).toBeInTheDocument();

    // Nothing is sent until the form is complete.
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByText('Enter the person’s name.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose a role.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Full name/), 'Riya Thampi');
    await user.type(within(dialog).getByLabelText(/Work email/), 'riya.thampi@reformmedia.example');
    await user.selectOptions(role, 'role_creative');
    await user.type(within(dialog).getByLabelText(/Job title/), 'Illustrator');
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    await waitFor(() => expect(tables().users.some((u) => u.email === 'riya.thampi@reformmedia.example')).toBe(true));
    const added = tables().users.find((u) => u.email === 'riya.thampi@reformmedia.example')!;
    const seat = memberOf(added.id);
    expect(seat).toMatchObject({ status: 'invited', roleId: 'role_creative', title: 'Illustrator', joinedOn: TODAY, shiftId: 'sh_day' });
    expect(seat.hr.salary).toBeNull();
    await waitFor(() => expect(url()).toBe(`/hr/people/${added.id}`));
    expect(await screen.findByText('Invited, has not signed in yet')).toBeInTheDocument();
  });

  it('refuses HR an owner seat even when the form is bypassed, and says who is already here', async () => {
    const { user } = await openApp('/hr/people', 'u_divya');
    await screen.findByRole('table');
    await expect(invitePerson({ name: 'Riya Thampi', email: 'riya.thampi@reformmedia.example', roleId: 'role_founder', title: 'Partner', joinedOn: TODAY })).rejects.toThrow('Only an owner can make someone an owner.');
    expect(tables().users.some((u) => u.email === 'riya.thampi@reformmedia.example')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Add a person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    await user.type(within(dialog).getByLabelText(/Full name/), 'Anjali Nair');
    await user.type(within(dialog).getByLabelText(/Work email/), 'anjali@reformmedia.example');
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), 'role_creative');
    await user.type(within(dialog).getByLabelText(/Job title/), 'Designer');
    const seats = tables().members.length;
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await screen.findByText('Anjali Nair is already in this workspace.')).toBeInTheDocument();
    expect(tables().members).toHaveLength(seats);
    expect(screen.getByRole('dialog', { name: 'Add a person' })).toBeInTheDocument();
  });

  it('lets the founder make someone an owner', async () => {
    const { user } = await openApp('/hr/people', FOUNDER);
    await user.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    const ownerRole = tables().roles.find((r) => r.id === 'role_founder')!;
    const role = within(dialog).getByLabelText(/^Role/) as HTMLSelectElement;
    expect([...role.options].map((o) => o.textContent)).toContain(ownerRole.name);
  });
});

describe('changing a seat', () => {
  it('lets a designer keep her own contact details up to date, and nothing else', async () => {
    const { user } = await openApp('/hr/people/u_anjali?tab=record', 'u_anjali');
    await user.click(await screen.findByRole('button', { name: 'Update my details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Update my details' });
    expect(within(dialog).queryByLabelText(/Job title/)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/salary/i)).not.toBeInTheDocument();
    const address = within(dialog).getByLabelText('Address');
    await user.clear(address);
    await user.type(address, 'Chevayur, Kozhikode');
    const before = memberOf('u_anjali');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(memberOf('u_anjali').hr.address).toBe('Chevayur, Kozhikode'));
    const after = memberOf('u_anjali');
    expect(after.hr.salary).toEqual(before.hr.salary);
    expect(after.hr.phone).toBe(before.hr.phone);
    expect(after.title).toBe(before.title);
    expect(await screen.findByText('Chevayur, Kozhikode')).toBeInTheDocument();
  });

  it('lets HR edit a record without touching the pay she cannot see', async () => {
    const { user } = await openApp('/hr/people/u_anjali', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Anjali Nair’s record' });
    expect(within(dialog).queryByLabelText(/salary/i)).not.toBeInTheDocument();
    const title = within(dialog).getByLabelText(/Job title/);
    await user.clear(title);
    await user.type(title, 'Senior designer');
    await user.selectOptions(within(dialog).getByLabelText('Employment'), 'part_time');
    const paid = memberOf('u_anjali').hr.salary;
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(memberOf('u_anjali').title).toBe('Senior designer'));
    expect(memberOf('u_anjali').hr.employment).toBe('part_time');
    expect(memberOf('u_anjali').hr.salary).toEqual(paid);
    expect(paid).not.toBeNull();
  });

  it('lets the founder set pay, which HR still does not see', async () => {
    const { user } = await openApp('/hr/people/u_anjali?tab=record', FOUNDER);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Anjali Nair’s record' });
    const pay = within(dialog).getByLabelText(/Monthly salary/);
    await user.clear(pay);
    await user.type(pay, '36500');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(memberOf('u_anjali').hr.salary).toEqual({ amount: 36500, currency: 'INR' }));
    expect(await screen.findByText('₹36,500')).toBeInTheDocument();
  });

  it('changes a role for the founder, keeps the last owner an owner, and does not offer it to HR', async () => {
    const { user } = await openApp('/hr/people/u_anjali', FOUNDER);
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Change role' }));
    let dialog = await screen.findByRole('dialog', { name: 'Change Anjali Nair’s role' });
    await user.selectOptions(within(dialog).getByLabelText('Role'), 'role_team_lead');
    await user.click(within(dialog).getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(memberOf('u_anjali').roleId).toBe('role_team_lead'));
    closeApp();

    const own = await openApp(`/hr/people/${FOUNDER}`, FOUNDER);
    await own.user.click(await screen.findByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Deactivate' })).not.toBeInTheDocument();
    await own.user.click(await screen.findByRole('menuitem', { name: 'Change role' }));
    dialog = await screen.findByRole('dialog', { name: /Change .* role/ });
    await own.user.selectOptions(within(dialog).getByLabelText('Role'), 'role_creative');
    expect(await within(dialog).findByText('The workspace needs at least one owner. Make someone else an owner first.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Change role' })).toBeDisabled();
    expect(memberOf(FOUNDER).roleId).toBe('role_founder');
    closeApp();

    const hr = await openApp('/hr/people/u_anjali', 'u_divya');
    await hr.user.click(await screen.findByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Deactivate' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Change role' })).not.toBeInTheDocument();
  });

  it('adds a document link to a record and takes it off again', async () => {
    const { user } = await openApp('/hr/people/u_liya?tab=record', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a document to Liya Joseph’s record' });
    await user.type(within(dialog).getByLabelText(/Name/), 'Degree certificate.pdf');
    await user.type(within(dialog).getByLabelText(/Link/), 'files.example.com/x.pdf');
    await user.click(within(dialog).getByRole('button', { name: 'Add document' }));
    expect(await within(dialog).findByText('Paste the full link, starting with https://')).toBeInTheDocument();
    const link = within(dialog).getByLabelText(/Link/);
    await user.clear(link);
    await user.type(link, 'https://files.example.com/hr/liya/degree.pdf');
    await user.click(within(dialog).getByRole('button', { name: 'Add document' }));
    await waitFor(() => expect(memberOf('u_liya').hr.documents.map((d) => d.name)).toContain('Degree certificate.pdf'));
    expect(await screen.findByRole('link', { name: /Degree certificate.pdf/ })).toHaveAttribute('href', 'https://files.example.com/hr/liya/degree.pdf');

    await user.click(screen.getByRole('button', { name: 'Remove Degree certificate.pdf' }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(memberOf('u_liya').hr.documents.map((d) => d.name)).not.toContain('Degree certificate.pdf'));
  });

  it('deactivates someone with open work: says what they hold, hands it over, and nothing is left with them', async () => {
    const { user } = await openApp('/hr/people/u_liya', 'u_divya');
    await screen.findByRole('heading', { name: 'Liya Joseph', level: 2 });
    const held = openWorkFor('u_liya')!;
    expect(held.steps, 'the sample data gives Liya open work').toBeGreaterThan(0);
    const stepsOf = (id: string) => tables().tasks.reduce((n, t) => n + (t.cancelledAt || t.completedAt ? 0 : t.steps.filter((s) => s.userId === id && !s.doneAt).length), 0);
    const snehaBefore = stepsOf('u_sneha');

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Liya Joseph' });
    expect(within(dialog).getByText('Liya still holds work')).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`${held.steps} open task step`))).toBeInTheDocument();
    // Her manager is offered as the one who takes over.
    expect(within(dialog).getByRole('combobox', { name: /Who takes over/ })).toHaveTextContent('Sneha Krishnan');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    const done = await screen.findByRole('dialog', { name: 'Liya Joseph is deactivated' });
    expect(within(done).getByText('Moved to Sneha Krishnan')).toBeInTheDocument();
    expect(within(done).getByText(new RegExp(`${held.steps} open task step`))).toBeInTheDocument();
    expect(memberOf('u_liya')).toMatchObject({ status: 'deactivated', leftOn: TODAY });
    expect(stepsOf('u_liya')).toBe(0);
    expect(stepsOf('u_sneha')).toBe(snehaBefore + held.steps);
    expect(tables().leads.some((l) => l.ownerId === 'u_liya' && !l.archivedAt && tables().leadStages.find((s) => s.id === l.stageId)?.type === 'open')).toBe(false);

    await user.click(within(done).getByRole('button', { name: 'Done' }));
    expect(await screen.findByText(`Left on ${fmtDate(TODAY)}`)).toBeInTheDocument();

    // And back again.
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reactivate' }));
    await user.click(await screen.findByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(memberOf('u_liya')).toMatchObject({ status: 'active', leftOn: null }));
  });
});
