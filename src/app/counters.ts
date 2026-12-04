/**
 * How each list counts its favourite views. Each feature owns its own filter and exports
 * `counters` from its `filter.ts`; they are gathered here because the sidebar needs them
 * before the feature's pages have been fetched. Keep these modules free of React.
 */
import { counters as billing } from '@/features/billing/filter';
import { counters as clients } from '@/features/clients/filter';
import { counters as leads } from '@/features/leads/filter';
import { counters as projects } from '@/features/projects/filter';
import type { ViewCounter } from '@/shell/views';

export const COUNTERS: Record<string, ViewCounter> = { ...leads, ...projects, ...clients, ...billing };
