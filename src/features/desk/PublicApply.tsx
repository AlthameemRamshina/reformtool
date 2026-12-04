/**
 * /apply/:tenantSlug/:openingSlug — the public application page of one role.
 *
 * Outside the shell: nobody is signed in, the agency's own colours are applied to this
 * page only, and it is laid out for a phone. It says plainly when the role is closed, when
 * the link leads nowhere, and when the same phone number has already applied.
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { CircleCheck, Lock, SearchX, Send } from 'lucide-react';
import { errorMessage, store } from '@/data';
import { applyToOpening, openingBySlug } from '@/data/actions';
import { RepoError } from '@/domain/types';
import { firstName, normalizePhone } from '@/lib/util';
import { applyBrand, Banner, Button, EmptyState, Field, Input, Spinner, Textarea } from '@/ui';
import { linkError } from './common';

interface Errors {
  name?: string;
  phone?: string;
  email?: string;
  portfolioUrl?: string;
  resumeUrl?: string;
}

export default function PublicApply() {
  const { tenantSlug = '', openingSlug = '' } = useParams();
  const data = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  // Read again whenever the data changes: a role closed while the form is open closes the form.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const opening = useMemo(() => (data.ready ? openingBySlug(tenantSlug, openingSlug) : null), [data.tables, data.ready, tenantSlug, openingSlug]);

  const root = useRef<HTMLDivElement>(null);
  const brand = opening?.workspace.brand;
  const brandKey = brand ? [brand.action, brand.ink, brand.here, brand.focus, brand.soft].join('|') : '';
  useLayoutEffect(() => {
    if (brand && root.current) applyBrand(brand, root.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandKey]);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [experience, setExperience] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [resumeUrl, setResumeUrl] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const [stage, setStage] = useState<'form' | 'sent' | 'duplicate'>('form');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (!name.trim()) next.name = 'Enter your name.';
    if (normalizePhone(phone).length < 8) next.phone = 'Enter a phone number with its country or area code.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    if (linkError(portfolioUrl)) next.portfolioUrl = linkError(portfolioUrl);
    if (linkError(resumeUrl)) next.resumeUrl = linkError(resumeUrl);
    setErrors(next);
    setFailure('');
    if (Object.keys(next).length) return;
    setSending(true);
    try {
      await applyToOpening(tenantSlug, openingSlug, { name, phone, email, city, experience, portfolioUrl, resumeUrl });
      setStage('sent');
    } catch (err) {
      if (err instanceof RepoError && err.code === 'conflict') setStage('duplicate');
      else setFailure(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const ws = opening?.workspace;

  return (
    <div ref={root} className="min-h-screen bg-bg text-ink">
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-5 px-4 py-8 sm:py-12">
        {!data.ready ? (
          <div className="grid place-items-center py-24">
            <Spinner size={22} label="Loading the role" />
          </div>
        ) : !opening || !ws ? (
          <div className="rounded-card border border-line bg-white p-6 shadow-card">
            <EmptyState icon={SearchX} title="This role is not listed" body="The link may be old or mistyped. Ask whoever sent it to you for a new one." />
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3">
              {ws.logoUrl ? (
                <img src={ws.logoUrl} alt={ws.name} className="h-9 w-auto" />
              ) : (
                <span className="text-[15px] font-bold tracking-[0.08em]" aria-label={ws.name}>
                  {ws.wordmark[0]} <span className="text-action">{ws.wordmark[1]}</span>
                </span>
              )}
              <span className="ml-auto text-xs text-ink3">Careers</span>
            </header>

            <section className="rounded-card border border-line bg-white p-5 shadow-card sm:p-6">
              <p className="text-xs font-semibold tracking-[0.06em] text-ink3 uppercase">{ws.name} is hiring</p>
              <h1 className="mt-1 text-2xl leading-tight font-semibold tracking-[-0.015em]">{opening.title}</h1>
              {opening.description ? <p className="mt-2.5 text-md whitespace-pre-wrap text-ink2">{opening.description}</p> : null}
            </section>

            {stage === 'sent' ? (
              <section className="rounded-card border border-line bg-white p-6 shadow-card" role="status">
                <EmptyState
                  icon={CircleCheck}
                  title={`Thank you, ${firstName(name.trim()) || 'your application is in'}`}
                  body={`Your application for ${opening.title} has reached ${ws.name}. They will get in touch if it is a fit. You can close this page.`}
                />
              </section>
            ) : stage === 'duplicate' ? (
              <section className="flex flex-col gap-3 rounded-card border border-line bg-white p-5 shadow-card sm:p-6">
                <Banner tone="warn" title="You have already applied for this role">
                  An application with this phone number is already in. There is no need to send it again: {ws.name} has it.
                </Banner>
                <div>
                  <Button onClick={() => setStage('form')}>Apply with a different number</Button>
                </div>
              </section>
            ) : !opening.open ? (
              <section className="rounded-card border border-line bg-white p-6 shadow-card">
                <EmptyState icon={Lock} title="This role is closed" body={`${ws.name} is no longer taking applications for ${opening.title}.`} />
              </section>
            ) : (
              <form noValidate onSubmit={submit} aria-label={`Apply for ${opening.title}`} className="flex flex-col gap-3.5 rounded-card border border-line bg-white p-5 shadow-card sm:p-6">
                <h2 className="text-lg font-semibold">Apply</h2>
                <Field label="Full name" required error={errors.name}>
                  <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </Field>
                <Field label="Phone" required error={errors.phone} hint="With the country code, for example +91.">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" />
                </Field>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <Field label="Email" error={errors.email}>
                    <Input value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" autoComplete="email" />
                  </Field>
                  <Field label="City">
                    <Input value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" />
                  </Field>
                </div>
                <Field label="Experience" hint="How long you have done this work, and where.">
                  <Textarea value={experience} onChange={(e) => setExperience(e.target.value)} rows={3} />
                </Field>
                <Field label="Portfolio link" error={errors.portfolioUrl}>
                  <Input value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} placeholder="https://" inputMode="url" />
                </Field>
                <Field label="CV link" error={errors.resumeUrl} hint="A link to your CV on Drive or similar. Make sure anyone with the link can open it.">
                  <Input value={resumeUrl} onChange={(e) => setResumeUrl(e.target.value)} placeholder="https://" inputMode="url" />
                </Field>
                {failure ? <Banner tone="bad" title="Your application was not sent">{failure}</Banner> : null}
                <Button type="submit" variant="primary" icon={Send} loading={sending} className="mt-1 self-stretch sm:self-start">
                  Send application
                </Button>
                <p className="text-xs text-ink3">Your details go to {ws.name} and are used only to consider you for this role.</p>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
