/**
 * Favourite views: any page's filters, saved to the sidebar with a live count.
 *
 * A page that wants its views counted registers how to count them:
 *
 *   // src/features/leads/filter.ts
 *   export const counters: Record<string, ViewCounter> = { '/leads': (v, params, now) => filterLeads(v, params, now).length };
 *
 * and `src/app/counters.ts` hands every feature's counters to `setCounters`. A page with no
 * counter can still be saved; it just shows no number.
 */
import { useState, type ReactElement } from 'react';
import { Star } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { saveView } from '@/data/actions';
import type { SavedView, TS } from '@/domain/types';
import { Button, Dialog, Field, Input, Segmented, Switch } from '@/ui';
import { cn } from '@/lib/util';
import { normalizeQuery } from './params';

/** How many rows a page shows for these filters, for this person. */
export type ViewCounter = (v: View, params: URLSearchParams, now: TS, path: string) => number;

let counters: Record<string, ViewCounter> = {};

/** Called once at start-up with every feature's counters, keyed by the page's path. A key ending in `/*` counts every page under it. */
export function setCounters(all: Record<string, ViewCounter>): void {
  counters = all;
}

function counterFor(path: string): ViewCounter | null {
  if (counters[path]) return counters[path];
  let best: string | null = null;
  for (const key of Object.keys(counters)) {
    if (!key.endsWith('/*')) continue;
    const prefix = key.slice(0, -1);
    if (path.startsWith(prefix) && (!best || key.length > best.length)) best = key;
  }
  return best ? counters[best] : null;
}

export function canCount(path: string): boolean {
  return counterFor(path) !== null;
}

/** The number beside a favourite view, or null when the page has no counter or the count fails. */
export function countView(v: View, view: Pick<SavedView, 'path' | 'query'>, now: TS): number | null {
  const fn = counterFor(view.path);
  if (!fn) return null;
  try {
    return fn(v, new URLSearchParams(view.query), now, view.path);
  } catch {
    return null;
  }
}

export const VIEW_COLORS = ['#E71C49', '#E0A100', '#12A594', '#6F5BE8', '#D6409F', '#3B82C4', '#261723'];

/** Is this the view the person is looking at now? */
export function isViewActive(view: Pick<SavedView, 'path' | 'query'>, pathname: string, search: string): boolean {
  return view.path === pathname && normalizeQuery(view.query) === normalizeQuery(search);
}

export interface SaveViewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Defaults to the page being looked at. */
  path?: string;
  query?: string;
  suggestedName?: string;
}

/** Save the filters in the URL as a favourite view. */
export function SaveViewDialog({ open, onOpenChange, path, query, suggestedName = '' }: SaveViewDialogProps) {
  const v = useView();
  const run = useAct();
  const location = useLocation();
  const [name, setName] = useState(suggestedName);
  const [color, setColor] = useState(VIEW_COLORS[0]);
  const [visibility, setVisibility] = useState<SavedView['visibility']>('private');
  const [showCount, setShowCount] = useState(true);
  const [tried, setTried] = useState(false);
  const targetPath = path ?? location.pathname;
  const targetQuery = normalizeQuery(query ?? location.search);
  const countable = canCount(targetPath);

  const change = (o: boolean) => {
    if (o) {
      setName(suggestedName);
      setTried(false);
    }
    onOpenChange(o);
  };
  const submit = async () => {
    setTried(true);
    if (!name.trim()) return;
    const saved = await run(() => saveView({ name, path: targetPath, query: targetQuery, color, visibility, pinned: true, showCount: countable && showCount }), 'Saved to your favourite views');
    if (saved) change(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={change}
      size="sm"
      title="Save as a favourite view"
      description={targetQuery ? 'The filters on this page are saved with it.' : 'No filters are set, so this saves the page as it is.'}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => change(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Save view
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" required error={tried && !name.trim() ? 'Name the view.' : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Hot Instagram leads" autoFocus maxLength={40} />
        </Field>
        <Field label="Colour">
          <div className="flex items-center gap-2" role="radiogroup" aria-label="Colour">
            {VIEW_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                onClick={() => setColor(c)}
                className={cn('ui-press size-7 rounded-full border-2 border-white', color === c ? 'shadow-[0_0_0_2px_var(--brand-ink)]' : 'shadow-[0_0_0_1px_var(--color-line)]')}
                style={{ background: c }}
              />
            ))}
          </div>
        </Field>
        <Field label="Who sees it" hint={visibility === 'team' ? 'People on the same boards or desk as you.' : visibility === 'everyone' ? 'Everyone in the workspace, with whatever their role lets them see.' : 'Only you.'}>
          <Segmented<SavedView['visibility']>
            value={visibility}
            onChange={setVisibility}
            options={[
              { value: 'private', label: 'Only me' },
              { value: 'team', label: 'My team' },
              { value: 'everyone', label: 'Everyone', disabled: !v.can('views.share') },
            ]}
          />
        </Field>
        {countable ? <Switch checked={showCount} onChange={setShowCount} label="Show a live count beside it" /> : null}
      </div>
    </Dialog>
  );
}

/** A toolbar button that saves the current filters. Put it at the end of a list's filter row. */
export function SaveViewButton({ suggestedName, children }: { suggestedName?: string; children?: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children ? (
        <span onClick={() => setOpen(true)}>{children}</span>
      ) : (
        <Button variant="ghost" size="sm" icon={Star} onClick={() => setOpen(true)}>
          Save view
        </Button>
      )}
      <SaveViewDialog open={open} onOpenChange={setOpen} suggestedName={suggestedName} />
    </>
  );
}
