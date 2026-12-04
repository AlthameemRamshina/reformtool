/**
 * /clients/plans — every plan side by side for one month: a row per client, a column per
 * board, what was planned and what is delivered in each cell.
 *
 * Each row is that client's `clientMonth`, split by board, so a row's cells add up to its
 * total and the totals add up to the foot of the table. A click opens the client's
 * Deliverables for the same month.
 */
import { useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAct, useView } from '@/data';
import { createMonthForAll } from '@/data/actions';
import { clientMonth, type ClientMonth } from '@/data/select';
import { addBooks, emptyBook, paceOf, type MonthBook } from '@/domain/months';
import type { Board, Client, ID } from '@/domain/types';
import { addMonths, fmtMonth, isMonthKey, plural } from '@/lib/dates';
import { matches, sortBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, Card, Combobox, Dot, EmptyState, MonthPicker, PageHeader, Pill, SearchInput, Spacer, StatStrip, Table, TBody, Td, Th, THead, Toolbar, Tr, Who, type ComboOption, type PillTone } from '@/ui';
import { boardBooks, coverOf, type Cover } from './month';
import { PacePill } from './parts';

interface PlanRow {
  client: Client;
  m: ClientMonth;
  cover: Cover;
  byBoard: Map<ID, MonthBook>;
  /** Why the row is not an ordinary month, in a word or two. Empty for a fully covered month with a plan. */
  mark: { label: string; tone: PillTone } | null;
}

function markOf(client: Client, m: ClientMonth, cover: Cover, hasPlanLater: boolean): PlanRow['mark'] {
  if (cover.reason === 'lapsed') return { label: cover.tag, tone: 'bad' };
  if (cover.reason === 'paused') return { label: cover.tag, tone: 'warn' };
  if (client.status === 'onboarding') return { label: cover.reason === 'before' ? 'Onboarding: before the retainer' : 'Onboarding', tone: 'info' };
  if (cover.kind !== 'full') return { label: cover.tag, tone: cover.reason === 'ended' ? 'neutral' : 'info' };
  if (!m.version) return { label: hasPlanLater ? 'Plan starts later' : 'No plan', tone: 'warn' };
  return null;
}

function Cell({ book }: { book: MonthBook | undefined }) {
  if (!book || book.planned === 0) return <span className="text-ink3">—</span>;
  const owed = book.planned - book.dropped;
  return (
    <span className="num">
      <b className="font-semibold">{book.delivered}</b>
      <span className="text-ink3"> / {owed}</span>
      {book.notCreated ? <span className="block text-xs text-ink3">{book.notCreated} not created</span> : book.dropped ? <span className="block text-xs text-ink3">{book.dropped} dropped</span> : null}
    </span>
  );
}

