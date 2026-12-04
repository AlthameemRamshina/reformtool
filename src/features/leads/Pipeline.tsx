/**
 * The pipeline: one column per lead stage. Drag a card to move the lead, or use the card's
 * "Move" menu, which does the same thing from the keyboard. Dropping on a lost stage asks why.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ArrowRightLeft, Plus } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { setLeadStage } from '@/data/actions';
import type { LeadInfo } from '@/data/select';
import { canEditLead } from '@/domain/access';
import type { ID, Lead, LeadStage } from '@/domain/types';
import { addDays, dateOfTs, plural } from '@/lib/dates';
import { fmtCompact } from '@/lib/money';
import { sumBy } from '@/lib/util';
import { useOpenLead } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Avatar, Button, EmptyState, IconButton, KCard, KColumn, linkClass, Menu, PageHeader, Tag } from '@/ui';
import { LostDialog, NewLeadDialog } from './dialogs';
import { matchLeads, readFilters } from './filter';
import { LeadFilterBar, ViewSwitch } from './FilterBar';
import { LeadValue, NextFollowUp, WaitingPill } from './parts';

/** Won and lost columns hold what closed in this many days, so the board stays about now. */
const CLOSED_DAYS = 30;
const COLUMN_COLOR: Record<LeadStage['tone'], string> = { info: '#6F5BE8', sky: '#3B82C4', pur: '#8E4EC6', warn: '#E0A100', ok: '#12A594', neutral: '#9A8F96' };

function closedOn(lead: Lead, stage: LeadStage, tz: string) {
  return dateOfTs((stage.type === 'won' ? lead.wonAt : lead.lostAt) ?? lead.stageSince, tz);
}

interface CardProps {
  info: LeadInfo;
  v: View;
  stages: LeadStage[];
  onOpen: (id: ID) => void;
  onMove: (lead: Lead, stage: LeadStage) => void;
  canValue: boolean;
  open: boolean;
}

function CardBody({ info, v, canValue, menu }: Pick<CardProps, 'info' | 'v' | 'canValue'> & { menu?: React.ReactNode }) {
  const { lead, owner } = info;
  const services = lead.serviceIds.map((id) => v.service(id)?.name).filter((x): x is string => !!x);
  return (
    <>
      <div className="flex min-w-0 items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold">{lead.name}</div>
          {lead.company ? <div className="truncate text-sm text-ink3">{lead.company}</div> : null}
        </div>
        {menu}
      </div>
      {services.length ? (
        <div className="flex min-w-0 flex-wrap gap-1">
          {services.slice(0, 2).map((s) => (
            <Tag key={s}>{s}</Tag>
          ))}
          {services.length > 2 ? <span className="num self-center text-xs text-ink3">+{services.length - 2}</span> : null}
        </div>
      ) : null}
      {/* The wait for a first answer comes before any follow-up: it is the thing to do. */}
      <div className="flex min-w-0 text-sm">{info.waiting ? <WaitingPill info={info} limitMin={v.tenant.settings.newLeadSlaMin} /> : <NextFollowUp info={info} v={v} />}</div>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Avatar name={owner?.name} tone={owner?.tone} size="xs" title={owner?.name ?? 'Unassigned'} />
        <span className="min-w-0 flex-1 truncate text-ink2">{owner ? owner.name.split(' ')[0] : 'Unassigned'}</span>
        {canValue && lead.value ? <LeadValue lead={lead} /> : null}
      </div>
    </>
  );
}

function LeadCard({ info, v, stages, onOpen, onMove, canValue, open }: CardProps) {
  const { lead } = info;
  const editable = canEditLead(v.access, lead);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: lead.id, disabled: !editable });
  const targets = stages.filter((s) => s.id !== lead.stageId);
  return (
    <KCard ref={setNodeRef} {...attributes} {...listeners} dragging={isDragging} selected={open} onClick={() => onOpen(lead.id)} aria-label={`${lead.name}${lead.company ? `, ${lead.company}` : ''}`}>
      <CardBody
        info={info}
        v={v}
        canValue={canValue}
        menu={
          editable && targets.length ? (
            // The menu's clicks stay in the menu: they neither open the drawer nor start a drag.
            <span className="-mt-1 -mr-1.5 flex-none" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <Menu
                trigger={<IconButton icon={ArrowRightLeft} label={`Move ${lead.name} to another stage`} variant="ghost" size="xs" />}
                items={[{ heading: 'Move to' }, ...targets.map((s) => ({ label: s.name, onSelect: () => onMove(lead, s) }))]}
              />
            </span>
          ) : undefined
        }
      />
    </KCard>
  );
}

