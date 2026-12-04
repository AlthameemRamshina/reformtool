/**
 * What can be done to a role from more than one place: copy its public link, close it,
 * reopen it.
 */
import { useAct } from '@/data';
import { setOpeningStatus } from '@/data/actions';
import type { Opening } from '@/domain/types';
import { confirm, toast } from '@/ui';
import { applyUrl } from './hiringLib';

/** Copy a role's public link, and say so. */
export async function copyApplyLink(tenantSlug: string, opening: Opening): Promise<void> {
  const url = applyUrl(tenantSlug, opening.slug);
  try {
    await navigator.clipboard.writeText(url);
    toast.success('Application link copied', { description: url });
  } catch {
    toast.error('Could not copy the link', { description: url });
  }
}

/** Close or reopen a role, after asking. Resolves true when it changed. */
export function useOpeningStatus(): (o: Opening) => Promise<boolean> {
  const run = useAct();
  return async (o) => {
    const closing = o.status === 'open';
    const ok = await confirm(
      closing
        ? { title: `Close ${o.title}?`, body: 'The public link stops taking applications. The candidates stay where they are.', confirmLabel: 'Close role' }
        : { title: `Reopen ${o.title}?`, body: 'The public link takes applications again.', confirmLabel: 'Reopen role' },
    );
    if (!ok) return false;
    const saved = await run(() => setOpeningStatus(o.id, closing ? 'closed' : 'open'), closing ? 'Role closed' : 'Role reopened');
    return !!saved;
  };
}
