import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from './Button';
import { Field, Input, Textarea } from './fields';
import { Dialog } from './overlays';

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  /** Default "Confirm". */
  confirmLabel?: string;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** The action destroys something: the confirm button turns red. */
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  /** The field's label. */
  label: string;
  body?: ReactNode;
  placeholder?: string;
  /** Text the field starts with. */
  initial?: string;
  /** An empty answer cannot be confirmed. */
  required?: boolean;
  multiline?: boolean;
  confirmLabel?: string;
  danger?: boolean;
}

type Request = { id: number; kind: 'confirm'; opts: ConfirmOptions; done: (v: boolean) => void } | { id: number; kind: 'prompt'; opts: PromptOptions; done: (v: string | null) => void };

let queue: Request[] = [];
let hosts = 0;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const push = (r: Request) => {
  queue = [...queue, r];
  emit();
};
const shift = (id: number) => {
  queue = queue.filter((r) => r.id !== id);
  emit();
};

/**
 * Asks before something that cannot be undone. Resolves true on confirm, false on cancel,
 * Escape or a click outside.
 *
 *   if (!(await confirm({ title: 'Delete this lead?', body: 'Its follow-ups go too.', confirmLabel: 'Delete', danger: true }))) return;
 */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  if (hosts === 0) {
    // No host on the page (a test, a bare public page): ask the browser.
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(opts.title) : false;
    return Promise.resolve(ok);
  }
  return new Promise((resolve) => push({ id: ++seq, kind: 'confirm', opts, done: resolve }));
}

/**
 * Asks for one line (or one paragraph) of text. Resolves the trimmed text, or null when cancelled.
 *
 *   const reason = await promptText({ title: 'Drop this task', label: 'Why', required: true, multiline: true });
 */
export function promptText(opts: PromptOptions): Promise<string | null> {
  if (hosts === 0) {
    const v = typeof window !== 'undefined' && typeof window.prompt === 'function' ? window.prompt(`${opts.title}\n${opts.label}`, opts.initial ?? '') : null;
    return Promise.resolve(v == null ? null : v.trim());
  }
  return new Promise((resolve) => push({ id: ++seq, kind: 'prompt', opts, done: resolve }));
}

/** Draws the dialogs of confirm() and promptText(). Mounted once by KitProvider. */
export function ConfirmHost() {
  const current = useSyncExternalStore(
    subscribe,
    () => queue[0] ?? null,
    () => null,
  );
  useEffect(() => {
    hosts++;
    return () => {
      hosts--;
    };
  }, []);
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setText(current?.kind === 'prompt' ? (current.opts.initial ?? '') : '');
    setTouched(false);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) return null;

  const cancel = () => {
    if (current.kind === 'confirm') current.done(false);
    else current.done(null);
    shift(current.id);
  };
  const accept = () => {
    if (current.kind === 'confirm') {
      current.done(true);
    } else {
      const v = text.trim();
      if (current.opts.required && !v) {
        setTouched(true);
        return;
      }
      current.done(v);
    }
    shift(current.id);
  };

  const o = current.opts;
  const missing = current.kind === 'prompt' && !!current.opts.required && touched && !text.trim();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && cancel()}
      title={o.title}
      size="sm"
      onSubmit={accept}
      footer={
        <>
          <Button variant="ghost" onClick={cancel}>
            {current.kind === 'confirm' ? (current.opts.cancelLabel ?? 'Cancel') : 'Cancel'}
          </Button>
          <Button type="submit" variant={o.danger ? 'danger' : 'dark'} autoFocus={current.kind === 'confirm'}>
            {o.confirmLabel ?? (current.kind === 'confirm' ? 'Confirm' : 'Save')}
          </Button>
        </>
      }
    >
      {o.body ? <div className="text-base text-ink2">{o.body}</div> : null}
      {current.kind === 'prompt' ? (
        <Field label={current.opts.label} required={current.opts.required} error={missing ? 'This cannot be left empty.' : undefined} className={o.body ? 'mt-3.5' : undefined}>
          {current.opts.multiline ? (
            <Textarea autoFocus value={text} placeholder={current.opts.placeholder} onChange={(e) => setText(e.target.value)} />
          ) : (
            <Input autoFocus value={text} placeholder={current.opts.placeholder} onChange={(e) => setText(e.target.value)} />
          )}
        </Field>
      ) : null}
    </Dialog>
  );
}
