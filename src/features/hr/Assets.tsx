/**
 * /hr/assets — what the company owns, who has each thing, what it cost and where its bill is.
 *
 * Kept by whoever manages people (`people.manage`); nobody else is handed the list. A bill is
 * a link to the file where it is kept, as every other file in the workspace is.
 */
import { useMemo, useState } from 'react';
import { Download, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useAct, useView } from '@/data';
import { ASSET_STATUS, removeAsset, saveAsset } from '@/data/actions';
import type { Asset, ISODate } from '@/domain/types';
import { fmtDate } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { matches, sortBy, uniq } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Button, Card, Combobox, confirm, DateInput, Dialog, EmptyState, Field, IconButton, Input, MoneyInput, NoAccess, PageHeader, Pill, SearchInput, Select, Spacer, StatStrip, Table, TBody, Td, Textarea, Th, THead, Toolbar, Tr, useSort, Who, type ComboOption, type PillTone } from '@/ui';
import { exportCsv, peopleOptions } from './common';

const STATUS_TONE: Record<Asset['status'], PillTone> = { in_use: 'ok', in_store: 'neutral', repair: 'warn', retired: 'neutral' };
const STATUSES = Object.keys(ASSET_STATUS) as Array<Asset['status']>;

export function Assets() {
  const v = useView();
  const q = useQuery();
  const [editing, setEditing] = useState<Asset | 'new' | null>(null);
  const text = q.get('q');
  const status = q.get('status');
  const holder = q.get('holder');
  const all = v.assets;
  const rows = useMemo(
    () => all.filter((a) => (!text || matches(a.name, text) || matches(a.tag, text) || matches(a.category, text) || matches(a.vendor, text)) && (!status || a.status === status) && (!holder || (holder === 'none' ? a.holderId == null : a.holderId === holder))),
    [all, text, status, holder],
  );
  const cols = useMemo(
    () => ({
      name: (a: Asset) => a.name,
      holder: (a: Asset) => (a.holderId ? v.name(a.holderId) : null),
      status: (a: Asset) => STATUSES.indexOf(a.status),
      bought: (a: Asset) => a.purchasedOn,
      amount: (a: Asset) => a.amount,
    }),
    [v],
  );
  const { sorted, sort, onSort } = useSort(rows, cols, { key: 'name', dir: 'asc' });
  const holders = useMemo<ComboOption[]>(() => {
    const ids = uniq(all.map((a) => a.holderId).filter((id): id is string => !!id));
    const named = sortBy(ids, (id) => v.name(id)).map((id): ComboOption => ({ value: id, label: v.name(id), sub: v.member(id)?.title, tone: v.user(id)?.tone, avatar: true }));
    return all.some((a) => !a.holderId) ? [...named, { value: 'none', label: 'Nobody', sub: 'In the office’s keeping' }] : named;
  }, [all, v]);

  if (!v.can('people.manage')) {
    return (
      <>
        <PageHeader title="Assets" />
        <NoAccess what="the assets list" body="Assets are kept by whoever manages people." />
      </>
    );
  }

  const base = v.tenant.baseCurrency;
  const live = all.filter((a) => a.status !== 'retired');
  const value = live.filter((a) => a.currency === base).reduce((n, a) => n + a.amount, 0);
  const noBill = live.filter((a) => !a.billUrl).length;
  const th = (key: string) => ({ sortKey: key, sort, onSort });
  const download = () =>
    exportCsv(
      'assets',
      sorted.map((a) => ({ Asset: a.name, Category: a.category, 'Serial or tag': a.tag, 'Held by': a.holderId ? v.name(a.holderId) : '', Since: a.heldSince ?? '', Status: ASSET_STATUS[a.status], 'Bought on': a.purchasedOn ?? '', Amount: a.amount || '', Currency: a.currency, Vendor: a.vendor, Bill: a.billUrl ?? '', Note: a.note })),
      ['Asset', 'Category', 'Serial or tag', 'Held by', 'Since', 'Status', 'Bought on', 'Amount', 'Currency', 'Vendor', 'Bill', 'Note'],
    );

  return (
    <>
      <PageHeader
        title="Assets"
        sub="What the company owns, who has it, and its bill"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
            Add asset
          </Button>
        }
      />
      <Toolbar>
        <SearchInput value={text} onChange={(x) => q.set({ q: x })} placeholder="Search name, tag or vendor" />
        <Combobox variant="chip" label="Held by" options={holders} value={holder || null} onChange={(x) => q.set({ holder: x })} clearable searchable />
        <Combobox variant="chip" label="Status" options={STATUSES.map((s) => ({ value: s, label: ASSET_STATUS[s] }))} value={status || null} onChange={(x) => q.set({ status: x })} clearable />
        <Spacer />
        {v.can('data.export') ? <IconButton icon={Download} label="Download the assets as a spreadsheet" size="sm" onClick={download} disabled={rows.length === 0} /> : null}
      </Toolbar>

      {all.length ? (
        <StatStrip
          items={[
            { label: 'Assets', value: live.length, sub: all.length > live.length ? `${all.length - live.length} more retired` : 'in use or in store' },
            { label: 'With people', value: live.filter((a) => a.holderId).length, sub: `${new Set(live.map((a) => a.holderId).filter(Boolean)).size} people hold something` },
            { label: 'With nobody', value: live.filter((a) => !a.holderId).length, sub: 'in the office’s keeping' },
            { label: 'What they cost', value: fmtMoney(value, base), sub: noBill ? `${noBill} with no bill linked` : 'every bill is linked', tone: noBill ? 'warn' : undefined },
          ]}
        />
      ) : null}

      <Card pad={false} aria-label="Assets">
        {all.length === 0 ? (
          <EmptyState
            title="No assets yet"
            body="Add each thing the company owns: a laptop, a camera, a licence. Say who has it, what it cost, and link its bill."
            action={
              <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                Add the first asset
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState compact title="No asset matches these filters" body="Take a filter off to see the rest." />
        ) : (
          <Table aria-label="Assets">
            <THead>
              <tr>
                <Th {...th('name')}>Asset</Th>
                <Th width={230} {...th('holder')}>
                  Held by
                </Th>
                <Th width={150} {...th('status')}>
                  Status
                </Th>
                <Th width={190} {...th('bought')}>
                  Bought
                </Th>
                <Th width={130} align="right" {...th('amount')}>
                  Amount
                </Th>
                <Th width={90}>Bill</Th>
              </tr>
            </THead>
            <TBody>
              {sorted.map((a) => (
                <Tr key={a.id} onClick={() => setEditing(a)} data-asset={a.name}>
                  <Td>
                    <span className="block truncate font-medium">{a.name}</span>
                    <span className="block truncate text-xs text-ink3">{[a.category, a.tag].filter(Boolean).join(' · ') || 'No category or tag'}</span>
                  </Td>
                  <Td>{a.holderId ? <Who size="sm" name={v.name(a.holderId)} tone={v.user(a.holderId)?.tone} sub={a.heldSince ? `since ${fmtDate(a.heldSince)}` : v.member(a.holderId)?.title} /> : <span className="text-ink3">Nobody · in the office</span>}</Td>
                  <Td>
                    <Pill tone={STATUS_TONE[a.status]}>{ASSET_STATUS[a.status]}</Pill>
                  </Td>
                  <Td>
                    <span className="block truncate">{a.purchasedOn ? fmtDate(a.purchasedOn) : <span className="text-ink3">Not known</span>}</span>
                    {a.vendor ? <span className="block truncate text-xs text-ink3">{a.vendor}</span> : null}
                  </Td>
                  <Td num align="right">
                    {a.amount ? fmtMoney(a.amount, a.currency) : <span className="text-ink3">—</span>}
                  </Td>
                  <Td>
                    {a.billUrl ? (
                      <a href={a.billUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline" aria-label={`Open the bill for ${a.name}`}>
                        Open
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-ink3">None</span>
                    )}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <Dialog open={editing != null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'Add an asset' : 'Asset'} size="md">
        {editing != null ? <AssetForm key={editing === 'new' ? 'new' : editing.id} asset={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      </Dialog>
    </>
  );
}

function AssetForm({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [name, setName] = useState(asset?.name ?? '');
  const [category, setCategory] = useState(asset?.category ?? '');
  const [tag, setTag] = useState(asset?.tag ?? '');
  const [holderId, setHolderId] = useState<string | null>(asset?.holderId ?? null);
  const [heldSince, setHeldSince] = useState<ISODate | ''>(asset?.heldSince ?? '');
  const [status, setStatus] = useState<Asset['status']>(asset?.status ?? 'in_store');
  const [purchasedOn, setPurchasedOn] = useState<ISODate | ''>(asset?.purchasedOn ?? '');
  const [amount, setAmount] = useState<number | null>(asset?.amount || null);
  const [vendor, setVendor] = useState(asset?.vendor ?? '');
  const [billUrl, setBillUrl] = useState(asset?.billUrl ?? '');
  const [note, setNote] = useState(asset?.note ?? '');
  const [tried, setTried] = useState(false);
  const currency = asset?.currency ?? v.tenant.baseCurrency;
  const categories = useMemo(() => sortBy(uniq(v.assets.map((a) => a.category).filter(Boolean)), (c) => c.toLowerCase()), [v]);
  const people = useMemo(() => {
    const list = peopleOptions(v);
    // Someone who has left may still be on record as holding it.
    return asset?.holderId && !list.some((o) => o.value === asset.holderId) ? [...list, { value: asset.holderId, label: v.name(asset.holderId), sub: 'Has left' }] : list;
  }, [v, asset]);
  const badLink = billUrl.trim() !== '' && !/^https?:\/\//i.test(billUrl.trim());

  // Giving it to someone means it is in use; taking it back puts it in store. Repair and retired are chosen, not guessed.
  const give = (id: string | null) => {
    setHolderId(id);
    if (status === 'in_use' || status === 'in_store') setStatus(id ? 'in_use' : 'in_store');
    if (!id) setHeldSince('');
    else if (id !== asset?.holderId) setHeldSince(v.today);
  };
  const save = async () => {
    setTried(true);
    if (!name.trim() || badLink) return;
    const done = await run(() => saveAsset({ id: asset?.id, name, category, tag, holderId, heldSince: heldSince || null, status, purchasedOn: purchasedOn || null, amount, vendor, billUrl: billUrl.trim() || null, note }), asset ? 'Asset saved' : 'Asset added');
    if (done) onClose();
  };
  const remove = async () => {
    if (!asset) return;
    if (!(await confirm({ title: `Remove ${asset.name} from the list?`, body: 'For something added by mistake. If it was sold or scrapped, set it to Retired instead, so its bill stays on record.', confirmLabel: 'Remove', danger: true }))) return;
    if (await run(() => removeAsset(asset.id), 'Asset removed')) onClose();
  };

  return (
    <form
      className="flex flex-col gap-3.5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="What it is" required error={tried && !name.trim() ? 'Say what the asset is.' : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="MacBook Air 13, Sony A7 IV, Adobe licence" autoFocus={!asset} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category" hint={categories.length ? `In use: ${categories.slice(0, 4).join(', ')}` : 'Laptop, Camera, Software'}>
          <Input value={category} onChange={(e) => setCategory(e.target.value)} list="asset-categories" />
        </Field>
        <Field label="Serial number or tag">
          <Input value={tag} onChange={(e) => setTag(e.target.value)} />
        </Field>
      </div>
      <datalist id="asset-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Who has it" hint="The person who answers for it">
          <Combobox value={holderId} onChange={give} options={people} clearable searchable placeholder="Nobody: in the office’s keeping" />
        </Field>
        <Field label="Since">
          <DateInput value={heldSince} onChange={setHeldSince} max={v.today} disabled={!holderId} clearable />
        </Field>
      </div>
      <Field label="Status">
        <Select value={status} onChange={setStatus} options={STATUSES.map((s) => ({ value: s, label: ASSET_STATUS[s] }))} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Bought on">
          <DateInput value={purchasedOn} onChange={setPurchasedOn} max={v.today} clearable />
        </Field>
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} currency={currency} />
        </Field>
      </div>
      <Field label="Bought from">
        <Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="The shop or the vendor" />
      </Field>
      <Field label="Link to the bill" hint="Paste the link to the bill where it is kept (Drive, for one). The file stays there; this keeps the way to it." error={tried && badLink ? 'Paste the full link, starting with https://' : undefined}>
        <Input value={billUrl} onChange={(e) => setBillUrl(e.target.value)} placeholder="https://" inputMode="url" />
      </Field>
      <Field label="Note">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Warranty until, what came with it, its condition" />
      </Field>
      <div className="mt-1 flex items-center gap-2">
        {asset ? (
          <Button variant="ghost" icon={Trash2} onClick={remove} disabled={run.pending}>
            Remove
          </Button>
        ) : null}
        <span className="flex-1" />
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="dark" loading={run.pending}>
          {asset ? 'Save' : 'Add asset'}
        </Button>
      </div>
    </form>
  );
}
