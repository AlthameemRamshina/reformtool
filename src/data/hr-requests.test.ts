/**
 * Requests to correct attendance, and the assets list, in the data layer on the sample: who
 * may ask, who answers, what an answer does to the day, and who is handed what.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { RepoError, type ID, type ISODate, type Tables } from '@/domain/types';
import { addDays, dateOfTs, timeOfTs } from '@/lib/dates';
import * as A from './actions';
import { setNowForTests } from './clock';
import { buildSeed, SEED } from './seed';
import { resolveSession, setAuth } from './session';
import { initStore, store } from './store';
import { buildView, type View } from './view';

const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
const TODAY = '2026-12-02';
const REFORM = SEED.reformTenantId;
const OWNER = SEED.ownerUserId;
const HR = 'u_divya';
let pristine: Tables;

beforeEach(async () => {
  setNowForTests(NOW);
  pristine ??= buildSeed(TODAY, NOW);
  await initStore({ seed: () => ({ tables: structuredClone(pristine), seededFor: TODAY }), persist: false, fresh: true });
});

const t = () => store.getState().tables;
function signIn(userId: ID): View {
  setAuth({ userId, tenantId: REFORM, actingAs: null });
  const st = resolveSession(t());
  if (st.kind !== 'ok') throw new Error('not signed in');
  return buildView(t(), st.session, dateOfTs(NOW, st.session.tenant.timezone), store.getState().version);
}
async function refused(p: Promise<unknown>, code: RepoError['code']): Promise<RepoError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RepoError);
    expect((e as RepoError).code).toBe(code);
    return e as RepoError;
  }
  throw new Error(`expected a ${code} refusal, but it went through`);
}
const markOn = (userId: ID, date: ISODate) => t().attendance.find((a) => a.userId === userId && a.date === date);
/** A day in the last weeks that was a working day for this person and has a check-in. */
function workedDay(userId: ID): ISODate {
  for (let d = addDays(TODAY, -1); d > addDays(TODAY, -40); d = addDays(d, -1)) if (markOn(userId, d)) return d;
  throw new Error('no day with a check-in');
}
const notes = (userId: ID) => t().notifications.filter((n) => n.userId === userId);

describe('asking for a day to be corrected', () => {
  it('a person asks, whoever corrects attendance approves, and the day carries the times asked for with the old ones kept', async () => {
    signIn('u_anjali');
    const day = workedDay('u_anjali');
    const before = markOn('u_anjali', day)!;
    const told = notes(HR).length;
    const asked = await A.requestCorrection({ date: day, mode: 'office', inTime: '09:40', outTime: '19:15', reason: ' Forgot to check out after the shoot ' });
    expect(asked).toMatchObject({ userId: 'u_anjali', date: day, inTime: '09:40', outTime: '19:15', reason: 'Forgot to check out after the shoot', status: 'pending', decidedBy: null });
    // Nothing about the day has changed yet, and HR is told there is something to answer.
    expect(markOn('u_anjali', day)).toEqual(before);
    expect(notes(HR).slice(told).map((n) => n.link)).toEqual(['/hr/attendance?view=requests']);
    // One request waits per day.
    expect((await refused(A.requestCorrection({ date: day, mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'Again' }), 'conflict')).message).toContain('already asked');
    // She cannot answer it herself.
    await refused(A.decideCorrection(asked.id, 'approved'), 'forbidden');

    const hr = signIn(HR);
    expect(hr.corrections.map((r) => r.id)).toContain(asked.id);
    const done = await A.decideCorrection(asked.id, 'approved');
    expect(done).toMatchObject({ status: 'approved', decidedBy: HR });
    const after = markOn('u_anjali', day)!;
    expect([timeOfTs(after.in.at, 'Asia/Kolkata'), timeOfTs(after.out!.at, 'Asia/Kolkata')]).toEqual(['09:40', '19:15']);
    expect(after.regularised).toMatchObject({ by: HR, previousIn: before.in.at, previousOut: before.out?.at ?? null });
    expect(after.regularised!.reason).toContain('Forgot to check out after the shoot');
    expect(notes('u_anjali').at(-1)!.title).toContain('was corrected');
    // It is answered once.
    expect((await refused(A.decideCorrection(asked.id, 'declined', 'No'), 'validation')).message).toBe('This request is already approved.');
  });

  it('a day nobody marked can be asked for too, and declining takes a reason and leaves the day alone', async () => {
    signIn('u_anjali');
    // A working day with nothing on it: take one of hers and remove the mark as HR would.
    const day = workedDay('u_anjali');
    signIn(HR);
    await A.removeAttendance(markOn('u_anjali', day)!.id, 'Entered by mistake');
    signIn('u_anjali');
    const asked = await A.requestCorrection({ date: day, mode: 'home', inTime: '10:00', outTime: null, reason: 'Was working from home' });
    signIn(HR);
    expect((await refused(A.decideCorrection(asked.id, 'declined', ' '), 'validation')).message).toBe('Say why it is declined.');
    expect(await A.decideCorrection(asked.id, 'declined', 'Your lead says you were away')).toMatchObject({ status: 'declined', decisionNote: 'Your lead says you were away' });
    expect(markOn('u_anjali', day)).toBeUndefined();
    expect(notes('u_anjali').at(-1)).toMatchObject({ title: expect.stringContaining('was declined'), body: 'Your lead says you were away' });
  });

  it('refuses a day that has not come, a check-out before the check-in, and a request with no reason', async () => {
    signIn('u_anjali');
    const day = workedDay('u_anjali');
    await refused(A.requestCorrection({ date: addDays(TODAY, 1), mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'x' }), 'validation');
    expect((await refused(A.requestCorrection({ date: day, mode: 'office', inTime: '18:30', outTime: '09:30', reason: 'x' }), 'validation')).message).toBe('The check-out must be after the check-in.');
    expect((await refused(A.requestCorrection({ date: day, mode: 'office', inTime: '09:30', outTime: '18:30', reason: ' ' }), 'validation')).message).toBe('Say what happened on that day.');
    expect(t().corrections).toEqual([]);
  });

  it('only the person who asked takes a request back, and only while it waits', async () => {
    signIn('u_anjali');
    const asked = await A.requestCorrection({ date: workedDay('u_anjali'), mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'Wrong time' });
    signIn(HR);
    await refused(A.cancelCorrection(asked.id), 'forbidden');
    signIn('u_anjali');
    expect(await A.cancelCorrection(asked.id)).toMatchObject({ status: 'cancelled' });
    await refused(A.cancelCorrection(asked.id), 'validation');
    signIn(HR);
    await refused(A.decideCorrection(asked.id, 'approved'), 'validation');
  });

  it('nobody answers their own request but the owner, who has nobody above them', async () => {
    signIn(HR);
    const hers = await A.requestCorrection({ date: workedDay(HR), mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'Forgot' });
    expect((await refused(A.decideCorrection(hers.id, 'approved'), 'forbidden')).message).toBe('Someone else has to decide a correction to your own attendance.');
    signIn(OWNER);
    expect(await A.decideCorrection(hers.id, 'approved')).toMatchObject({ status: 'approved', decidedBy: OWNER });
  });

  it('a request is read by the person who made it and by whoever corrects attendance, and by nobody else', async () => {
    signIn('u_anjali');
    const asked = await A.requestCorrection({ date: workedDay('u_anjali'), mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'Wrong time' });
    expect(signIn('u_anjali').corrections.map((r) => r.id)).toEqual([asked.id]);
    expect(signIn('u_liya').corrections).toEqual([]);
    // Her lead sees her attendance but does not correct it.
    const lead = signIn('u_meera');
    expect(lead.can('attendance.manage')).toBe(false);
    expect(lead.corrections).toEqual([]);
    expect(signIn(HR).corrections.map((r) => r.id)).toEqual([asked.id]);
    expect(signIn(OWNER).corrections.map((r) => r.id)).toEqual([asked.id]);
  });
});

