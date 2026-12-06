/**
 * Sample data for the whole workspace: two tenants, built from nothing but a date and a
 * moment. `buildSeed` is pure and deterministic; the same arguments give the same rows.
 *
 * Everything is anchored on `today`: "this month" is the month `today` falls in, with two
 * months of history behind it. Every row carries `sample: true`.
 *
 * This is the invented demo sample the tests run against. The app itself starts from
 * Reform Media's own workspace (`../reform`) unless it is built with `VITE_SAMPLE=demo`.
 */
import type { ISODate, TS } from '@/lib/dates';
import type { Tables } from '@/domain/types';
import { seedAcross } from './across';
import { seedClients } from './clients';
import { seedConfig } from './config';
import { seedHr } from './hr';
import { emptyTables, Kit } from './kit';
import { seedLeads } from './leads';
import { seedMoney } from './money';
import { seedPeople } from './people';
import { seedReports } from './reports';
import { SECOND_TENANT_ID, seedSecond } from './second';
import { seedWork } from './work';

export const SEED = {
  reformTenantId: 't_reform',
  secondTenantId: SECOND_TENANT_ID,
  /** Reform Media's founder. */
  ownerUserId: 'u_aisha',
  /** Runs the platform; a member of neither tenant. */
  platformAdminUserId: 'u_platform',
  /** A freelance motion designer with a seat in both tenants. */
  bothTenantsUserId: 'u_amal',
  /** The second tenant's owner. */
  secondOwnerUserId: 'u2_layla',
} as const;

export { SITUATIONS, cid as seedClientId } from './clients';

export function buildSeed(today: ISODate, now: TS): Tables {
  const tables = emptyTables();
  const k = new Kit(tables, SEED.reformTenantId, 'Asia/Kolkata', today, now);
  seedConfig(k);
  seedPeople(k);
  seedClients(k);
  seedWork(k);
  seedReports(k);
  seedLeads(k);
  seedMoney(k);
  seedHr(k);
  seedAcross(k);
  seedSecond(tables, now);
  return tables;
}
