/**
 * Sign-in, with a database behind the app: an email and a password, checked by Supabase.
 *
 * Nobody signs up here. A person is added in Settings → People and access, and their first
 * password is set for them (scripts/accounts.mjs); they can change it from the menu under
 * their name once they are in.
 */
import { useState } from 'react';
import { ArrowRight, KeyRound, Mail } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { errorMessage, signInLive } from '@/data';
import { Button, Field, Input } from '@/ui';

export function SignInLive() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // What is wrong, and which box it is said under: the email's own problems under the email, everything else under the password.
  const [error, setError] = useState<{ at: 'email' | 'password'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const from = (location.state as { from?: string } | null)?.from;

  const submit = async () => {
    if (busy) return;
    if (!email.trim()) return setError({ at: 'email', text: 'Enter your work email.' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError({ at: 'email', text: 'That does not look like an email address.' });
    if (!password) return setError({ at: 'password', text: 'Enter your password.' });
    setBusy(true);
    setError(null);
    try {
      await signInLive(email, password);
      navigate(from && from !== '/sign-in' ? from : '/', { replace: true });
    } catch (e) {
      setError({ at: 'password', text: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-bg px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="grid size-11 place-items-center rounded-[12px] bg-ink text-[16px] font-bold text-white">
          W<span className="text-here">.</span>
        </div>
        <h1 className="mt-6 text-[26px] leading-tight font-semibold tracking-[-0.02em]">Sign in to your workspace</h1>
        <p className="mt-2 text-md text-ink2">Your agency’s projects, boards and tasks, in one place.</p>
        <form
          className="mt-7 flex flex-col gap-3 rounded-card border border-line bg-white p-[18px] shadow-card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Work email" error={error?.at === 'email' ? error.text : undefined}>
            <Input
              type="email"
              name="email"
              autoComplete="username"
              autoFocus
              placeholder="you@agency.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
              left={<Mail size={15} className="text-ink3" />}
            />
          </Field>
          <Field label="Password" error={error?.at === 'password' ? error.text : undefined}>
            <Input
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              left={<KeyRound size={15} className="text-ink3" />}
            />
          </Field>
          <Button variant="primary" type="submit" iconRight={ArrowRight} loading={busy} disabled={busy}>
            Sign in
          </Button>
          <p className="text-xs text-ink3">No account, or a forgotten password? Ask whoever runs the workspace: they add people and reset passwords.</p>
        </form>
      </div>
    </div>
  );
}
