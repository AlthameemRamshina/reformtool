/**
 * Add a candidate by hand (a referral, a CV that came by email), or correct the details
 * of one already in. The phone number identifies an application and is not changed here.
 */
import { useEffect, useState } from 'react';
import { useAct, useView } from '@/data';
import { addCandidate, updateCandidate } from '@/data/actions';
import type { Candidate, Opening } from '@/domain/types';
import { fmtPhone, normalizePhone } from '@/lib/util';
import { Button, Dialog, Field, Input, Select, Textarea } from '@/ui';
import { linkError } from './common';

interface Errors {
  name?: string;
  phone?: string;
  email?: string;
  portfolioUrl?: string;
  resumeUrl?: string;
}

export function CandidateDialog({ open, onOpenChange, opening, candidate }: { open: boolean; onOpenChange: (open: boolean) => void; opening: Opening; candidate?: Candidate | null }) {
  const v = useView();
  const run = useAct();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [experience, setExperience] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [resumeUrl, setResumeUrl] = useState('');
  const [source, setSource] = useState<'referral' | 'manual'>('manual');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Errors>({});

  const editId = candidate?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setName(candidate?.name ?? '');
    setPhone(candidate ? fmtPhone(candidate.phone) : '');
    setEmail(candidate?.email ?? '');
    setCity(candidate?.city ?? '');
    setExperience(candidate?.experience ?? '');
    setPortfolioUrl(candidate?.portfolioUrl ?? '');
    setResumeUrl(candidate?.resumeUrl ?? '');
    setSource('manual');
    setNotes(candidate?.notes ?? '');
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const save = async () => {
    const next: Errors = {};
    if (!name.trim()) next.name = 'Enter the name.';
    if (!candidate && normalizePhone(phone).length < 8) next.phone = 'Enter a phone number with its country or area code.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    if (linkError(portfolioUrl)) next.portfolioUrl = linkError(portfolioUrl);
    if (linkError(resumeUrl)) next.resumeUrl = linkError(resumeUrl);
    setErrors(next);
    if (Object.keys(next).length) return;
    const saved = candidate
      ? await run(() => updateCandidate(candidate.id, { name: name.trim(), email: email.trim(), city: city.trim(), experience: experience.trim(), portfolioUrl: portfolioUrl.trim(), resumeUrl: resumeUrl.trim() }), 'Details saved')
      : await run(() => addCandidate({ openingId: opening.id, name, phone, email, city, experience, portfolioUrl, resumeUrl, source, notes }), `${name.trim()} added to ${opening.title}`);
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={candidate ? 'Edit the details' : `Add a candidate for ${opening.title}`}
      description={candidate ? undefined : `They start in Applied. ${v.tenant.name} does not message them.`}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {candidate ? 'Save details' : 'Add candidate'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="Name" required error={errors.name}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Phone" required={!candidate} error={errors.phone} hint={candidate ? 'The phone number identifies the application and cannot be changed.' : 'With the country code.'}>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} disabled={!!candidate} inputMode="tel" placeholder="+91" />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" />
        </Field>
        <Field label="City">
          <Input value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <Field label="Experience" className="col-span-2">
          <Input value={experience} onChange={(e) => setExperience(e.target.value)} placeholder="Three years at a studio" />
        </Field>
        <Field label="Portfolio link" error={errors.portfolioUrl}>
          <Input value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
        <Field label="CV link" error={errors.resumeUrl}>
          <Input value={resumeUrl} onChange={(e) => setResumeUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
        {candidate ? null : (
          <>
            <Field label="How they came in">
              <Select
                value={source}
                onChange={setSource}
                options={[
                  { value: 'manual', label: 'Added by hand' },
                  { value: 'referral', label: 'Referral' },
                ]}
              />
            </Field>
            <Field label="Notes" className="col-span-2">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}
