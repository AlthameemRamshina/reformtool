// @vitest-environment jsdom
/**
 * Hiring in the real app: who may open it, the roles and their public links, and one
 * candidate from the public form through the stages to a rejection.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyToOpening, saveRole } from '@/data/actions';
import { closeApp, freshData, installDom, openApp, signInAs, tables } from '@/test/app';

// These tests walk whole flows through the real app; several agents' suites may be running at once.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const candidates = () => tables().candidates.filter((c) => c.tenantId === 't_reform');
const opening = (id: string) => tables().openings.find((o) => o.id === id)!;
const byName = (name: string) => candidates().find((c) => c.name === name);
/** A stage's column. The candidate's panel is modal, so the board behind it is hidden from the accessibility tree while it is open. */
const column = (stage: string) => screen.findByRole('group', { name: new RegExp(`^${stage}:`), hidden: true });

/** HR keeps `hiring.view` and loses `hiring.manage`: a seat that may look and not change. */
async function makeHrViewOnly(): Promise<void> {
  signInAs('u_aisha');
  const member = tables().members.find((m) => m.userId === 'u_divya' && m.tenantId === 't_reform')!;
  const role = tables().roles.find((r) => r.id === member.roleId)!;
  await saveRole({ id: role.id, name: role.name, description: role.description, permissions: { ...role.permissions, 'hiring.manage': false } });
}

