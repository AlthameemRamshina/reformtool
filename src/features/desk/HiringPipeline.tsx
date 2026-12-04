/**
 * /hr/hiring/:openingId — one role's candidates, as a board by stage.
 *
 * A card is dragged to another stage by someone who runs hiring; the same move can be made
 * from the candidate's panel, for the keyboard. Dropping on Rejected asks for the reason.
 * "Hired" does not make a member: it points at People, where a seat is given.
 *
 * In the address: q (search), source, candidate (the open panel).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ArrowLeft, Copy, Ellipsis, Lock, LockOpen, Pencil, Star, Trash2, UserPlus, UserSearch } from 'lucide-react';
import { useAct, useNow, useView } from '@/data';
import { deleteCandidate, updateCandidate } from '@/data/actions';
import type { Candidate, CandidateStage, Opening } from '@/domain/types';
import { fmtDate, plural } from '@/lib/dates';
import { cn, fmtPhone, matches, sortBy } from '@/lib/util';
import { fmtStamp, timeAgo } from '@/lib/when';
import { useQuery } from '@/shell/params';
import {
  Banner,
  Button,
  buttonClass,
  Card,
  Combobox,
  confirm,
  DL,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  KCard,
  KColumn,
  linkClass,
  Menu,
  PageHeader,
  Pill,
  promptText,
  SearchInput,
  SectionLabel,
  Select,
  Spacer,
  Tag,
  Textarea,
  Timeline,
  Toolbar,
  type TimelineItem,
} from '@/ui';
import { CandidateDialog } from './CandidateDialog';
import { Ext } from './common';
import { applyPath, applyUrl, CANDIDATE_SOURCE, CANDIDATE_STAGE, CANDIDATE_STAGES, isCandidateStage, stageMoves, teamOf, withRejection } from './hiringLib';
import { copyApplyLink, useOpeningStatus } from './openingActions';
import { OpeningDialog } from './OpeningDialog';

export function HiringPipeline() {
  const v = useView();
  const { openingId = '' } = useParams();
  const opening = v.openings.find((o) => o.id === openingId);
  if (!opening) {
    return (
      <>
        <PageHeader title="Role not found" />
        <Card>
          <EmptyState
            icon={UserSearch}
            title="There is no role at this address"
            body="It may have been removed, or the link is wrong."
            action={
              <Link to="/hr/hiring" className={buttonClass({ variant: 'dark' })}>
                All roles
              </Link>
            }
          />
        </Card>
      </>
    );
  }
  return <Pipeline opening={opening} />;
}

function Pipeline({ opening }: { opening: Opening }) {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const now = useNow();
  const manage = v.can('hiring.manage');
  const toggle = useOpeningStatus();
  const [adding, setAdding] = useState(false);
  const [editingRole, setEditingRole] = useState(false);
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const all = useMemo(() => v.candidates.filter((c) => c.openingId === opening.id), [v.candidates, opening.id]);
  const search = q.get('q');
  const source = q.get('source');
  const shown = all.filter((c) => (!source || c.source === source) && (!search || matches(c.name, search) || matches(c.city, search) || matches(c.phone, search) || matches(c.email, search)));
  const open = q.get('candidate') ? (all.find((c) => c.id === q.get('candidate')) ?? null) : null;
  const isOpen = opening.status === 'open';
  const link = applyUrl(v.tenant.slug, opening.slug);

  const move = async (c: Candidate, to: CandidateStage) => {
    if (c.stage === to) return;
    if (to === 'rejected') {
      const reason = await promptText({
        title: `Reject ${c.name}?`,
        label: 'Reason',
        body: 'Kept in the notes on the application. The candidate is not told.',
        required: true,
        multiline: true,
        confirmLabel: 'Reject',
        danger: true,
      });
      if (reason == null) return;
      await run(() => updateCandidate(c.id, { stage: 'rejected', notes: withRejection(c.notes, reason) }), `${c.name} rejected`);
      return;
    }
    await run(() => updateCandidate(c.id, { stage: to }), `${c.name} moved to ${CANDIDATE_STAGE[to].label}`);
  };

  const remove = async (c: Candidate) => {
    if (!(await confirm({ title: `Delete ${c.name}’s application?`, body: 'Their details and notes are removed for good. To keep a record, reject them instead.', confirmLabel: 'Delete application', danger: true }))) return;
    const done = await run(() => deleteCandidate(c.id).then(() => true), 'Application deleted');
    if (done) q.set({ candidate: null });
  };

  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    const to = e.over?.id;
    const c = all.find((x) => x.id === e.active.id);
    if (c && isCandidateStage(to)) void move(c, to);
  };

  const dragging = dragId ? all.find((c) => c.id === dragId) : undefined;
  const sources = (['link', 'referral', 'manual'] as const).filter((s) => all.some((c) => c.source === s)).map((s) => ({ value: s as string, label: CANDIDATE_SOURCE[s] }));

  return (
    <>
      <PageHeader
        title={opening.title}
        sub={`${teamOf(v, opening)} · opened ${fmtDate(opening.openedOn)} · ${plural(all.length, 'candidate')}`}
        actions={
          manage ? (
            <>
              <Menu
                trigger={<IconButton icon={Ellipsis} label="More for this role" />}
                items={[
                  { label: 'Edit role', icon: Pencil, onSelect: () => setEditingRole(true) },
                  isOpen ? { label: 'Close role', icon: Lock, onSelect: () => void toggle(opening) } : { label: 'Reopen role', icon: LockOpen, onSelect: () => void toggle(opening) },
                ]}
              />
              <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)} disabled={!isOpen} title={isOpen ? undefined : 'Reopen the role to add candidates'}>
                Add candidate
              </Button>
            </>
          ) : null
        }
      />

      <Link to="/hr/hiring" className={cn(linkClass({ tone: 'muted' }), 'inline-flex items-center gap-1 self-start text-sm')}>
        <ArrowLeft size={14} aria-hidden="true" /> All roles
      </Link>

      {isOpen ? (
        <Banner
          tone="info"
          title="Taking applications on a public link"
          action={
            <>
              <Button size="sm" icon={Copy} onClick={() => copyApplyLink(v.tenant.slug, opening)}>
                Copy link
              </Button>
              <Link to={applyPath(v.tenant.slug, opening.slug)} target="_blank" rel="noreferrer" className={buttonClass({ size: 'sm', variant: 'ghost' })}>
                Open the form
              </Link>
            </>
          }
        >
          <span className="num break-all">{link}</span>
        </Banner>
      ) : (
        <Banner tone="neutral" icon={Lock} title={`Closed${opening.closedOn ? ` on ${fmtDate(opening.closedOn)}` : ''}`}>
          The public link refuses new applications, and nobody can be added by hand. {manage ? 'Reopen the role to take more.' : 'Whoever runs hiring can reopen it.'}
        </Banner>
      )}

      <Toolbar>
        <SearchInput value={search} onChange={(s) => q.set({ q: s })} placeholder="Search name, city or phone" aria-label="Search candidates" className="w-[260px]" />
        {sources.length > 1 ? <Combobox variant="chip" label="Came in by" value={source || null} onChange={(s) => q.set({ source: s })} options={sources} clearable /> : null}
        <Spacer />
        <span className="text-sm text-ink3">{manage ? 'Drag a card to move it, or open it and choose a stage.' : 'You can look, not change: moving candidates needs the run-hiring permission.'}</span>
      </Toolbar>

      {all.length === 0 ? (
        <Card>
          <EmptyState
            icon={UserSearch}
            title="Nobody has applied yet"
            body={isOpen ? 'Share the public link, or add a candidate by hand.' : 'This role closed without any applications.'}
            action={
              manage && isOpen ? (
                <Button variant="dark" icon={UserPlus} onClick={() => setAdding(true)}>
                  Add candidate
                </Button>
              ) : null
            }
          />
        </Card>
      ) : (
        <DndContext sensors={sensors} onDragStart={(e) => setDragId(String(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
          <div className="grid h-[62vh] min-h-[420px] grid-cols-6 gap-3">
            {CANDIDATE_STAGES.map((s) => (
              <StageColumn key={s} stage={s} manage={manage}>
                {sortBy(
                  shown.filter((c) => c.stage === s),
                  { by: (c) => c.stageSince, desc: true },
                ).map((c) => (
                  <CandidateCard key={c.id} candidate={c} manage={manage} selected={open?.id === c.id} since={timeAgo(c.stageSince, now, v.tz)} onOpen={() => q.set({ candidate: c.id }, { push: true })} />
                ))}
              </StageColumn>
            ))}
          </div>
          <DragOverlay>{dragging ? <CardFace candidate={dragging} since={timeAgo(dragging.stageSince, now, v.tz)} className="shadow-raise" /> : null}</DragOverlay>
        </DndContext>
      )}
      {all.length > 0 && shown.length === 0 ? <p className="text-sm text-ink3">No candidate matches the search. Clear it to see all {all.length}.</p> : null}

      <CandidateDrawer
        candidate={open}
        opening={opening}
        missing={!!q.get('candidate') && !open}
        onClose={() => q.set({ candidate: null })}
        onMove={move}
        onEdit={setEditing}
        onDelete={remove}
        busy={run.pending}
      />
      <CandidateDialog open={adding || !!editing} onOpenChange={(o) => { if (!o) { setAdding(false); setEditing(null); } }} opening={opening} candidate={editing} />
      <OpeningDialog open={editingRole} onOpenChange={setEditingRole} opening={opening} />
    </>
  );
}

function StageColumn({ stage, manage, children }: { stage: CandidateStage; manage: boolean; children: ReactNode[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage, disabled: !manage });
  const meta = CANDIDATE_STAGE[stage];
  return (
    <KColumn ref={setNodeRef} title={meta.label} count={children.length} color={meta.color} over={isOver} role="group" aria-label={`${meta.label}: ${plural(children.length, 'candidate')}`}>
      {children.length ? children : <p className="px-1.5 py-2 text-xs text-ink3">Nobody here.</p>}
    </KColumn>
  );
}

function CardFace({ candidate: c, since, className }: { candidate: Candidate; since: string; className?: string }) {
  return (
    <KCard className={className}>
      <CardBody candidate={c} since={since} />
    </KCard>
  );
}

function CardBody({ candidate: c, since }: { candidate: Candidate; since: string }) {
  return (
    <>
      <div className="truncate text-base font-semibold">{c.name}</div>
      {c.city || c.experience ? <div className="line-clamp-2 text-xs text-ink2">{[c.city, c.experience].filter(Boolean).join(' · ')}</div> : null}
      <div className="flex items-center gap-1.5">
        <Tag>{CANDIDATE_SOURCE[c.source]}</Tag>
        {c.rating ? (
          <span className="num inline-flex items-center gap-0.5 text-xs font-semibold text-ink2" aria-label={`Rated ${c.rating} of 5`}>
            <Star size={11} aria-hidden="true" className="fill-current" /> {c.rating}
          </span>
        ) : null}
        <span className="ml-auto truncate text-2xs text-ink3">{since}</span>
      </div>
    </>
  );
}

function CandidateCard({ candidate: c, manage, selected, since, onOpen }: { candidate: Candidate; manage: boolean; selected: boolean; since: string; onOpen: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: c.id, disabled: !manage });
  return (
    <KCard ref={setNodeRef} {...listeners} onClick={onOpen} selected={selected} dragging={isDragging} aria-label={`${c.name}, ${CANDIDATE_STAGE[c.stage].label}`} className={manage ? 'touch-none' : undefined}>
      <CardBody candidate={c} since={since} />
    </KCard>
  );
}

function CandidateDrawer({
  candidate,
  opening,
  missing,
  onClose,
  onMove,
  onEdit,
  onDelete,
  busy,
}: {
  candidate: Candidate | null;
  opening: Opening;
  missing: boolean;
  onClose: () => void;
  onMove: (c: Candidate, to: CandidateStage) => void;
  onEdit: (c: Candidate) => void;
  onDelete: (c: Candidate) => void;
  busy: boolean;
}) {
  const v = useView();
  const run = useAct();
  const manage = v.can('hiring.manage');
  const [notes, setNotes] = useState('');
  const id = candidate?.id ?? null;
  const savedNotes = candidate?.notes ?? '';
  useEffect(() => {
    setNotes(savedNotes);
  }, [id, savedNotes]);

  if (!candidate) {
    return (
      <Drawer open={missing} onOpenChange={(o) => !o && onClose()} title="Candidate not found">
        <EmptyState compact icon={UserSearch} title="This application is not here" body="It may have been deleted, or it belongs to another role." />
      </Drawer>
    );
  }
  const c = candidate;
  const meta = CANDIDATE_STAGE[c.stage];
  const moves = stageMoves(v, c.id);
  const history: TimelineItem[] = [
    ...moves.map<TimelineItem>((m) => ({
      title: m.to ? `Moved to ${CANDIDATE_STAGE[m.to].label}` : m.entry.summary,
      meta: [m.from ? `from ${CANDIDATE_STAGE[m.from].label}` : null, m.entry.actorName, fmtStamp(m.entry.at, v.tz)].filter(Boolean).join(' · '),
      tone: m.to === 'rejected' ? 'bad' : m.to === 'hired' ? 'ok' : undefined,
    })),
    // Without the audit log the moves in between are not known; say where they stand and since when.
    ...(moves.length === 0 && c.stageSince !== c.appliedAt ? [{ title: `In ${meta.label}`, meta: `since ${fmtStamp(c.stageSince, v.tz)}` } satisfies TimelineItem] : []),
    { title: c.source === 'link' ? 'Applied on the public link' : c.source === 'referral' ? 'Added as a referral' : 'Added by hand', meta: fmtStamp(c.appliedAt, v.tz), tone: 'muted' },
  ];

  const rate = (n: number) => run(() => updateCandidate(c.id, { rating: c.rating === n ? null : n }));

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={c.name}
      sub={`${opening.title} · ${CANDIDATE_SOURCE[c.source]}`}
      headerRight={<Pill tone={meta.tone}>{meta.label}</Pill>}
      footer={
        manage ? (
          <>
            <Button variant="ghost" icon={Trash2} onClick={() => onDelete(c)} disabled={busy}>
              Delete
            </Button>
            <span className="flex-1" />
            <Button icon={Pencil} onClick={() => onEdit(c)} disabled={busy}>
              Edit details
            </Button>
            {c.stage !== 'rejected' ? (
              <Button variant="danger" onClick={() => onMove(c, 'rejected')} disabled={busy}>
                Reject
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {c.stage === 'hired' ? (
        <Banner
          tone="ok"
          title="Hired"
          action={
            v.can('people.manage') ? (
              <Link to="/hr/people" className={buttonClass({ size: 'sm', variant: 'dark' })}>
                Add them in People
              </Link>
            ) : null
          }
        >
          {v.can('people.manage') ? 'Nothing is created for them here. Give them a seat in People when they join.' : 'Nothing is created for them here. Whoever manages people gives them a seat when they join.'}
        </Banner>
      ) : null}

      {manage ? (
        <Field label="Stage" hint={c.stage === 'rejected' ? 'Choose a stage to bring them back.' : 'Choosing Rejected asks for the reason.'}>
          <Select value={c.stage} onChange={(s) => onMove(c, s)} options={CANDIDATE_STAGES.map((s) => ({ value: s, label: CANDIDATE_STAGE[s].label }))} disabled={busy} />
        </Field>
      ) : null}

      <DL
        items={[
          { label: 'Phone', value: <a href={`tel:+${c.phone}`} className={cn(linkClass(), 'num')}>{fmtPhone(c.phone)}</a> },
          { label: 'Email', value: c.email ? <a href={`mailto:${c.email}`} className={cn(linkClass(), 'truncate')}>{c.email}</a> : <span className="text-ink3">Not given</span> },
          { label: 'City', value: c.city || <span className="text-ink3">Not given</span> },
          { label: 'Came in by', value: CANDIDATE_SOURCE[c.source] },
          { label: 'Portfolio', value: c.portfolioUrl ? <Ext href={c.portfolioUrl}>Open the portfolio</Ext> : <span className="text-ink3">No link</span> },
          { label: 'CV', value: c.resumeUrl ? <Ext href={c.resumeUrl}>Open the CV</Ext> : <span className="text-ink3">No link</span> },
          { label: 'Experience', value: c.experience ? <span className="font-normal">{c.experience}</span> : <span className="text-ink3">Not given</span>, wide: true },
        ]}
      />

      <div>
        <SectionLabel>Rating</SectionLabel>
        {manage ? (
          <div className="mt-1.5 flex items-center gap-0.5" role="group" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`Rate ${n} of 5`}
                aria-pressed={c.rating != null && n <= c.rating}
                onClick={() => rate(n)}
                className={cn('ui-press grid size-7 place-items-center rounded-[7px] hover:bg-line2', c.rating != null && n <= c.rating ? 'text-amber' : 'text-ink3')}
              >
                <Star size={16} className={c.rating != null && n <= c.rating ? 'fill-current' : undefined} />
              </button>
            ))}
            <span className="ml-2 text-xs text-ink3">{c.rating ? `${c.rating} of 5 · press the same star to clear` : 'Not rated'}</span>
          </div>
        ) : (
          <p className="mt-1 text-base">{c.rating ? `${c.rating} of 5` : <span className="text-ink3">Not rated</span>}</p>
        )}
      </div>

      <div>
        {manage ? (
          <Field label="Notes" hint="Seen by everyone who can see hiring.">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} />
          </Field>
        ) : (
          <>
            <SectionLabel>Notes</SectionLabel>
            <p className="mt-1 text-base whitespace-pre-wrap">{c.notes || <span className="text-ink3">No notes</span>}</p>
          </>
        )}
        {manage && notes !== c.notes ? (
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="dark" loading={run.pending} onClick={() => run(() => updateCandidate(c.id, { notes }), 'Notes saved')}>
              Save notes
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setNotes(c.notes)}>
              Discard
            </Button>
          </div>
        ) : null}
      </div>

      <div>
        <SectionLabel>History</SectionLabel>
        <Timeline className="mt-2.5" items={history} />
      </div>
    </Drawer>
  );
}
