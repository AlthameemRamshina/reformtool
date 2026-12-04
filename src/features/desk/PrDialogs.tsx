/**
 * The PR tracker's three forms: a feature's pitch and coverage, a new feature, and a
 * media contact. All of them need `pr.edit`; a feature's also need the right to edit that
 * task, and the action checks both again.
 */
import { useEffect, useMemo, useState } from 'react';
import { useAct, useView } from '@/data';
import { createTask, moveTask, saveMediaContact, updateTask } from '@/data/actions';
import type { ID, ISODate, MediaContact, MonthKey } from '@/domain/types';
import { fmtMonth, monthEnd } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { Banner, Button, Combobox, DateInput, Dialog, Field, Input, Select, Textarea, type ComboOption } from '@/ui';
import { linkError } from './common';
import { outletKey, prBoardIds, type Feature } from './prLib';

/** The media list as a picker: choosing someone fills the publication and the journalist. */
function ContactPicker({ publication, journalist, onPick }: { publication: string; journalist: string; onPick: (c: MediaContact) => void }) {
  const v = useView();
  const contacts = useMemo(() => sortBy(v.mediaContacts.filter((c) => !c.archivedAt), (c) => c.outlet, (c) => c.name), [v.mediaContacts]);
  const options = useMemo<ComboOption[]>(() => contacts.map((c) => ({ value: c.id, label: c.name, sub: [c.outlet, c.beat].filter(Boolean).join(' · '), keywords: c.outlet })), [contacts]);
  const current = contacts.find((c) => outletKey(c.outlet) === outletKey(publication) && outletKey(c.name) === outletKey(journalist));
  if (!contacts.length) return null;
  return (
    <Field label="From the media list" hint="Fills the publication and the journalist." className="col-span-2">
      <Combobox
        value={current?.id ?? null}
        onChange={(id) => {
          const c = contacts.find((x) => x.id === id);
          if (c) onPick(c);
        }}
        options={options}
        searchable
        placeholder="Choose a journalist"
      />
    </Field>
  );
}

// ---------------------------------------------------------------- pitch and coverage

interface CoverageErrors {
  publication?: string;
  dates?: string;
  url?: string;
  screenshotUrl?: string;
}

