/**
 * PR tracker → Media list: the journalists the desk pitches to, and when each was last
 * pitched (read from the features that name them, not stored).
 *
 * Anyone with `pr.view` sees who writes where. Email, phone and notes are the PR desk's
 * working details: they are shown only with `pr.edit`, which is also what adding, editing
 * and archiving need.
 *
 * In the address: q (search), beat, pitched (recent | stale | never), show (archived).
 */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, BookUser, Ellipsis, Pencil } from 'lucide-react';
import { useAct, useView } from '@/data';
import { archiveMediaContact } from '@/data/actions';
import type { MediaContact } from '@/domain/types';
import { addDays, fmtDate, fmtRelative } from '@/lib/dates';
import { cn, fmtPhone, matches, normalizePhone, sortBy, uniq } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, Card, Combobox, EmptyState, IconButton, linkClass, Menu, SearchInput, Segmented, Spacer, Table, TBody, Td, Th, THead, Toolbar, Tr, useSort, type ComboOption } from '@/ui';
import { ExportButton } from './common';
import { ContactDialog } from './PrDialogs';
import { lastPitched, mediaCsv } from './prLib';

/** A contact not pitched for this many days has gone quiet. */
const STALE_DAYS = 30;

const PITCHED_OPTIONS: ComboOption[] = [
  { value: 'recent', label: `In the last ${STALE_DAYS} days` },
  { value: 'stale', label: `More than ${STALE_DAYS} days ago` },
  { value: 'never', label: 'Never' },
];

