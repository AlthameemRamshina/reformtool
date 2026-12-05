/**
 * A person's way in, as the workspace's owner looks after it: whether they have a sign-in,
 * whether a password has been set for it, and the button that sets one.
 *
 * Only the database-backed app has passwords, and only an owner is shown any of this:
 * setting someone's password is as good as signing in as them. The password typed here goes
 * to the database and nowhere else: it is not kept, logged or shown again, and the owner
 * hands it to the person themselves. The person changes it from their own menu afterwards.
 */
import { useCallback, useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { isRemote, setSignInLive, signInsLive, useAct, useView, type SignIn, type View } from '@/data';
import { notePasswordSet } from '@/data/actions';
import type { ID, Member } from '@/domain/types';
import { Button, Dialog, Field, Input, Pill } from '@/ui';

/** Is the viewer the one who looks after sign-ins here? */
export function looksAfterSignIns(v: View): boolean {
  return isRemote() && v.session.role.system === 'owner';
}

export interface SignIns {
  /** Null until the first answer, and when the viewer is not shown sign-ins at all. */
  of: (userId: ID) => SignIn | null;
  reload: () => void;
}

/** Everybody's sign-in, for the owner. Asked for once, and again after one is changed. */
export function useSignIns(): SignIns {
  const v = useView();
  const on = looksAfterSignIns(v);
  const [rows, setRows] = useState<Map<ID, SignIn> | null>(null);
  const [turn, setTurn] = useState(0);
  // People added since the last look need looking up again.
  const seats = v.members.length;
  useEffect(() => {
    if (!on) return;
    let alive = true;
    signInsLive().then(
      (list) => alive && setRows(new Map(list.map((s) => [s.userId, s]))),
      // Not being told is not a reason to stop the page: the pills stay away and the button still works.
      () => alive && setRows(null),
    );
    return () => {
      alive = false;
    };
  }, [on, turn, seats]);
  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { of: (userId) => (on ? (rows?.get(userId) ?? null) : null), reload };
}

export function signInWords(s: SignIn | null, left: boolean): { text: string; tone: 'ok' | 'warn' | 'neutral' } | null {
  if (!s) return null;
  if (left) return { text: 'Cannot sign in', tone: 'neutral' };
  if (s.password) return { text: 'Can sign in', tone: 'ok' };
  return { text: s.account ? 'No password yet' : 'No sign-in yet', tone: 'warn' };
}

export function SignInPill({ signIn, left }: { signIn: SignIn | null; left: boolean }) {
  const w = signInWords(signIn, left);
  return w ? <Pill tone={w.tone}>{w.text}</Pill> : null;
}

/** The owner types a password for someone, twice. */
export function SetPasswordDialog({ member, open, onClose, onDone }: { member: Member; open: boolean; onClose: () => void; onDone: () => void }) {
  const v = useView();
  const run = useAct();
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const name = v.name(member.userId);
  const first = name.split(' ')[0] ?? name;
  const email = v.user(member.userId)?.email ?? '';
  const mine = member.userId === v.me;
  const close = () => {
    setNext('');
    setAgain('');
    setError('');
    onClose();
  };
  const save = async () => {
    if (next.length < 10) return setError('Use at least 10 characters.');
    if (next.length > 72) return setError('Use 72 characters at most.');
    if (next !== again) return setError('The two do not match. Type the password again.');
    const set = await run(() => setSignInLive(member.userId, next), (r) => (mine ? 'Your password is changed' : `${first} can now sign in with ${r.email}`));
    if (!set) return;
    close();
    onDone();
    // The note for the audit log. If it does not save, the password is still set.
    void notePasswordSet(member.userId, set.created).catch(() => {});
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      size="sm"
      title={mine ? 'Set your password' : `Set ${first}’s password`}
      description={
        mine
          ? 'You stay signed in here.'
          : `${first} signs in with ${email || 'their email address'} and this password. Tell them the password yourself: it is not emailed, and it is not shown again. They can change it from their own menu once they are in.`
      }
      onSubmit={() => void save()}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="dark" type="submit" loading={run.pending}>
            Set password
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Password" hint="At least 10 characters.">
          <Input
            type="password"
            autoComplete="new-password"
            autoFocus
            value={next}
            onChange={(e) => {
              setNext(e.target.value);
              setError('');
            }}
          />
        </Field>
        <Field label="Password, again" error={error || undefined}>
          <Input
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => {
              setAgain(e.target.value);
              setError('');
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}

/** In a person's drawer: how they sign in, and the button that sets their password. */
export function SignInSection({ member, signIn, onChanged }: { member: Member; signIn: SignIn | null; onChanged: () => void }) {
  const v = useView();
  const [setting, setSetting] = useState(false);
  if (!looksAfterSignIns(v)) return null;
  const name = v.name(member.userId);
  const first = name.split(' ')[0] ?? name;
  const email = v.user(member.userId)?.email ?? '';
  const left = member.status === 'deactivated';
  return (
    <section aria-label="Sign-in" className="flex flex-col gap-2">
      <div className="h-sec">How they sign in</div>
      <div className="flex flex-wrap items-center gap-2 rounded-pop border border-line px-3 py-2.5">
        <span className="min-w-0 flex-1 text-sm text-ink2">
          {email ? (
            <>
              With <b className="font-semibold break-all text-ink">{email}</b> and a password.
            </>
          ) : (
            'No email address yet: it is what they sign in with.'
          )}
        </span>
        <SignInPill signIn={signIn} left={left} />
        <Button size="sm" icon={KeyRound} disabled={left || !email} onClick={() => setSetting(true)}>
          {signIn?.password ? 'Set a new password' : 'Set password'}
        </Button>
      </div>
      <p className="text-xs text-ink3">
        {left
          ? `${first} has left and cannot sign in.`
          : signIn?.password
            ? `Setting a new one signs ${member.userId === v.me ? 'nobody' : first} out everywhere else.`
            : `${first} cannot sign in until a password is set. You choose it and tell them; they can change it afterwards.`}
      </p>
      <SetPasswordDialog member={member} open={setting} onClose={() => setSetting(false)} onDone={onChanged} />
    </section>
  );
}
