/**
 * The audit log: who changed what, and when. Read-only; newest first.
 * Every filter lives in the address, so a filtered log can be sent as a link.
 */
import { useMemo } from 'react';
import { ArrowRight, Download } from 'lucide-react';
import { useView, type View } from '@/data';
import { PERMISSIONS, permissionDef, type PermissionKey } from '@/domain/permissions';
import type { AuditEntry } from '@/domain/types';
import { dateOfTs, fmtDate, isISODate, plural } from '@/lib/dates';
import { downloadCSV, matches, toCSV } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { Button, Card, Combobox, DateInput, Dialog, DL, EmptyState, LinkButton, PageHeader, Pagination, Pill, SearchInput, Spacer, Table, TBody, Td, Th, THead, Toolbar, Tr, Who } from '@/ui';
import { Explain } from './common';

const PAGE = 50;

type PillTone = 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'pur' | 'sky' | 'yellow' | 'ink';

export const AREAS: Record<AuditEntry['area'], { label: string; tone: PillTone }> = {
  lead: { label: 'Leads', tone: 'info' },
  quotation: { label: 'Quotations', tone: 'info' },
  client: { label: 'Clients', tone: 'sky' },
  plan: { label: 'Plans', tone: 'sky' },
  approval: { label: 'Approvals', tone: 'sky' },
  task: { label: 'Tasks', tone: 'pur' },
  shoot: { label: 'Shoots', tone: 'pur' },
  invoice: { label: 'Invoices', tone: 'ok' },
  receipt: { label: 'Receipts', tone: 'ok' },
  expense: { label: 'Expenses', tone: 'ok' },
  attendance: { label: 'Attendance', tone: 'warn' },
  leave: { label: 'Leave', tone: 'warn' },
  people: { label: 'People', tone: 'warn' },
  hiring: { label: 'Hiring', tone: 'warn' },
  role: { label: 'Roles', tone: 'ink' },
  settings: { label: 'Settings', tone: 'ink' },
  view: { label: 'Saved views', tone: 'neutral' },
  auth: { label: 'Sign-in', tone: 'neutral' },
};

const SYSTEM = 'system';

/** Who did it, as the log names them: a member, the platform, or the system itself. */
function actorOf(v: View, e: AuditEntry): { key: string; name: string; member: boolean } {
  if (!e.actorId) return { key: SYSTEM, name: 'System', member: false };
  const p = v.person(e.actorId);
  return { key: e.actorId, name: p?.name ?? e.actorName ?? 'Someone who has left', member: !!p };
}

// ---------------------------------------------------------------- before and after

const words = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.]/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

function show(value: unknown): string {
  if (value === undefined) return 'Not set';
  if (value === null || value === '') return 'Empty';
  if (value === true) return 'On';
  if (value === false) return 'Off';
  if (Array.isArray(value)) return value.length ? value.map((x) => (typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x))).join(', ') : 'None';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function flatten(value: unknown, path: string[], out: Map<string, unknown>, depth = 0): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && depth < 4) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length) {
      for (const [k, x] of entries) flatten(x, [...path, k], out, depth + 1);
      return;
    }
  }
  out.set(path.join('\u0000'), value);
}

export interface Change {
  field: string;
  before: string;
  after: string;
}

/** What differs between an entry's before and after, one line per value that changed. */
export function changesOf(e: Pick<AuditEntry, 'before' | 'after'>): Change[] {
  if (e.before === undefined && e.after === undefined) return [];
  const a = new Map<string, unknown>();
  const b = new Map<string, unknown>();
  if (e.before !== undefined) flatten(e.before, [], a);
  if (e.after !== undefined) flatten(e.after, [], b);
  const out: Change[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key);
    const y = b.get(key);
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    const parts = key === '' ? [] : key.split('\u0000');
    const whole = parts.join('.');
    const field = whole in PERMISSIONS ? permissionDef(whole as PermissionKey).label : parts.length ? parts.map(words).join(' › ') : 'Value';
    const cap = (s: string) => (whole in PERMISSIONS && typeof s === 'string' && /^(none|own|team|all)$/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s);
    out.push({ field, before: e.before === undefined ? 'Not recorded' : cap(show(x)), after: e.after === undefined ? 'Not recorded' : cap(show(y)) });
  }
  return out;
}

