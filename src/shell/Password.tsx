/** A new password for whoever is signed in. Only the database-backed app has passwords. */
import { useState } from 'react';
import { setPasswordLive, useAct } from '@/data';
import { Button, Dialog, Field, Input } from '@/ui';

export function PasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const run = useAct();
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const close = (o: boolean) => {
    if (!o) {
      setNext('');
      setAgain('');
      setError('');
    }
    onOpenChange(o);
  };
  const save = async () => {
    if (next.length < 10) return setError('Use at least 10 characters.');
    if (next !== again) return setError('The two do not match. Type the new password again.');
    if (await run(() => setPasswordLive(next), 'Password changed')) close(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      size="sm"
      title="Change your password"
      description="You stay signed in here. Other devices keep working until their sign-in runs out."
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={() => close(false)}>Cancel</Button>
          <Button variant="dark" type="submit" loading={run.pending}>
            Change password
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="New password" hint="At least 10 characters.">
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
        <Field label="New password, again" error={error || undefined}>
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