export function CoverageDialog({ feature, onClose }: { feature: Feature | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [publication, setPublication] = useState('');
  const [journalist, setJournalist] = useState('');
  const [pitchedOn, setPitchedOn] = useState<ISODate | ''>('');
  const [publishedOn, setPublishedOn] = useState<ISODate | ''>('');
  const [url, setUrl] = useState('');
  const [screenshotUrl, setScreenshotUrl] = useState('');
  const [errors, setErrors] = useState<CoverageErrors>({});

  const id = feature?.id ?? null;
  useEffect(() => {
    if (!feature) return;
    setPublication(feature.pr.publication);
    setJournalist(feature.pr.journalist);
    setPitchedOn(feature.pr.pitchedOn ?? '');
    setPublishedOn(feature.pr.publishedOn ?? '');
    setUrl(feature.pr.url);
    setScreenshotUrl(feature.pr.screenshotUrl);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const doneStage = feature ? v.stagesOf(feature.boardId).find((s) => s.kind === 'done') : undefined;
  const willFinish = !!feature && !feature.completedAt && !!publishedOn;

  const save = async () => {
    if (!feature) return;
    const next: CoverageErrors = {};
    if (publishedOn && !publication.trim()) next.publication = 'Enter the publication it ran in.';
    if (pitchedOn && publishedOn && pitchedOn > publishedOn) next.dates = 'It cannot be published before it was pitched. Check the two dates.';
    if (linkError(url)) next.url = linkError(url);
    if (linkError(screenshotUrl)) next.screenshotUrl = linkError(screenshotUrl);
    setErrors(next);
    if (Object.keys(next).length) return;
    const pr = { publication: publication.trim(), journalist: journalist.trim(), pitchedOn: pitchedOn || null, publishedOn: publishedOn || null, url: url.trim(), screenshotUrl: screenshotUrl.trim() };
    const saved = await run(
      async () => {
        const row = await updateTask(feature.id, { pr });
        // A published feature is a delivered one: the card goes to its last stage, so the client's count agrees with the log.
        return pr.publishedOn && !row.completedAt && doneStage ? moveTask(feature.id, doneStage.id) : row;
      },
      pr.publishedOn ? 'Coverage logged' : pr.pitchedOn ? 'Pitch logged' : 'Feature saved',
    );
    if (saved) onClose();
  };

  return (
    <Dialog
      open={!!feature}
      onOpenChange={(o) => !o && onClose()}
      title="Pitch and coverage"
      description={feature ? `${feature.title} · ${v.clientLabel(feature.clientId)?.name ?? 'No client'}` : undefined}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <ContactPicker
          publication={publication}
          journalist={journalist}
          onPick={(c) => {
            setPublication(c.outlet);
            setJournalist(c.name);
          }}
        />
        <Field label="Publication" error={errors.publication}>
          <Input value={publication} onChange={(e) => setPublication(e.target.value)} />
        </Field>
        <Field label="Journalist">
          <Input value={journalist} onChange={(e) => setJournalist(e.target.value)} />
        </Field>
        <Field label="Pitched on" error={errors.dates}>
          <DateInput value={pitchedOn} onChange={setPitchedOn} max={v.today} clearable placeholder="Not pitched yet" />
        </Field>
        <Field label="Published on">
          <DateInput value={publishedOn} onChange={setPublishedOn} max={v.today} clearable placeholder="Not published yet" />
        </Field>
        <Field label="Link to the feature" error={errors.url} className="col-span-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
        <Field label="Screenshot link" error={errors.screenshotUrl} hint="A link to the screenshot or the scan, kept with the client’s files." className="col-span-2">
          <Input value={screenshotUrl} onChange={(e) => setScreenshotUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
        {willFinish ? (
          <Banner tone="info" className="col-span-2">
            Saving a published date moves the card to {doneStage ? `“${doneStage.name}”` : 'its last stage'}, so it counts as delivered for {feature ? fmtMonth(feature.workMonth) : 'its month'}.
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a new feature

interface FeatureErrors {
  clientId?: string;
  title?: string;
  dueOn?: string;
}

export function FeatureDialog({ open, onOpenChange, month, clientId: startClient }: { open: boolean; onOpenChange: (open: boolean) => void; month: MonthKey; clientId?: ID | null }) {
  const v = useView();
  const run = useAct();
  // A feature cannot be promised for a month already gone: it counts toward this one.
  const workMonth = month >= v.month ? month : v.month;
  const boards = useMemo(() => {
    const ids = prBoardIds(v);
    return sortBy(v.activeBoards.filter((b) => ids.has(b.id)), (b) => b.position);
  }, [v]);
  const mayAssign = v.scope('tasks.assign') !== 'none';

  const [clientId, setClientId] = useState<ID | null>(null);
  const [title, setTitle] = useState('');
  const [boardId, setBoardId] = useState('');
  const [publication, setPublication] = useState('');
  const [journalist, setJournalist] = useState('');
  const [dueOn, setDueOn] = useState<ISODate | ''>('');
  const [ownerId, setOwnerId] = useState<ID | null>(null);
  const [errors, setErrors] = useState<FeatureErrors>({});

  useEffect(() => {
    if (!open) return;
    setClientId(startClient ?? null);
    setTitle('');
    setBoardId(boards[0]?.id ?? '');
    setPublication('');
    setJournalist('');
    setDueOn(monthEnd(workMonth) >= v.today ? monthEnd(workMonth) : v.today);
    setOwnerId(v.me);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const clients = useMemo<ComboOption[]>(() => sortBy(v.clients.filter((c) => !c.archivedAt), (c) => c.name).map((c) => ({ value: c.id, label: c.name, tone: c.tone, avatar: true })), [v.clients]);

  const save = async () => {
    const next: FeatureErrors = {};
    if (!clientId) next.clientId = 'Choose the client.';
    if (!title.trim()) next.title = 'Say what the feature is.';
    if (!dueOn) next.dueOn = 'Choose a due date.';
    setErrors(next);
    if (Object.keys(next).length || !clientId || !dueOn || !boardId) return;
    const saved = await run(
      () =>
        createTask({
          title,
          clientId,
          boardId,
          type: 'PR feature',
          origin: 'manual',
          dueOn,
          workMonth,
          people: { owner: ownerId },
          pr: { publication: publication.trim(), journalist: journalist.trim(), pitchedOn: null, publishedOn: null, url: '', screenshotUrl: '' },
        }),
      'Feature added',
    );
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a feature"
      description={`Outside the client’s plan. It counts toward ${fmtMonth(workMonth)} and starts in “to pitch”.`}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Add feature
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="Client" required error={errors.clientId}>
          <Combobox value={clientId} onChange={setClientId} options={clients} searchable placeholder="Choose a client" />
        </Field>
        <Field label="Due" required error={errors.dueOn}>
          <DateInput value={dueOn} onChange={setDueOn} min={v.today} />
        </Field>
        <Field label="Feature" required error={errors.title} className="col-span-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The story being pitched" />
        </Field>
        <ContactPicker
          publication={publication}
          journalist={journalist}
          onPick={(c) => {
            setPublication(c.outlet);
            setJournalist(c.name);
          }}
        />
        <Field label="Publication">
          <Input value={publication} onChange={(e) => setPublication(e.target.value)} />
        </Field>
        <Field label="Journalist">
          <Input value={journalist} onChange={(e) => setJournalist(e.target.value)} />
        </Field>
        {boards.length > 1 ? (
          <Field label="Board">
            <Select value={boardId} onChange={setBoardId} options={boards.map((b) => ({ value: b.id, label: b.name }))} />
          </Field>
        ) : null}
        {mayAssign ? (
          <Field label="Owner" hint="Who pitches it.">
            <AssigneePicker value={ownerId} onChange={setOwnerId} boardId={boardId || null} clientId={clientId} date={dueOn || undefined} clearable />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a media contact

export function ContactDialog({ open, onOpenChange, contact }: { open: boolean; onOpenChange: (open: boolean) => void; contact?: MediaContact | null }) {
  const run = useAct();
  const [outlet, setOutlet] = useState('');
  const [name, setName] = useState('');
  const [beat, setBeat] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ outlet?: string; name?: string; email?: string }>({});

  const editId = contact?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setOutlet(contact?.outlet ?? '');
    setName(contact?.name ?? '');
    setBeat(contact?.beat ?? '');
    setEmail(contact?.email ?? '');
    setPhone(contact?.phone ?? '');
    setNotes(contact?.notes ?? '');
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const save = async () => {
    const next: typeof errors = {};
    if (!outlet.trim()) next.outlet = 'Enter the publication.';
    if (!name.trim()) next.name = 'Enter the journalist’s name.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const saved = await run(() => saveMediaContact({ id: contact?.id, outlet, name, beat, email, phone, notes }), contact ? 'Contact saved' : 'Contact added');
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={contact ? 'Edit the contact' : 'Add a media contact'}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {contact ? 'Save contact' : 'Add contact'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="Publication" required error={errors.outlet}>
          <Input value={outlet} onChange={(e) => setOutlet(e.target.value)} autoFocus />
        </Field>
        <Field label="Journalist" required error={errors.name}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Beat" hint="What they write about." className="col-span-2">
          <Input value={beat} onChange={(e) => setBeat(e.target.value)} />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        </Field>
        <Field label="Notes" hint="How they like to be pitched." className="col-span-2">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </Field>
      </div>
    </Dialog>
  );
}