describe('assets', () => {
  it('whoever manages people keeps the list: who has each thing, what it cost, and its bill', async () => {
    signIn(HR);
    const made = await A.saveAsset({ name: ' MacBook Air 13 ', category: 'Laptop', tag: 'RM-LT-004', holderId: 'u_anjali', purchasedOn: '2026-08-14', amount: 94900, vendor: 'iPlanet', billUrl: 'https://drive.example/bill.pdf' });
    expect(made).toMatchObject({ name: 'MacBook Air 13', holderId: 'u_anjali', heldSince: TODAY, status: 'in_use', amount: 94900, currency: 'INR', billUrl: 'https://drive.example/bill.pdf', createdBy: HR });
    // Taken back, it is in store with nobody; given to someone else, it is theirs from today.
    expect(await A.saveAsset({ id: made.id, name: made.name, holderId: null })).toMatchObject({ holderId: null, heldSince: null, status: 'in_store', amount: 94900 });
    expect(await A.saveAsset({ id: made.id, name: made.name, holderId: 'u_liya' })).toMatchObject({ holderId: 'u_liya', heldSince: TODAY, status: 'in_use' });
    // A status that was said is kept when it changes hands.
    await A.saveAsset({ id: made.id, name: made.name, status: 'repair' });
    expect(await A.saveAsset({ id: made.id, name: made.name, holderId: 'u_anjali' })).toMatchObject({ holderId: 'u_anjali', status: 'repair' });
    expect(t().audit.filter((a) => a.entityId === made.id).map((a) => a.action)).toEqual(expect.arrayContaining(['asset_added', 'asset_edited']));

    await A.removeAsset(made.id);
    expect(t().assets).toEqual([]);
  });

  it('refuses what is not an asset: no name, a link that is not a link, someone who has left, an amount below zero', async () => {
    signIn(HR);
    expect((await refused(A.saveAsset({ name: ' ' }), 'validation')).message).toBe('Say what the asset is.');
    expect((await refused(A.saveAsset({ name: 'Camera', billUrl: 'drive/bill' }), 'validation')).message).toBe('The link to the bill starts with https://');
    await refused(A.saveAsset({ name: 'Camera', amount: -1 }), 'validation');
    const gone = t().members.find((m) => m.tenantId === REFORM && m.status === 'deactivated')!;
    await refused(A.saveAsset({ name: 'Camera', holderId: gone.userId }), 'validation');
    expect(t().assets).toEqual([]);
  });

  it('nobody else is handed the list or may change it, the holder included', async () => {
    signIn(HR);
    const made = await A.saveAsset({ name: 'Sony A7 IV', holderId: 'u_anjali', amount: 215000 });
    const hers = signIn('u_anjali');
    expect(hers.assets).toEqual([]);
    await refused(A.saveAsset({ id: made.id, name: 'Mine now' }), 'forbidden');
    await refused(A.removeAsset(made.id), 'forbidden');
    await refused(A.saveAsset({ name: 'A second one' }), 'forbidden');
    expect(signIn(OWNER).assets.map((a) => a.id)).toEqual([made.id]);
  });
});
