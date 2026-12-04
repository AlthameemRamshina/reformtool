import { createContext, useContext } from 'react';
import type { ISODate } from '@/lib/dates';

export interface KitValue {
  today: ISODate | null;
  /** True under a KitProvider, which already holds the shared tooltip provider. */
  tooltips: boolean;
}

export const KitCtx = createContext<KitValue>({ today: null, tooltips: false });

/** The machine's own calendar date. Used only when no KitProvider supplies the workspace's. */
export function systemToday(): ISODate {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Today as the kit sees it: an explicit date, else the KitProvider's, else the machine's. */
export function useToday(override?: ISODate): ISODate {
  const ctx = useContext(KitCtx);
  return override ?? ctx.today ?? systemToday();
}

export function useHasTooltipProvider(): boolean {
  return useContext(KitCtx).tooltips;
}
