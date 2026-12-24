/**
 * Assets: what the company owns and who answers for each thing. Kept by whoever manages
 * people. A bill is a link to where the file is; nothing is uploaded here.
 */
import type { Asset, Currency, ID, ISODate } from '@/domain/types';
import { isISODate } from '@/lib/dates';
import { isWebLink } from '@/lib/util';
import { act, type UserCtx } from '../ctx';

export const ASSET_STATUS: Record<Asset['status'], string> = { in_use: 'In use', in_store: 'In store', repair: 'Being repaired', retired: 'Retired' };

export interface AssetInput {
  id?: ID;
  name: string;
  category?: string;
  tag?: string;
  holderId?: ID | null;
  heldSince?: ISODate | null;
  status?: Asset['status'];
  purchasedOn?: ISODate | null;
  amount?: number | null;
  currency?: Currency;
  vendor?: string;
  billUrl?: string | null;
  note?: string;
}

export const saveAsset = (input: AssetInput) =>
  act((c: UserCtx): Asset => {
    c.need('people.manage', 'Assets are kept by whoever manages people.');
    const before = input.id ? c.get('assets', input.id, 'asset') : null;
    const name = input.name.trim();
    if (!name) c.invalid('Say what the asset is.');
    const holderId = input.holderId === undefined ? (before?.holderId ?? null) : input.holderId;
    if (holderId && holderId !== before?.holderId) c.needPerson(holderId, 'person');
    const amount = input.amount === undefined ? (before?.amount ?? 0) : (input.amount ?? 0);
    if (!(amount >= 0)) c.invalid('The amount cannot be less than zero.');
    for (const d of [input.purchasedOn, input.heldSince]) if (d != null && !isISODate(d)) c.invalid('Choose the date from the calendar.');
    if (input.purchasedOn && input.purchasedOn > c.today) c.invalid('The purchase date cannot be in the future.');
    const billUrl = input.billUrl === undefined ? (before?.billUrl ?? null) : input.billUrl?.trim() || null;
    if (billUrl && !isWebLink(billUrl)) c.invalid('The link to the bill starts with https://');
    // Someone who has it is using it; something nobody has is in store. Repair and retired are said, not guessed.
    let status = input.status ?? before?.status ?? (holderId ? 'in_use' : 'in_store');
    if (input.status === undefined && before && holderId !== before.holderId && (status === 'in_use' || status === 'in_store')) status = holderId ? 'in_use' : 'in_store';
    const moved = holderId !== (before?.holderId ?? null);
    const fields = {
      name,
      category: (input.category ?? before?.category ?? '').trim(),
      tag: (input.tag ?? before?.tag ?? '').trim(),
      holderId,
      // A new holder has it from the day given, or from today.
      heldSince: !holderId ? null : input.heldSince !== undefined ? input.heldSince : moved ? c.today : (before?.heldSince ?? null),
      status,
      purchasedOn: input.purchasedOn === undefined ? (before?.purchasedOn ?? null) : input.purchasedOn,
      amount,
      currency: input.currency ?? before?.currency ?? c.tenant.baseCurrency,
      vendor: (input.vendor ?? before?.vendor ?? '').trim(),
      billUrl,
      note: (input.note ?? before?.note ?? '').trim(),
    };
    if (before) {
      const row = c.set('assets', before.id, fields);
      c.audit('people', row.id, 'asset_edited', moved ? `${name}: ${c.name(before.holderId)} → ${c.name(holderId)}` : `Edited the asset ${name}`, before, row);
      return row;
    }
    const row = c.add('assets', { ...fields, createdAt: c.now, createdBy: c.me });
    c.audit('people', row.id, 'asset_added', `Added the asset ${name}${holderId ? `, with ${c.name(holderId)}` : ''}`);
    return row;
  });

/** Take an asset off the list altogether: one added by mistake. Something that was sold or scrapped is retired instead, so its bill stays. */
export const removeAsset = (id: ID) =>
  act((c: UserCtx): void => {
    c.need('people.manage', 'Assets are kept by whoever manages people.');
    const row = c.get('assets', id, 'asset');
    c.del('assets', id);
    c.audit('people', id, 'asset_removed', `Removed the asset ${row.name}`, row);
  });
