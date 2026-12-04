/**
 * /hr/hiring — open roles, and each role's candidates.
 *
 *   /hr/hiring               the roles: team, counts by stage, the public link while open
 *   /hr/hiring/:openingId    one role's candidates as a board by stage
 *
 * Seeing either needs `hiring.view`; every change needs `hiring.manage`.
 */
import { useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Copy, Ellipsis, Lock, LockOpen, Pencil, Plus, UserSearch } from 'lucide-react';
import { useView } from '@/data';
import type { Opening } from '@/domain/types';
import { fmtDate, plural } from '@/lib/dates';
import { groupBy, sortBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Button, Card, EmptyState, IconButton, Menu, NoAccess, PageHeader, Pill, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/ui';
import { CANDIDATE_STAGE, CANDIDATE_STAGES, inPlay, stageCounts, teamOf } from './hiringLib';
import { HiringPipeline } from './HiringPipeline';
import { copyApplyLink, useOpeningStatus } from './openingActions';
import { OpeningDialog } from './OpeningDialog';

export default function Hiring() {
  const v = useView();
  if (!v.can('hiring.view')) {
    return (
      <>
        <PageHeader title="Hiring" />
        <NoAccess what="hiring" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<Openings />} />
      <Route path=":openingId" element={<HiringPipeline />} />
      <Route path="*" element={<Navigate to="/hr/hiring" replace />} />
    </Routes>
  );
}

type StatusFilter = 'open' | 'closed' | 'all';

function Openings() {
  const v = useView();
  const q = useQuery();
  const navigate = useNavigate();
  const manage = v.can('hiring.manage');
  const toggle = useOpeningStatus();
  const [dialog, setDialog] = useState<{ opening: Opening | null } | null>(null);

  const status: StatusFilter = q.get('status') === 'closed' ? 'closed' : q.get('status') === 'all' ? 'all' : 'open';
  const byOpening = groupBy(v.candidates, (c) => c.openingId);
  const rows = sortBy(
    v.openings.filter((o) => status === 'all' || o.status === status),
    (o) => (o.status === 'open' ? 0 : 1),
    { by: (o) => o.openedOn, desc: true },
  );
  const openCount = v.openings.filter((o) => o.status === 'open').length;
  const closedCount = v.openings.length - openCount;
  const openIds = new Set(v.openings.filter((o) => o.status === 'open').map((o) => o.id));
  const live = v.candidates.filter((c) => openIds.has(c.openingId) && inPlay(c)).length;

  return (
    <>
      <PageHeader
        title="Hiring"
        sub={`${plural(openCount, 'open role')} · ${plural(live, 'candidate')} in play`}
        actions={
          manage ? (
            <Button variant="primary" icon={Plus} onClick={() => setDialog({ opening: null })}>
              Open a role
            </Button>
          ) : null
        }
      />

      <Segmented
        aria-label="Roles"
        value={status}
        onChange={(s) => q.set({ status: s === 'open' ? null : s })}
        options={[
          { value: 'open', label: 'Open', count: openCount },
          { value: 'closed', label: 'Closed', count: closedCount },
          { value: 'all', label: 'All', count: v.openings.length },
        ]}
        className="self-start"
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={UserSearch}
            title={v.openings.length === 0 ? 'No roles have been opened yet' : status === 'open' ? 'No role is open right now' : 'No closed roles'}
            body={
              status === 'closed'
                ? 'A role you close is kept here with its candidates.'
                : manage
                  ? 'Open a role to get a public link people can apply on.'
                  : 'Roles appear here once someone who runs hiring opens one.'
            }
          />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label="Roles">
            <THead>
              <tr>
                <Th>Role</Th>
                <Th width={112}>Opened</Th>
                {CANDIDATE_STAGES.map((s) => (
                  <Th key={s} width={88} align="right">
                    {CANDIDATE_STAGE[s].label}
                  </Th>
                ))}
                <Th width={150}>Public link</Th>
                {manage ? <Th width={52} aria-label="More" /> : null}
              </tr>
            </THead>
            <TBody>
              {rows.map((o) => {
                const counts = stageCounts(byOpening.get(o.id) ?? []);
                return (
                  <Tr key={o.id} onClick={() => navigate(`/hr/hiring/${o.id}`)}>
                    <Td>
                      <div className="truncate font-semibold">{o.title}</div>
                      <div className="truncate text-xs text-ink3">{teamOf(v, o)}</div>
                    </Td>
                    <Td num>{fmtDate(o.openedOn)}</Td>
                    {CANDIDATE_STAGES.map((s) => (
                      <Td key={s} num align="right" className={counts[s] ? '' : 'text-ink3'}>
                        {counts[s]}
                      </Td>
                    ))}
                    <Td>
                      {o.status === 'open' ? (
                        <Button size="xs" icon={Copy} aria-label={`Copy the application link for ${o.title}`} onClick={() => copyApplyLink(v.tenant.slug, o)}>
                          Copy link
                        </Button>
                      ) : (
                        <Pill tone="neutral" icon={Lock}>
                          Closed{o.closedOn ? ` ${fmtDate(o.closedOn)}` : ''}
                        </Pill>
                      )}
                    </Td>
                    {manage ? (
                      <Td align="right">
                        <Menu
                          trigger={<IconButton icon={Ellipsis} label={`More for ${o.title}`} variant="ghost" size="xs" />}
                          items={[
                            { label: 'Edit role', icon: Pencil, onSelect: () => setDialog({ opening: o }) },
                            o.status === 'open' ? { label: 'Close role', icon: Lock, onSelect: () => void toggle(o) } : { label: 'Reopen role', icon: LockOpen, onSelect: () => void toggle(o) },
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

      <OpeningDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} opening={dialog?.opening} onSaved={(o) => !dialog?.opening && navigate(`/hr/hiring/${o.id}`)} />
    </>
  );
}
