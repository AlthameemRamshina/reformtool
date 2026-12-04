/**
 * The lead drawer, opened over any page with `?lead=<id>`. A handful of fields, the next
 * follow-up as the loudest thing in it, the history, and the one step that turns a lead
 * into a client.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarPlus, Check, ChevronDown, Clock, Ellipsis, FileText, MessageCircle, Phone, RotateCw, Zap } from 'lucide-react';
import { useAct, useNow, useView } from '@/data';
import { archiveLead, logLeadActivity, markLeadAnswered, setLeadOwner, setLeadStage, updateLead } from '@/data/actions';
import { leadInfo } from '@/data/select';
import { canEditLead } from '@/domain/access';
import { docTotals } from '@/domain/billing';
import { firstReplyMin, fmtWait } from '@/domain/leads';
import type { FollowUp, ID, Lead, LeadEventKind, LeadStage } from '@/domain/types';
import { dateOfTs, fmtDate, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { fmtPhone } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useKeep, type GlobalDrawerProps } from '@/shell/drawers';
import { Banner, Button, buttonClass, Combobox, confirm, DL, Drawer, EmptyState, IconButton, Input, linkClass, LinkButton, Menu, Pill, SectionLabel, Tag, Timeline, toast, Who, type MenuEntry, type PillTone } from '@/ui';
import { CompleteDialog, ConvertDialog, FollowUpDialog, LogDialog, LostDialog, type LogKind } from './dialogs';
import { EditLeadDialog } from './EditLead';
import { followWhen, LeadValue, ownerOptions, SCORE_LABEL, SCORE_TONE, StagePill, TYPE_LABEL } from './parts';

/** Things a person did, as against things the system recorded: these carry the person's own words. */
const SPOKEN: Partial<Record<LeadEventKind, string>> = { call: 'Call', whatsapp: 'WhatsApp', meeting: 'Meeting', email: 'Email', note: 'Note' };
const QUOTE_TONE: Record<'draft' | 'sent' | 'accepted' | 'rejected', PillTone> = { draft: 'neutral', sent: 'info', accepted: 'ok', rejected: 'bad' };
const QUOTE_LABEL = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', rejected: 'Declined' } as const;
const HISTORY_FIRST = 12;

