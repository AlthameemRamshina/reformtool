import { useMemo, type ReactNode } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ISODate } from '@/lib/dates';
import { ConfirmHost } from './confirm';
import { KitCtx, type KitValue } from './context';
import { Toaster } from './toast';

export interface KitProviderProps {
  /** The workspace's "today" (tenant timezone, time travel included). Calendars mark it. */
  today?: ISODate;
  /** Mount the confirm dialog host and the toaster. Default true: mount KitProvider once, at the root. */
  hosts?: boolean;
  children: ReactNode;
}

/**
 * Mount once around the app. Gives every calendar the workspace's today, shares one
 * tooltip delay across the page, and hosts confirm(), promptText() and toast().
 */
export function KitProvider({ today, hosts = true, children }: KitProviderProps) {
  const value = useMemo<KitValue>(() => ({ today: today ?? null, tooltips: true }), [today]);
  return (
    <KitCtx.Provider value={value}>
      <TooltipPrimitive.Provider delayDuration={450} skipDelayDuration={350}>
        {children}
        {hosts ? (
          <>
            <ConfirmHost />
            <Toaster />
          </>
        ) : null}
      </TooltipPrimitive.Provider>
    </KitCtx.Provider>
  );
}