function EntryDialog({ entry, onClose }: { entry: AuditEntry; onClose: () => void }) {
  const v = useView();
  const who = actorOf(v, entry);
  const changes = useMemo(() => changesOf(entry), [entry]);
  const recorded = entry.before !== undefined || entry.after !== undefined;
  const shown = changes.slice(0, 80);
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={entry.summary}
      footer={
        <Button variant="dark" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <DL
          cols={3}
          items={[
            { label: 'When', value: fmtStamp(entry.at, v.tz) + `, ${dateOfTs(entry.at, v.tz).slice(0, 4)}` },
            { label: 'Who', value: who.key === SYSTEM && entry.actorName && entry.actorName !== 'System' ? `System (${entry.actorName})` : who.name },
            { label: 'Area', value: `${AREAS[entry.area]?.label ?? entry.area} · ${words(entry.action).toLowerCase()}` },
          ]}
        />
        {recorded ? (
          shown.length ? (
            <div className="overflow-hidden rounded-pop border border-line">
              <Table aria-label="What changed">
                <THead>
                  <tr>
                    <Th width={220}>What</Th>
                    <Th>Before</Th>
                    <Th>After</Th>
                  </tr>
                </THead>
                <TBody>
                  {shown.map((c) => (
                    <Tr key={c.field}>
                      <Td wrap className="font-medium">
                        {c.field}
                      </Td>
                      <Td wrap className="text-ink2">
                        {c.before}
                      </Td>
                      <Td wrap>
                        <span className="inline-flex items-start gap-1.5">
                          <ArrowRight size={12} className="mt-[3px] flex-none text-ink3" />
                          {c.after}
                        </span>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              {changes.length > shown.length ? <div className="border-t border-line2 px-3 py-2 text-xs text-ink3">And {plural(changes.length - shown.length, 'more value')}.</div> : null}
            </div>
          ) : (
            <Explain>The values before and after were recorded, and are the same.</Explain>
          )
        ) : (
          <Explain>This entry records that it happened. No before and after values were kept for it.</Explain>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the page

export default function Audit() {
  const v = useView();
  const q = useQuery();
  const text = q.get('q');
  const area = q.get('area');
  const person = q.get('person');
  const from = isISODate(q.get('from')) ? q.get('from') : '';
  const to = isISODate(q.get('to')) ? q.get('to') : '';
  const filter = (patch: Record<string, string | null>) => q.set({ ...patch, page: null });

  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of v.audit) {
      const a = actorOf(v, e);
      if (!seen.has(a.key)) seen.set(a.key, a.name);
    }
    return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => (a.value === SYSTEM ? 1 : b.value === SYSTEM ? -1 : a.label.localeCompare(b.label)));
  }, [v]);
  const areas = useMemo(() => {
    const present = new Set(v.audit.map((e) => e.area));
    return (Object.keys(AREAS) as Array<AuditEntry['area']>).filter((a) => present.has(a) || a === area).map((a) => ({ value: a, label: AREAS[a].label }));
  }, [v.audit, area]);

  const rows = useMemo(
    () =>
      v.audit.filter((e) => {
        if (area && e.area !== area) return false;
        if (person && actorOf(v, e).key !== person) return false;
        if (from || to) {
          const day = dateOfTs(e.at, v.tz);
          if (from && day < from) return false;
          if (to && day > to) return false;
        }
        if (text && !matches(`${e.summary} ${e.actorName} ${AREAS[e.area]?.label ?? e.area} ${e.action}`, text)) return false;
        return true;
      }),
    [v, area, person, from, to, text],
  );

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number(q.get('page')) || 1));
  const slice = rows.slice((page - 1) * PAGE, page * PAGE);
  const entry = q.get('entry') ? v.audit.find((e) => e.id === q.get('entry')) : undefined;
  const filtered = !!(text || area || person || from || to);

  const exportCsv = () => {
    const csv = toCSV(
      rows.map((e) => {
        const day = dateOfTs(e.at, v.tz);
        return { Date: day, Time: fmtStamp(e.at, v.tz).split(', ').pop() ?? '', Who: actorOf(v, e).name, Area: AREAS[e.area]?.label ?? e.area, Action: e.action, What: e.summary, Changes: changesOf(e).map((c) => `${c.field}: ${c.before} -> ${c.after}`).join(' | ') };
      }),
      ['Date', 'Time', 'Who', 'Area', 'Action', 'What', 'Changes'],
    );
    downloadCSV(`audit-log-${v.today}`, csv);
  };

  return (
    <>
      <PageHeader
        title="Audit log"
        sub={filtered ? `${plural(rows.length, 'entry', 'entries')} of ${v.audit.length}` : plural(v.audit.length, 'entry', 'entries')}
        actions={
          v.can('data.export') ? (
            <Button icon={Download} disabled={!rows.length} onClick={exportCsv}>
              Export CSV
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput value={text} onChange={(value) => filter({ q: value })} placeholder="Search what happened" aria-label="Search the audit log" />
        <Combobox variant="chip" label="Area" clearable value={area || null} onChange={(a) => filter({ area: a })} options={areas} />
        <Combobox variant="chip" label="Who" clearable value={person || null} onChange={(p) => filter({ person: p })} options={people} />
        <DateInput variant="chip" label="From" clearable value={from} max={to || v.today} onChange={(d) => filter({ from: d })} today={v.today} />
        <DateInput variant="chip" label="To" clearable value={to} min={from || undefined} max={v.today} onChange={(d) => filter({ to: d })} today={v.today} />
        <Spacer />
        {filtered ? (
          <LinkButton tone="muted" onClick={() => q.clear()}>
            Clear filters
          </LinkButton>
        ) : null}
      </Toolbar>

      {rows.length ? (
        <Card pad={false}>
          <Table aria-label="Audit log">
            <THead>
              <tr>
                <Th width={170}>When</Th>
                <Th width={220}>Who</Th>
                <Th width={130}>Area</Th>
                <Th>What</Th>
                <Th width={130}>Values</Th>
              </tr>
            </THead>
            <TBody>
              {slice.map((e) => {
                const who = actorOf(v, e);
                const kept = e.before !== undefined || e.after !== undefined;
                return (
                  <Tr key={e.id} onClick={() => q.set({ entry: e.id }, { push: true })} selected={entry?.id === e.id}>
                    <Td num title={fmtDate(dateOfTs(e.at, v.tz))}>
                      {fmtStamp(e.at, v.tz, `${v.today}T12:00:00.000Z`)}
                    </Td>
                    <Td>{who.member ? <Who name={who.name} tone={v.user(who.key)?.tone} size="sm" /> : <span className="text-ink2">{who.key === SYSTEM && e.actorName && e.actorName !== 'System' ? `System (${e.actorName})` : who.name}</span>}</Td>
                    <Td>
                      <Pill tone={AREAS[e.area]?.tone ?? 'neutral'}>{AREAS[e.area]?.label ?? e.area}</Pill>
                    </Td>
                    <Td title={e.summary}>{e.summary}</Td>
                    <Td>{kept ? <span className="text-sm text-ink2">Before and after</span> : <span className="text-sm text-ink3">Not kept</span>}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={PAGE} total={rows.length} onPage={(p) => q.set({ page: p > 1 ? String(p) : null })} noun="entries" />
        </Card>
      ) : (
        <EmptyState
          title={filtered ? 'Nothing in the log matches these filters' : 'Nothing has been recorded yet'}
          body={filtered ? 'Take a filter off, or widen the dates.' : 'Changes to money, attendance, roles and settings are written here as they happen.'}
        />
      )}
      <Explain>The log cannot be edited or cleared. Open an entry to see the values before and after, where they were kept.</Explain>
      {entry ? <EntryDialog entry={entry} onClose={() => q.set({ entry: null })} /> : null}
    </>
  );
}