export default function LeadDrawer({ id, onClose }: GlobalDrawerProps) {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const keptId = useKeep(id);
  const lead: Lead | null = v.leads.find((l) => l.id === keptId) ?? null;

  const [log, setLog] = useState<LogKind | null>(null);
  const [following, setFollowing] = useState(false);
  const [moving, setMoving] = useState<FollowUp | null>(null);
  const lastMoving = useKeep(moving);
  const [finishing, setFinishing] = useState<FollowUp | null>(null);
  const [losing, setLosing] = useState<ID | null>(null);
  const [converting, setConverting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [allHistory, setAllHistory] = useState(false);

  // A different lead starts clean: nothing half-typed for one lead is ever saved on another.
  useEffect(() => {
    setNote('');
    setAllHistory(false);
    setLog(null);
    setFollowing(false);
    setMoving(null);
    setFinishing(null);
    setLosing(null);
    setConverting(false);
    setEditing(false);
  }, [keptId]);

  const close = (o: boolean) => {
    if (!o) onClose();
  };

  if (!lead) {
    return (
      <Drawer open={id !== null} onOpenChange={close} title="Lead not available" width={520}>
        <EmptyState title="This lead is not available to you" body="It may belong to someone else, or the link may be old. Ask whoever sent it." />
      </Drawer>
    );
  }

  const info = leadInfo(v, lead, now);
  const stage = info.stage;
  const editable = canEditLead(v.access, lead) && !lead.archivedAt;
  const canAssign = editable && v.can('leads.assign');
  const canValue = v.can('leads.value');
  const stages = v.leadStages.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);
  const openStages = stages.filter((s) => s.type === 'open');
  const client = lead.clientId ? v.client(lead.clientId) : undefined;
  const clientLabel = lead.clientId ? v.clientLabel(lead.clientId) : null;
  const canConvert = editable && !lead.clientId && v.can('clients.create') && stage?.type !== 'lost';

  const followUps = v.followUps.filter((f) => f.leadId === lead.id && !f.doneAt).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const next = followUps[0] ?? null;
  const events = v.leadEvents.filter((e) => e.leadId === lead.id).sort((a, b) => b.at.localeCompare(a.at));
  const quotes = v.can('quotes.view') ? v.quotations.filter((x) => x.leadId === lead.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
  const reply = firstReplyMin(lead);
  const services = lead.serviceIds.map((s) => v.service(s)?.name).filter((x): x is string => !!x);
  const source = v.leadSources.find((s) => s.id === lead.sourceId)?.name;
  const industry = v.industries.find((s) => s.id === lead.industryId)?.name;
  const pkg = v.packages.find((p) => p.id === lead.packageId)?.name;

  const moveTo = (s: LeadStage) => {
    if (s.type === 'lost') setLosing(s.id);
    else void run(() => setLeadStage(lead.id, s.id), s.type === 'won' ? `${lead.name} is won` : `Moved to ${s.name}`);
  };
  const saveNote = async () => {
    if (!note.trim()) return;
    if ((await run(() => logLeadActivity(lead.id, 'note', note).then(() => true), 'Note added')) === true) setNote('');
  };
  const archive = async (archived: boolean) => {
    if (archived && !(await confirm({ title: `Archive ${lead.name}?`, body: 'The lead leaves the lists and the pipeline. Nothing is deleted, and it can be restored.', confirmLabel: 'Archive', danger: true }))) return;
    await run(() => archiveLead(lead.id, archived), archived ? 'Lead archived' : 'Lead restored');
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/leads?lead=${lead.id}`);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const more: MenuEntry[] = [
    editable && { label: 'Edit details', onSelect: () => setEditing(true) },
    editable && { label: 'Log a meeting', onSelect: () => setLog('meeting') },
    editable && { label: 'Log an email', onSelect: () => setLog('email') },
    { label: 'Copy link to this lead', onSelect: copyLink },
    v.can('leads.delete') && !lead.clientId ? 'separator' : null,
    v.can('leads.delete') && !lead.clientId ? (lead.archivedAt ? { label: 'Restore lead', onSelect: () => archive(false) } : { label: 'Archive lead', danger: true, onSelect: () => archive(true) }) : null,
  ];

  const when = next ? followWhen(next, v) : null;

  return (
    <>
      <Drawer
        open={id !== null}
        onOpenChange={close}
        width={520}
        title={lead.name}
        sub={[lead.company, industry, lead.city].filter(Boolean).join(' · ') || undefined}
        headerRight={<Menu trigger={<IconButton icon={Ellipsis} label="More" variant="ghost" size="sm" />} items={more} />}
        headerBelow={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink3">
              {editable && !lead.clientId ? (
                <Menu
                  align="start"
                  trigger={
                    <Button size="xs" variant="soft" iconRight={ChevronDown} aria-label={`Stage: ${stage?.name ?? 'none'}. Change it`}>
                      {stage?.name ?? 'No stage'}
                    </Button>
                  }
                  items={[{ heading: 'Move to' }, ...stages.filter((s) => s.id !== lead.stageId).map((s) => ({ label: s.name, onSelect: () => moveTo(s) }))]}
                />
              ) : (
                <StagePill stage={stage} />
              )}
              <span>Lead · created {fmtDate(dateOfTs(lead.createdAt, v.tz))}</span>
              {lead.archivedAt ? <Pill>Archived</Pill> : null}
            </div>
            {editable || canConvert || lead.clientId ? (
              <div className="flex flex-wrap items-center gap-2">
                {editable ? (
                  <>
                    <Button size="sm" icon={Phone} onClick={() => setLog('call')}>
                      Call
                    </Button>
                    <Button size="sm" icon={MessageCircle} onClick={() => setLog('whatsapp')}>
                      WhatsApp
                    </Button>
                    {stage?.type !== 'lost' ? (
                      <Button size="sm" icon={CalendarPlus} onClick={() => setFollowing(true)}>
                        Follow-up
                      </Button>
                    ) : null}
                  </>
                ) : null}
                <span className="flex-1" />
                {canConvert ? (
                  <Button size="sm" variant="dark" iconRight={ArrowRight} onClick={() => setConverting(true)}>
                    Convert to client
                  </Button>
                ) : null}
                {client ? (
                  <Link to={`/clients/${client.id}`} className={buttonClass({ variant: 'dark', size: 'sm' })}>
                    Open client
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        }
        footer={
          editable ? (
            <form
              className="flex w-full items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void saveNote();
              }}
            >
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" aria-label="Add a note" className="flex-1" />
              <Button type="submit" loading={run.pending} disabled={!note.trim()}>
                Save
              </Button>
            </form>
          ) : undefined
        }
      >
        {lead.archivedAt ? (
          <Banner
            tone="neutral"
            title="This lead is archived"
            action={
              v.can('leads.delete') ? (
                <Button size="sm" onClick={() => archive(false)}>
                  Restore
                </Button>
              ) : undefined
            }
          >
            It is kept, but left out of the lists, the pipeline and every count.
          </Banner>
        ) : null}

        {info.waiting ? (
          <Banner
            tone={info.waiting.breached ? 'bad' : 'warn'}
            icon={Clock}
            title={`Waiting ${fmtWait(info.waiting.minutes)} for a first answer`}
            action={
              editable ? (
                <Button size="sm" onClick={() => run(() => markLeadAnswered(lead.id), 'Marked as answered')}>
                  Mark answered
                </Button>
              ) : undefined
            }
          >
            {info.waiting.breached ? `That is past the ${v.tenant.settings.newLeadSlaMin}-minute limit.` : `The limit is ${v.tenant.settings.newLeadSlaMin} minutes.`} Logging a call or a message stops the clock too.
          </Banner>
        ) : null}

        {stage?.type === 'lost' ? (
          <Banner
            tone="neutral"
            title={`Lost${lead.lostAt ? ` on ${fmtDate(dateOfTs(lead.lostAt, v.tz))}` : ''}: ${v.lostReasons.find((r) => r.id === lead.lostReasonId)?.name ?? 'no reason recorded'}`}
            action={
              editable && openStages.length ? (
                <Menu trigger={<Button size="sm">Reopen</Button>} items={[{ heading: 'Reopen into' }, ...openStages.map((s) => ({ label: s.name, onSelect: () => moveTo(s) }))]} />
              ) : undefined
            }
          >
            {lead.lostNote || 'Nothing more was noted.'}
          </Banner>
        ) : null}

        {lead.clientId ? (
          <Banner tone="ok" title={`Now a client${clientLabel ? `: ${clientLabel.name}` : ''}`}>
            {lead.wonAt ? `Won on ${fmtDate(dateOfTs(lead.wonAt, v.tz))}. ` : ''}
            {client ? 'The work, the plan and the billing are on the client’s page.' : 'The client’s page is not open to you.'}
          </Banner>
        ) : stage?.type === 'won' ? (
          <Banner tone="ok" title={`Won${lead.wonAt ? ` on ${fmtDate(dateOfTs(lead.wonAt, v.tz))}` : ''}`}>
            {canConvert ? 'Turn it into a client to set what they bought and start the first month.' : 'Someone who can add clients turns it into one.'}
          </Banner>
        ) : null}

        <DL
          items={[
            {
              label: 'Phone',
              value: (
                <>
                  <a href={`tel:+${lead.phone}`} className={linkClass({ className: 'num' })}>
                    {fmtPhone(lead.phone)}
                  </a>
                  <a href={`https://wa.me/${lead.phone}`} target="_blank" rel="noreferrer" className={linkClass({ tone: 'muted', className: 'text-sm' })}>
                    WhatsApp
                  </a>
                </>
              ),
            },
            { label: 'Source', value: source ?? <span className="text-ink3">Not known</span> },
            {
              label: 'Interested in',
              value: services.length ? services.map((s) => <Tag key={s}>{s}</Tag>) : <span className="text-ink3">Not set</span>,
            },
            canValue && {
              label: 'Budget',
              value: <LeadValue lead={lead} />,
            },
            {
              label: 'Owner',
              value: canAssign ? (
                <Combobox value={lead.ownerId} onChange={(x) => run(() => setLeadOwner(lead.id, x), x ? `Given to ${v.name(x)}` : 'Left unassigned')} options={ownerOptions(v)} clearable searchable placeholder="Unassigned" className="w-full" />
              ) : (
                <>
                  <Who name={info.owner?.name} tone={info.owner?.tone} size="sm" />
                  {editable && !lead.ownerId ? (
                    <Button size="xs" onClick={() => run(() => setLeadOwner(lead.id, v.me), 'This lead is yours')}>
                      Take it
                    </Button>
                  ) : null}
                </>
              ),
            },
            {
              label: 'Lead score',
              value: (
                <>
                  {editable ? (
                    <Menu
                      align="start"
                      trigger={
                        <button type="button" aria-label={`Score: ${SCORE_LABEL[lead.score]}. Change it`} className="ui-press rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ink/30">
                          <Pill tone={SCORE_TONE[lead.score]} icon={Zap}>
                            {SCORE_LABEL[lead.score]}
                          </Pill>
                        </button>
                      }
                      items={(['hot', 'warm', 'cold'] as const).map((s) => ({ label: SCORE_LABEL[s], checked: s === lead.score, onSelect: () => s !== lead.score && void run(() => updateLead(lead.id, { score: s }), `Marked ${SCORE_LABEL[s].toLowerCase()}`) }))}
                    />
                  ) : (
                    <Pill tone={SCORE_TONE[lead.score]} icon={Zap}>
                      {SCORE_LABEL[lead.score]}
                    </Pill>
                  )}
                  <span className="text-sm font-normal text-ink3">{reply == null ? (stage?.type === 'open' ? 'not answered yet' : '') : `answered in ${fmtWait(reply)}`}</span>
                </>
              ),
            },
            !!lead.email && {
              label: 'Email',
              value: (
                <a href={`mailto:${lead.email}`} className={linkClass({ className: 'truncate' })}>
                  {lead.email}
                </a>
              ),
            },
            !!pkg && { label: 'Package asked about', value: pkg },
            !!lead.note && { label: 'Note from the enquiry', value: <span className="font-normal whitespace-pre-wrap text-ink2">{lead.note}</span>, wide: true },
          ]}
        />

        {stage?.type === 'open' || next ? (
          next && when ? (
            <section aria-label="Next follow-up" className="rounded-[14px] bg-here-tint px-4 py-3.5">
              <div className="flex items-center gap-2">
                <span className="h-sec flex-1 text-amber">Next follow-up</span>
                <Pill tone={when.tone === 'bad' ? 'bad' : 'ink'} icon={when.icon ?? Clock}>
                  {when.text}
                </Pill>
              </div>
              <p className="mt-1.5 text-md font-medium">
                {TYPE_LABEL[next.type]}
                {next.note ? `: ${next.note}` : ''}
              </p>
              <p className="mt-0.5 text-sm text-ink2">
                {v.name(next.ownerId)}
                {next.moved ? ` · moved ${plural(next.moved, 'time')}` : ''}
              </p>
              {editable ? (
                <div className="mt-3 flex items-center gap-2">
                  <Button size="sm" variant="dark" icon={Check} onClick={() => setFinishing(next)}>
                    Mark done
                  </Button>
                  <Button size="sm" icon={RotateCw} onClick={() => setMoving(next)}>
                    Reschedule
                  </Button>
                </div>
              ) : null}
              {followUps.length > 1 ? (
                <ul className="mt-3 flex flex-col gap-1 border-t border-black/10 pt-2.5 text-sm text-ink2">
                  {followUps.slice(1).map((f) => (
                    <li key={f.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">
                        Then {TYPE_LABEL[f.type].toLowerCase()}
                        {f.note ? `: ${f.note}` : ''}
                      </span>
                      <span className="num flex-none">{followWhen(f, v).text}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : (
            <section aria-label="Next follow-up" className="flex items-center gap-3 rounded-[14px] border border-dashed border-[#d9d2d7] px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="text-base font-semibold">No follow-up is set</div>
                <div className="text-sm text-ink2">An open lead with nothing planned is the one that gets forgotten.</div>
              </div>
              {editable ? (
                <Button size="sm" variant="dark" icon={CalendarPlus} onClick={() => setFollowing(true)}>
                  Set one
                </Button>
              ) : null}
            </section>
          )
        ) : null}

        {v.can('quotes.view') && (quotes.length || (v.can('quotes.edit') && editable && stage?.type !== 'lost')) ? (
          <section aria-label="Quotations">
            <SectionLabel
              action={
                v.can('quotes.edit') && editable && stage?.type !== 'lost' ? (
                  <Link to={`/leads/quotations/new?leadId=${lead.id}`} className={linkClass({ className: 'text-sm' })}>
                    Write quotation
                  </Link>
                ) : undefined
              }
            >
              Quotations
            </SectionLabel>
            {quotes.length ? (
              <ul className="mt-1.5 flex flex-col">
                {quotes.map((x) => (
                  <li key={x.id} className="border-t border-line2 first:border-t-0">
                    <Link to={`/leads/quotations/${x.id}`} className="flex items-center gap-2.5 rounded-[8px] py-2 text-base hover:bg-bg">
                      <FileText size={15} className="flex-none text-ink3" aria-hidden="true" />
                      <span className="num font-semibold">{x.number}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-ink3">{fmtDate(x.quoteDate)}</span>
                      <span className="num">{fmtMoney(docTotals(x).total, x.currency)}</span>
                      <Pill tone={QUOTE_TONE[x.status]}>{QUOTE_LABEL[x.status]}</Pill>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-ink3">No quotation has been written for this lead.</p>
            )}
          </section>
        ) : null}

        <section aria-label="Activity">
          <SectionLabel>Activity</SectionLabel>
          {events.length ? (
            <>
              <Timeline
                className="mt-2.5"
                items={(allHistory ? events : events.slice(0, HISTORY_FIRST)).map((e) => {
                  const spoken = SPOKEN[e.kind];
                  const actor = v.person(e.actorId);
                  return {
                    title: spoken ? (
                      <>
                        <b className="font-semibold">{spoken}</b>
                        {actor ? ` · ${actor.name}` : ''}
                      </>
                    ) : (
                      <b className="font-semibold">{e.text}</b>
                    ),
                    body: spoken ? e.text : undefined,
                    meta: `${fmtStamp(e.at, v.tz, now)}${!spoken && actor ? ` · ${actor.name}` : ''}`,
                    tone: e.kind === 'won' ? ('ok' as const) : e.kind === 'lost' ? ('bad' as const) : e.kind === 'edited' ? ('muted' as const) : undefined,
                  };
                })}
              />
              {events.length > HISTORY_FIRST && !allHistory ? (
                <LinkButton tone="muted" className="mt-3 text-sm" onClick={() => setAllHistory(true)}>
                  Show all {events.length}
                </LinkButton>
              ) : null}
            </>
          ) : (
            <p className="mt-1 text-sm text-ink3">Nothing has happened on this lead yet.</p>
          )}
        </section>
      </Drawer>

      <LogDialog lead={lead} kind={log} onOpenChange={(o) => !o && setLog(null)} />
      <FollowUpDialog open={following} onOpenChange={setFollowing} leadId={lead.id} />
      <FollowUpDialog open={!!moving} onOpenChange={(o) => !o && setMoving(null)} moving={lastMoving} />
      <CompleteDialog followUp={finishing} onOpenChange={(o) => !o && setFinishing(null)} />
      <LostDialog lead={losing ? lead : null} stageId={losing} onOpenChange={(o) => !o && setLosing(null)} />
      <ConvertDialog lead={converting ? lead : null} onOpenChange={(o) => !o && setConverting(false)} />
      <EditLeadDialog lead={lead} open={editing} onOpenChange={setEditing} />
    </>
  );
}
