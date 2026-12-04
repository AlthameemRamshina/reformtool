/**
 * Filters live in the URL, so a filtered list can be linked, saved as a favourite view and
 * survives a refresh.
 *
 *   const q = useQuery();
 *   q.get('stage')                    // '' when not set
 *   q.list('owner')                   // ['u1', 'u2'] from owner=u1,u2
 *   q.set({ stage: 'won', page: null })   // null, '' and [] remove the key
 *
 * `task` and `lead` belong to the drawers (see ./drawers) and are left alone by `clear`; so are the
 * keys that open a panel on one page (`receipt`, `shoot`, `candidate`, `expense`). None of them is a
 * filter, so none is stored in a favourite view.
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export type ParamPatch = Record<string, string | readonly string[] | null | undefined>;

/** Query keys that open a drawer rather than filter a list. */
export const DRAWER_KEYS = ['task', 'lead', 'receipt', 'shoot', 'candidate', 'expense'] as const;

export interface Query {
  params: URLSearchParams;
  /** One value, or '' when the key is not set. */
  get: (name: string) => string;
  /** A comma-separated value as a list. */
  list: (name: string) => string[];
  has: (name: string) => boolean;
  /** Change some keys and keep the rest. Replaces the history entry unless `push` is set. */
  set: (patch: ParamPatch, opts?: { push?: boolean }) => void;
  /** Remove every filter. Keys in `keep` (and the drawers) stay. */
  clear: (keep?: readonly string[]) => void;
  /** The filters as a query string, in a stable order, without the drawers: what a favourite view stores. */
  filterString: string;
  /** How many filter keys are set, not counting `ignore`. */
  activeCount: (ignore?: readonly string[]) => number;
}

/** A query string with its keys sorted and the drawer keys removed, so two orders of the same filters compare equal. */
export function normalizeQuery(query: string | URLSearchParams, drop: readonly string[] = DRAWER_KEYS): string {
  const p = typeof query === 'string' ? new URLSearchParams(query.replace(/^\?/, '')) : query;
  const pairs: Array<[string, string]> = [];
  p.forEach((value, key) => {
    if (value !== '' && !drop.includes(key)) pairs.push([key, value]);
  });
  pairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  return new URLSearchParams(pairs).toString();
}

export function applyPatch(current: URLSearchParams, patch: ParamPatch): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(patch)) {
    const text = value == null ? '' : typeof value === 'string' ? value : value.join(',');
    if (text === '') next.delete(key);
    else next.set(key, text);
  }
  return next;
}

export function useQuery(): Query {
  const [params, setParams] = useSearchParams();
  const set = useCallback(
    (patch: ParamPatch, opts?: { push?: boolean }) => {
      setParams((current) => applyPatch(current, patch), { replace: !opts?.push });
    },
    [setParams],
  );
  const clear = useCallback(
    (keep: readonly string[] = []) => {
      setParams(
        (current) => {
          const next = new URLSearchParams();
          current.forEach((value, key) => {
            if (keep.includes(key) || (DRAWER_KEYS as readonly string[]).includes(key)) next.set(key, value);
          });
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return useMemo<Query>(
    () => ({
      params,
      get: (name) => params.get(name) ?? '',
      list: (name) => (params.get(name) ?? '').split(',').filter(Boolean),
      has: (name) => (params.get(name) ?? '') !== '',
      set,
      clear,
      filterString: normalizeQuery(params),
      activeCount: (ignore = []) => {
        let n = 0;
        params.forEach((value, key) => {
          if (value !== '' && !ignore.includes(key) && !(DRAWER_KEYS as readonly string[]).includes(key)) n++;
        });
        return n;
      },
    }),
    [params, set, clear],
  );
}