export function Plans() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const navigate = useNavigate();
  const monthParam = q.get('month');
  const month = isMonthKey(monthParam) ? monthParam : v.month;
  const manager = q.get('manager');
  const managerId = manager === 'me' ? v.me : manager;
  const search = q.get('q').trim();

  const all = useMemo<PlanRow[]>(() => {
    const out: PlanRow[] = [];
    for (const client of v.clients) {
      if (client.archivedAt) continue;
      const versions = v.planVersions.filter((p) => p.clientId === client.id);
      const m = clientMonth(v, client.id, month);
      if (!m) continue;
      // A client belongs on this page for a month if it has a plan at all, or plan work in the month.
      if (versions.length === 0 && m.book.planned === 0) continue;
      // Long gone, with nothing in the month: not a plan to look at.
      if (client.status === 'ended' && m.book.planned === 0) continue;
      const cover = coverOf(v, client.id, month, m);
      out.push({ client, m, cover, byBoard: boardBooks(v, m), mark: markOf(client, m, cover, versions.some((p) => p.effectiveMonth > month)) });
    }
    return sortBy(out, (r) => (r.m.book.planned > 0 ? 0 : 1), (r) => r.client.name.toLowerCase());
  }, [v, month]);

  const rows = useMemo(() => all.filter((r) => (!managerId || r.client.accountManagerId === managerId) && (!search || matches(r.client.name, search))), [all, managerId, search]);

  const boards = useMemo<Board[]>(() => {
    const used = new Set(rows.flatMap((r) => [...r.byBoard.keys()]));
    return v.boards.filter((b) => used.has(b.id));
  }, [rows, v]);
  const totals = useMemo(() => {
    const byBoard = new Map<ID, MonthBook>();
    let book = emptyBook();
    for (const r of rows) {
      book = addBooks(book, r.m.book);
      for (const [id, b] of r.byBoard) byBoard.set(id, addBooks(byBoard.get(id) ?? emptyBook(), b));
    }
    return { byBoard, book, pace: paceOf(book, month, v.today) };
  }, [rows, month, v.today]);

  const managers = useMemo<ComboOption[]>(() => {
    const ids = new Set(all.map((r) => r.client.accountManagerId).filter((id): id is string => id != null));
    const people: ComboOption[] = [...ids].map((id) => ({ value: id, label: v.name(id), tone: v.user(id)?.tone, avatar: true })).sort((a, b) => a.label.localeCompare(b.label));
    return ids.has(v.me) ? [{ value: 'me', label: 'Me', sub: 'Clients I manage' }, ...people.filter((p) => p.value !== v.me)] : people;
  }, [all, v]);

  const marked = rows.filter((r) => r.mark).length;
  const mayRunAll = v.scope('plans.edit') === 'all' && month === v.month && totals.book.notCreated > 0;
  const createAll = () => run(() => createMonthForAll(month), `${fmtMonth(month)}’s missing tasks were created`);
  const owed = totals.book.planned - totals.book.dropped;

  return (
    <>
      <PageHeader
        title="Deliverable plans"
        sub={`Clients · every plan for ${fmtMonth(month)}`}
        actions={
          mayRunAll ? (
            <Button variant="dark" icon={Sparkles} onClick={createAll} loading={run.pending}>
              Create {plural(totals.book.notCreated, 'missing task')}
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <MonthPicker value={month} onChange={(next) => q.set({ month: next === v.month ? null : next })} max={addMonths(v.month, 12)} />
        <SearchInput value={q.get('q')} onChange={(x) => q.set({ q: x })} placeholder="Search clients" aria-label="Search clients" />
        {managers.length > 1 ? <Combobox variant="chip" label="Account manager" value={manager || null} onChange={(x) => q.set({ manager: x })} options={managers} clearable /> : null}
        <Spacer />
        <SaveViewButton suggestedName={`Plans · ${fmtMonth(month)}`} />
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState
          title={all.length === 0 ? `No client has a plan for ${fmtMonth(month)}` : 'No plans match these filters'}
          body={all.length === 0 ? 'A plan is set on a client’s Plan tab. Each month’s tasks are created from it.' : 'Take a filter off to see more.'}
          action={
            all.length > 0 ? (
              <Button variant="outline" onClick={() => q.clear(['month'])}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <StatStrip
            items={[
              { label: 'Clients with a plan', value: rows.filter((r) => r.m.book.planned > 0).length, sub: marked ? `${marked} not an ordinary month` : `of ${plural(rows.length, 'client')}` },
              { label: 'Planned', value: <span data-testid="plans-planned">{totals.book.planned}</span>, sub: totals.book.dropped ? `${totals.book.dropped} dropped since` : `across ${plural(boards.length, 'board')}` },
              { label: 'Delivered', value: <span data-testid="plans-delivered">{totals.book.delivered}</span>, sub: `of ${owed} still owed` },
              { label: 'In progress', value: totals.book.inProgress },
              { label: 'Not started', value: totals.book.notStarted, sub: totals.book.notCreated ? `${totals.book.notCreated} not created` : undefined, tone: totals.book.notCreated && month === v.month ? 'warn' : undefined },
            ]}
          />
          <Card pad={false}>
            <div className="overflow-x-auto">
              <Table aria-label={`Plans for ${fmtMonth(month)}`} fixed={false} className="min-w-full">
                <THead>
                  <tr>
                    <Th width={250}>Client</Th>
                    {boards.map((b) => (
                      <Th key={b.id} align="right">
                        <span className="inline-flex items-center gap-1.5">
                          <Dot color={b.color} />
                          {b.name}
                        </span>
                      </Th>
                    ))}
                    <Th align="right" width={96}>
                      Total
                    </Th>
                    <Th width={110}>Pace</Th>
                  </tr>
                </THead>
                <TBody>
                  {rows.map((r) => {
                    const total = r.m.book;
                    return (
                      <Tr key={r.client.id} aria-label={r.client.name} onClick={() => navigate(`/clients/${r.client.id}?tab=deliverables${month === v.month ? '' : `&month=${month}`}`)}>
                        <Td>
                          <Who
                            name={r.client.name}
                            tone={r.client.tone}
                            shape="square"
                            sub={
                              r.mark ? (
                                <Pill tone={r.mark.tone} className="mt-0.5">
                                  {r.mark.label}
                                </Pill>
                              ) : (
                                (v.person(r.client.accountManagerId)?.name ?? 'No account manager')
                              )
                            }
                          />
                        </Td>
                        {boards.map((b) => (
                          <Td key={b.id} align="right">
                            <Cell book={r.byBoard.get(b.id)} />
                          </Td>
                        ))}
                        <Td align="right">
                          {total.planned > 0 ? (
                            <span className="num">
                              <b className="font-semibold">{total.delivered}</b>
                              <span className="text-ink3"> / {total.planned - total.dropped}</span>
                            </span>
                          ) : (
                            <span className="text-ink3">Nothing owed</span>
                          )}
                        </Td>
                        <Td>
                          <PacePill pace={r.m.pace} />
                        </Td>
                      </Tr>
                    );
                  })}
                  <tr className="bg-[#fbfafb]">
                    <Td>
                      <b className="font-semibold">All {plural(rows.length, 'client')}</b>
                    </Td>
                    {boards.map((b) => (
                      <Td key={b.id} align="right">
                        <Cell book={totals.byBoard.get(b.id)} />
                      </Td>
                    ))}
                    <Td align="right">
                      <span className="num" data-testid="plans-total">
                        <b className="font-semibold">{totals.book.delivered}</b>
                        <span className="text-ink3"> / {owed}</span>
                      </span>
                    </Td>
                    <Td>
                      <PacePill pace={totals.pace} />
                    </Td>
                  </tr>
                </TBody>
              </Table>
            </div>
            <div className="flex h-11 items-center border-t border-line2 px-[18px] text-xs text-ink3">Each cell is delivered / owed for the month. Dropped work is no longer owed. A row opens that client’s deliverables for {fmtMonth(month)}.</div>
          </Card>
        </>
      )}
    </>
  );
}