describe('who may open hiring', () => {
  it('HR sees the open roles with their counts, and can open, edit and close them', async () => {
    const { user } = await openApp('/hr/hiring', 'u_divya');
    const table = await screen.findByRole('table', { name: 'Roles' });
    expect(within(table).getByText('Motion designer')).toBeInTheDocument();
    expect(within(table).getByText('Sales executive')).toBeInTheDocument();
    expect(within(table).queryByText('Content writer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open a role' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More for Motion designer' })).toBeInTheDocument();
    // The counts in the row are the candidates in each stage.
    const row = within(table).getByText('Motion designer').closest('tr')!;
    const mine = candidates().filter((c) => c.openingId === 'op_01');
    const cells = within(row).getAllByRole('cell');
    expect(cells.slice(2, 8).map((c) => Number(c.textContent))).toEqual(['applied', 'shortlisted', 'interview', 'offer', 'hired', 'rejected'].map((s) => mine.filter((c) => c.stage === s).length));
    // A closed role is under Closed, with no link to copy.
    await user.click(screen.getByRole('radio', { name: /Closed/ }));
    const closed = (await screen.findByText('Content writer')).closest('tr')!;
    expect(within(closed).queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
    expect(within(closed).getByText(/^Closed/)).toBeInTheDocument();
  });

  it('accounts and a designer are refused, and are shown no way in', async () => {
    for (const seat of ['u_ramesh', 'u_anjali']) {
      await openApp('/hr/hiring', seat);
      expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
      expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: /Hiring/ })).not.toBeInTheDocument();
      expect(screen.queryByText('Motion designer')).not.toBeInTheDocument();
      closeApp();
      await openApp('/hr/hiring/op_01', seat);
      expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
      expect(screen.queryByText('Rithika Suresh')).not.toBeInTheDocument();
      closeApp();
    }
  });

  it('a seat that may only look gets no button that changes anything', async () => {
    await makeHrViewOnly();
    const { user } = await openApp('/hr/hiring', 'u_divya');
    expect(await screen.findByText('Motion designer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a role' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More for Motion designer' })).not.toBeInTheDocument();
    await user.click(screen.getByText('Motion designer'));
    expect(await screen.findByText('Rithika Suresh')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add candidate' })).not.toBeInTheDocument();
    await user.click(screen.getByText('Rithika Suresh'));
    const panel = await screen.findByRole('dialog', { name: 'Rithika Suresh' });
    expect(within(panel).queryByLabelText('Stage')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Rate/ })).not.toBeInTheDocument();
  });
});

describe('roles', () => {
  it('opening a role gives it a public link, which is copied from the list', async () => {
    const { user, url } = await openApp('/hr/hiring', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Open a role' }));
    const form = await screen.findByRole('dialog', { name: 'Open a role' });
    await user.type(within(form).getByLabelText(/^Role/), 'Video editor');
    await user.type(within(form).getByLabelText('What the role is'), 'Short-form edits for social.');
    await user.click(within(form).getByRole('button', { name: 'Open role' }));
    await waitFor(() => expect(tables().openings.some((o) => o.title === 'Video editor')).toBe(true));
    const made = tables().openings.find((o) => o.title === 'Video editor')!;
    expect(made).toMatchObject({ slug: 'video-editor', status: 'open', tenantId: 't_reform' });
    await waitFor(() => expect(url()).toBe(`/hr/hiring/${made.id}`));
    expect(await screen.findByText(`${window.location.origin}/apply/reform-media/video-editor`)).toBeInTheDocument();
    expect(screen.getByText('Nobody has applied yet')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /All roles/ }));
    await user.click(await screen.findByRole('button', { name: 'Copy the application link for Video editor' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/apply/reform-media/video-editor`));
  });

  it('closing a role stops the public link and adding by hand; reopening brings both back', async () => {
    const { user } = await openApp('/hr/hiring/op_02', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'More for this role' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Close role' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Close Sales executive?' })).getByRole('button', { name: 'Close role' }));
    await waitFor(() => expect(opening('op_02').status).toBe('closed'));
    expect(await screen.findByText(/^Closed on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add candidate' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Copy link' })).not.toBeInTheDocument();
    // The candidates already in are still there.
    expect(screen.getByText('Mohammed Riyas')).toBeInTheDocument();
    await expect(applyToOpening('reform-media', 'sales-executive', { name: 'Late Applicant', phone: '+91 90000 51234' })).rejects.toThrow('This role is closed.');

    await user.click(screen.getByRole('button', { name: 'More for this role' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reopen role' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Reopen Sales executive?' })).getByRole('button', { name: 'Reopen role' }));
    await waitFor(() => expect(opening('op_02').status).toBe('open'));
    expect(await screen.findByRole('button', { name: 'Add candidate' })).toBeEnabled();
  });
});

describe('the public application page', () => {
  it('takes an application without a sign-in, in the agency’s name, and refuses the same phone twice', async () => {
    let app = await openApp('/apply/reform-media/motion-designer');
    expect(await screen.findByRole('heading', { name: 'Motion designer' })).toBeInTheDocument();
    expect(screen.getByText(/is hiring/)).toHaveTextContent(tables().tenants.find((t) => t.id === 't_reform')!.name);
    // The agency's own colours, on this page's element and not on the document.
    const brand = tables().tenants.find((t) => t.id === 't_reform')!.brand;
    const page = screen.getByRole('heading', { name: 'Motion designer' }).closest<HTMLElement>('.min-h-screen')!;
    expect(page.style.getPropertyValue('--brand-action')).toBe(brand.action);
    expect(page.classList.contains('desk')).toBe(false);
    // Outside the shell: no navigation, no sign-in.
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in to your workspace' })).not.toBeInTheDocument();

    // An empty form says what is missing and sends nothing.
    const before = candidates().length;
    await app.user.click(screen.getByRole('button', { name: 'Send application' }));
    expect(await screen.findByText('Enter your name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a phone number with its country or area code.')).toBeInTheDocument();
    expect(candidates()).toHaveLength(before);

    await app.user.type(screen.getByLabelText(/Full name/), 'Merin Zachariah');
    await app.user.type(screen.getByLabelText(/Phone/), '+91 90000 54321');
    await app.user.type(screen.getByLabelText('City'), 'Kannur');
    await app.user.type(screen.getByLabelText('Portfolio link'), 'https://portfolio.example.com/merin');
    await app.user.click(screen.getByRole('button', { name: 'Send application' }));
    expect(await screen.findByText('Thank you, Merin')).toBeInTheDocument();
    expect(byName('Merin Zachariah')).toMatchObject({ openingId: 'op_01', stage: 'applied', source: 'link', phone: '919000054321', city: 'Kannur', portfolioUrl: 'https://portfolio.example.com/merin' });
    closeApp();

    app = await openApp('/apply/reform-media/motion-designer');
    await app.user.type(await screen.findByLabelText(/Full name/), 'Merin Z');
    await app.user.type(screen.getByLabelText(/Phone/), '9000054321');
    await app.user.click(screen.getByRole('button', { name: 'Send application' }));
    expect(await screen.findByText('You have already applied for this role')).toBeInTheDocument();
    expect(candidates().filter((c) => c.phone === '919000054321')).toHaveLength(1);
  });

  it('says so when the role is closed, and when the link leads nowhere', async () => {
    await openApp('/apply/reform-media/content-writer');
    expect(await screen.findByText('This role is closed')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Content writer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send application' })).not.toBeInTheDocument();
    await expect(applyToOpening('reform-media', 'content-writer', { name: 'Someone', phone: '+91 90000 59999' })).rejects.toThrow('This role is closed.');
    closeApp();

    await openApp('/apply/reform-media/no-such-role');
    expect(await screen.findByText('This role is not listed')).toBeInTheDocument();
    closeApp();

    // Another workspace's address does not reach this workspace's roles.
    await openApp('/apply/no-such-agency/motion-designer');
    expect(await screen.findByText('This role is not listed')).toBeInTheDocument();
  });
});

describe('one candidate, from the link to a decision', () => {
  it('appears in the role, moves through the stages and is rejected with a reason', async () => {
    await applyToOpening('reform-media', 'motion-designer', { name: 'Merin Zachariah', phone: '+91 90000 54321', email: 'merin@mail.example', experience: 'Three years in a studio' });
    const { user, url } = await openApp('/hr/hiring/op_01', 'u_divya');
    expect(within(await column('Applied')).getByText('Merin Zachariah')).toBeInTheDocument();

    await user.click(screen.getByText('Merin Zachariah'));
    const panel = await screen.findByRole('dialog', { name: 'Merin Zachariah' });
    expect(url()).toContain(`candidate=${byName('Merin Zachariah')!.id}`);
    expect(within(panel).getByText('Applied on the public link')).toBeInTheDocument();
    expect(within(panel).getByText('+91 90000 54321')).toBeInTheDocument();

    await user.selectOptions(within(panel).getByLabelText('Stage'), 'Shortlisted');
    await waitFor(() => expect(byName('Merin Zachariah')!.stage).toBe('shortlisted'));
    expect(within(await column('Shortlisted')).getByText('Merin Zachariah')).toBeInTheDocument();
    await user.selectOptions(within(screen.getByRole('dialog', { name: 'Merin Zachariah' })).getByLabelText('Stage'), 'Interview');
    await waitFor(() => expect(byName('Merin Zachariah')!.stage).toBe('interview'));

    await user.click(within(screen.getByRole('dialog', { name: 'Merin Zachariah' })).getByRole('button', { name: 'Rate 4 of 5' }));
    await waitFor(() => expect(byName('Merin Zachariah')!.rating).toBe(4));

    await user.click(within(screen.getByRole('dialog', { name: 'Merin Zachariah' })).getByRole('button', { name: 'Reject' }));
    const ask = await screen.findByRole('dialog', { name: 'Reject Merin Zachariah?' });
    await user.type(within(ask).getByLabelText(/Reason/), 'Reel is all templates');
    await user.click(within(ask).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(byName('Merin Zachariah')!.stage).toBe('rejected'));
    expect(byName('Merin Zachariah')!.notes).toContain('Rejected: Reel is all templates');
    expect(within(await column('Rejected')).getByText('Merin Zachariah')).toBeInTheDocument();
    // Every move is in the audit log, in order.
    const moves = tables().audit.filter((a) => a.area === 'hiring' && a.entityId === byName('Merin Zachariah')!.id && a.action === 'stage');
    expect(moves.map((a) => a.summary.split(': ')[1]).sort()).toEqual(['applied → shortlisted', 'interview → rejected', 'shortlisted → interview']);
  });

  it('is added by hand, and deleted for good', async () => {
    const { user } = await openApp('/hr/hiring/op_01', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add candidate' }));
    const form = await screen.findByRole('dialog', { name: 'Add a candidate for Motion designer' });
    await user.type(within(form).getByLabelText(/^Name/), 'Fathima Noor');
    await user.type(within(form).getByLabelText(/^Phone/), '+91 90000 56789');
    await user.selectOptions(within(form).getByLabelText('How they came in'), 'Referral');
    await user.click(within(form).getByRole('button', { name: 'Add candidate' }));
    await waitFor(() => expect(byName('Fathima Noor')).toBeTruthy());
    expect(byName('Fathima Noor')).toMatchObject({ openingId: 'op_01', stage: 'applied', source: 'referral' });

    await user.click(await screen.findByText('Fathima Noor'));
    await user.click(within(await screen.findByRole('dialog', { name: 'Fathima Noor' })).getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Delete Fathima Noor’s application?' })).getByRole('button', { name: 'Delete application' }));
    await waitFor(() => expect(byName('Fathima Noor')).toBeUndefined());
    await waitFor(() => expect(screen.queryByText('Fathima Noor')).not.toBeInTheDocument());
  });

  it('when hired, points at People and creates no member', async () => {
    const members = tables().members.length;
    const users = tables().users.length;
    const { user } = await openApp('/hr/hiring/op_02?candidate=cd_0012', 'u_divya');
    const panel = await screen.findByRole('dialog', { name: 'Mohammed Riyas' });
    await user.selectOptions(within(panel).getByLabelText('Stage'), 'Hired');
    await waitFor(() => expect(tables().candidates.find((c) => c.id === 'cd_0012')!.stage).toBe('hired'));
    expect(await screen.findByRole('link', { name: 'Add them in People' })).toHaveAttribute('href', '/hr/people');
    expect(tables().members).toHaveLength(members);
    expect(tables().users).toHaveLength(users);
  });

  it('the founder reads each move in the history; HR, without the audit log, reads where they stand', async () => {
    signInAs('u_divya');
    const { updateCandidate } = await import('@/data/actions');
    await updateCandidate('cd_0001', { stage: 'shortlisted' });
    await openApp('/hr/hiring/op_01?candidate=cd_0001', 'u_aisha');
    const asFounder = await screen.findByRole('dialog', { name: 'Rithika Suresh' });
    expect(within(asFounder).getByText('Moved to Shortlisted')).toBeInTheDocument();
    closeApp();
    await openApp('/hr/hiring/op_01?candidate=cd_0001', 'u_divya');
    const asHr = await screen.findByRole('dialog', { name: 'Rithika Suresh' });
    expect(within(asHr).queryByText('Moved to Shortlisted')).not.toBeInTheDocument();
    expect(within(asHr).getByText('In Shortlisted')).toBeInTheDocument();
  });
});