export function MediaList({ adding, onAddingChange }: { adding: boolean; onAddingChange: (open: boolean) => void }) {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const details = v.can('pr.edit');
  const [editing, setEditing] = useState<MediaContact | null>(null);

  const search = q.get('q');
  const beat = q.get('beat');
  const pitchedFilter = q.get('pitched');
  const archived = q.get('show') === 'archived';

  const pitched = useMemo(() => lastPitched(v), [v]);
  const cutoff = addDays(v.today, -STALE_DAYS);
  const active = v.mediaContacts.filter((c) => !c.archivedAt);
  const gone = v.mediaContacts.filter((c) => c.archivedAt);

  const rows = (archived ? gone : active).filter((c) => {
    if (beat && c.beat !== beat) return false;
    const on = pitched.get(c.id);
    if (pitchedFilter === 'never' && on) return false;
    if (pitchedFilter === 'recent' && !(on && on >= cutoff)) return false;
    if (pitchedFilter === 'stale' && !(on && on < cutoff)) return false;
    if (!search) return true;
    return matches(c.outlet, search) || matches(c.name, search) || matches(c.beat, search) || (details && (matches(c.email, search) || matches(c.phone, search) || matches(c.notes, search)));
  });
  const { sorted, sort, onSort } = useSort(rows, { outlet: (c) => c.outlet, name: (c) => c.name, beat: (c) => c.beat, pitched: (c) => pitched.get(c.id) ?? null }, { key: 'outlet', dir: 'asc' });

  const beats = useMemo<ComboOption[]>(() => sortBy(uniq(v.mediaContacts.map((c) => c.beat).filter(Boolean)), (b) => b).map((b) => ({ value: b, label: b })), [v.mediaContacts]);
  const filtersOn = !!(search || beat || pitchedFilter);

  const setArchived = (c: MediaContact, on: boolean) => run(() => archiveMediaContact(c.id, on), on ? `${c.name} archived` : `${c.name} is back on the list`);

  return (
    <>
      <Toolbar>
        <Segmented
          aria-label="Contacts"
          size="sm"
          value={archived ? 'archived' : 'active'}
          onChange={(s) => q.set({ show: s === 'archived' ? 'archived' : null })}
          options={[
            { value: 'active', label: 'On the list', count: active.length },
            { value: 'archived', label: 'Archived', count: gone.length },
          ]}
        />
        <SearchInput value={search} onChange={(s) => q.set({ q: s })} placeholder={details ? 'Search name, publication, email' : 'Search name or publication'} aria-label="Search the media list" className="w-[260px]" />
        <Combobox variant="chip" label="Beat" value={beat || null} onChange={(b) => q.set({ beat: b })} options={beats} clearable searchable />
        <Combobox variant="chip" label="Last pitched" value={pitchedFilter || null} onChange={(p) => q.set({ pitched: p })} options={PITCHED_OPTIONS} clearable />
        {filtersOn ? (
          <Button size="sm" variant="ghost" onClick={() => q.set({ q: null, beat: null, pitched: null })}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
        {details ? null : <span className="text-sm text-ink3">Emails and phone numbers are kept by the PR desk.</span>}
        <SaveViewButton suggestedName="Media list" />
        <ExportButton filename={`media-list-${v.today}`} rows={() => mediaCsv(v, sorted, pitched, details)} noun="contact" />
      </Toolbar>

      {sorted.length === 0 ? (
        <Card>
          <EmptyState
            icon={BookUser}
            title={filtersOn ? 'No contact matches these filters' : archived ? 'Nobody is archived' : 'The media list is empty'}
            body={filtersOn ? 'Take a filter off, or clear the search.' : archived ? 'A contact you archive is kept here and can be brought back.' : details ? 'Add the journalists you pitch to. Features that name them show here as their last pitch.' : 'The PR desk has not added anyone yet.'}
            action={filtersOn ? <Button onClick={() => q.set({ q: null, beat: null, pitched: null })}>Clear filters</Button> : null}
          />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label="Media list">
            <THead>
              <tr>
                <Th sortKey="outlet" sort={sort} onSort={onSort} width={details ? 190 : undefined}>
                  Publication
                </Th>
                <Th sortKey="name" sort={sort} onSort={onSort} width={details ? 170 : undefined}>
                  Journalist
                </Th>
                <Th sortKey="beat" sort={sort} onSort={onSort} width={150}>
                  Beat
                </Th>
                {details ? (
                  <>
                    <Th width={220}>Email</Th>
                    <Th width={150}>Phone</Th>
                  </>
                ) : null}
                <Th sortKey="pitched" sort={sort} onSort={onSort} width={150}>
                  Last pitched
                </Th>
                {details ? <Th>Notes</Th> : null}
                {details ? <Th width={52} aria-label="More" /> : null}
              </tr>
            </THead>
            <TBody>
              {sorted.map((c) => {
                const on = pitched.get(c.id);
                const phone = normalizePhone(c.phone);
                return (
                  <Tr key={c.id} onClick={details ? () => setEditing(c) : undefined}>
                    <Td className="font-semibold">{c.outlet}</Td>
                    <Td>{c.name}</Td>
                    <Td>{c.beat || <span className="text-ink3">Not set</span>}</Td>
                    {details ? (
                      <>
                        <Td>
                          {c.email ? (
                            <a href={`mailto:${c.email}`} className={cn(linkClass(), 'truncate')}>
                              {c.email}
                            </a>
                          ) : (
                            <span className="text-ink3">None</span>
                          )}
                        </Td>
                        <Td num>
                          {c.phone ? (
                            <a href={`tel:+${phone}`} className={linkClass()}>
                              {fmtPhone(phone)}
                            </a>
                          ) : (
                            <span className="text-ink3">None</span>
                          )}
                        </Td>
                      </>
                    ) : null}
                    <Td>
                      {on ? (
                        <span title={fmtDate(on)} className={on < cutoff ? 'text-ink2' : undefined}>
                          {fmtRelative(on, v.today)}
                        </span>
                      ) : (
                        <span className="text-ink3">Never</span>
                      )}
                    </Td>
                    {details ? <Td>{c.notes || <span className="text-ink3">No notes</span>}</Td> : null}
                    {details ? (
                      <Td align="right">
                        <Menu
                          trigger={<IconButton icon={Ellipsis} label={`More for ${c.name}`} variant="ghost" size="xs" />}
                          items={[
                            { label: 'Edit', icon: Pencil, onSelect: () => setEditing(c) },
                            c.archivedAt ? { label: 'Bring back', icon: ArchiveRestore, onSelect: () => void setArchived(c, false) } : { label: 'Archive', icon: Archive, onSelect: () => void setArchived(c, true) },
                          ]}
                        />
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}

      <ContactDialog
        open={adding || !!editing}
        onOpenChange={(o) => {
          if (o) return;
          setEditing(null);
          onAddingChange(false);
        }}
        contact={editing}
      />
    </>
  );
}