function Column({ stage, rows, hidden, dragging, children, canValue, base }: { stage: LeadStage; rows: LeadInfo[]; hidden: number; dragging: boolean; children: React.ReactNode; canValue: boolean; base: View['tenant']['baseCurrency'] }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const monthly = sumBy(rows.filter((r) => r.lead.billing === 'monthly'), (r) => r.valueBase);
  const once = sumBy(rows.filter((r) => r.lead.billing === 'once'), (r) => r.valueBase);
  return (
    <KColumn ref={setNodeRef} over={dragging && isOver} title={stage.name} count={rows.length} color={COLUMN_COLOR[stage.tone]} aria-label={`${stage.name}: ${plural(rows.length, 'lead')}`} role="group">
      {canValue && (monthly || once) ? (
        <div className="num flex-none px-[5px] text-xs text-ink2" title="The value of the leads in this column, in the workspace currency">
          {monthly ? (
            <>
              <b className="font-semibold text-ink">{fmtCompact(monthly, base)}</b> a month
            </>
          ) : null}
          {monthly && once ? ' · ' : null}
          {once ? (
            <>
              <b className="font-semibold text-ink">{fmtCompact(once, base)}</b> one time
            </>
          ) : null}
        </div>
      ) : null}
      {stage.type !== 'open' ? <div className="flex-none px-[5px] text-xs text-ink3">{stage.type === 'won' ? 'Won' : 'Lost'} in the last {CLOSED_DAYS} days</div> : null}
      {children}
      {rows.length === 0 ? <div className="grid flex-none place-items-center rounded-kcard border border-dashed border-[#d9d2d7] px-3 py-5 text-center text-sm text-ink3">{stage.type === 'open' ? 'Nothing here' : `Nothing ${stage.type} lately`}</div> : null}
      {hidden > 0 ? (
        <Link to={`/leads?stage=${stage.id}`} className={linkClass({ tone: 'muted', className: 'flex-none px-[5px] text-sm' })}>
          {hidden} earlier in the list
        </Link>
      ) : null}
    </KColumn>
  );
}

export function LeadPipeline() {
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const run = useAct();
  const openLead = useOpenLead();
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<ID | null>(null);
  const [losing, setLosing] = useState<{ lead: Lead; stageId: ID } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const canValue = v.can('leads.value');

  const f = useMemo(() => ({ ...readFilters(q.params, v.today), archived: false, stage: '' }), [q.params, v.today]);
  const matched = useMemo(() => matchLeads(v, f, now), [v, f, now]);
  const stages = useMemo(() => v.leadStages.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position), [v.leadStages]);
  const since = addDays(v.today, -CLOSED_DAYS);

  const columns = stages.map((stage) => {
    const all = matched.filter((r) => r.lead.stageId === stage.id);
    const shown = stage.type === 'open' ? all : all.filter((r) => closedOn(r.lead, stage, v.tz) >= since);
    // What needs doing soonest sits at the top; a closed column reads newest first.
    const rows =
      stage.type === 'open'
        ? [...shown].sort((a, b) => (a.next?.dueAt ?? '9').localeCompare(b.next?.dueAt ?? '9') || b.lead.createdAt.localeCompare(a.lead.createdAt))
        : [...shown].sort((a, b) => closedOn(b.lead, stage, v.tz).localeCompare(closedOn(a.lead, stage, v.tz)));
    return { stage, rows, hidden: all.length - shown.length };
  });
  const open = sumBy(
    columns.filter((c) => c.stage.type === 'open'),
    (c) => c.rows.length,
  );
  const dragged = dragId ? matched.find((r) => r.lead.id === dragId) : undefined;

  const move = (lead: Lead, stage: LeadStage) => {
    if (stage.id === lead.stageId) return;
    if (stage.type === 'lost') {
      setLosing({ lead, stageId: stage.id });
      return;
    }
    void run(() => setLeadStage(lead.id, stage.id), `${lead.name} moved to ${stage.name}`);
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    const stage = stages.find((s) => s.id === e.over?.id);
    const lead = v.leads.find((l) => l.id === e.active.id);
    if (stage && lead) move(lead, stage);
  };

  return (
    <>
      <PageHeader
        title="Pipeline"
        sub={`${open} open ${open === 1 ? 'lead' : 'leads'} in ${plural(stages.filter((s) => s.type === 'open').length, 'stage')}`}
        actions={
          v.can('leads.edit') ? (
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
              New lead
            </Button>
          ) : null
        }
      />
      <LeadFilterBar>
        <SaveViewButton suggestedName="Pipeline" />
        <ViewSwitch current="pipeline" />
      </LeadFilterBar>

      {stages.length === 0 ? (
        <EmptyState title="The pipeline has no stages" body="Add lead stages in Settings to use the pipeline." />
      ) : (
        <DndContext sensors={sensors} onDragStart={(e) => setDragId(String(e.active.id))} onDragCancel={() => setDragId(null)} onDragEnd={onDragEnd}>
          <div className="grid min-h-[440px] flex-1 auto-cols-[minmax(248px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-1" style={{ maxHeight: 'calc(100vh - 190px)' }}>
            {columns.map(({ stage, rows, hidden }) => (
              <Column key={stage.id} stage={stage} rows={rows} hidden={hidden} dragging={!!dragId} canValue={canValue} base={v.tenant.baseCurrency}>
                {rows.map((info) => (
                  <LeadCard key={info.lead.id} info={info} v={v} stages={stages} onOpen={openLead} onMove={move} canValue={canValue} open={q.get('lead') === info.lead.id} />
                ))}
              </Column>
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {dragged ? (
              <KCard className="shadow-pop">
                <CardBody info={dragged} v={v} canValue={canValue} />
              </KCard>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      <LostDialog lead={losing?.lead ?? null} stageId={losing?.stageId ?? null} onOpenChange={(o) => !o && setLosing(null)} />
      <NewLeadDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
