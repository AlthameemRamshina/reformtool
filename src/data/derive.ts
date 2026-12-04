/**
 * Small lookups both the read side (view.ts) and the write side (actions) need, so the two
 * can never disagree about what a working day or a board's stage order is.
 */
import type { Holiday, ID, Member, Shift, Stage, StageKind } from '@/domain/types';
import type { WorkCalendar } from '@/domain/plans';
import { sortStages } from '@/domain/tasks';

export function defaultShift(shifts: Shift[]): Shift | null {
  const live = shifts.filter((s) => !s.archivedAt);
  return live.find((s) => s.isDefault) ?? live[0] ?? null;
}

export function shiftFor(member: Pick<Member, 'shiftId'> | undefined, shifts: Shift[]): Shift | null {
  const own = member?.shiftId ? shifts.find((s) => s.id === member.shiftId && !s.archivedAt) : undefined;
  return own ?? defaultShift(shifts);
}

/** A working calendar from a shift's weekly offs and the holiday list. */
export function calendarOf(shift: Shift | null, holidays: Holiday[]): WorkCalendar {
  const off = new Set<number>();
  if (shift) shift.days.forEach((d, i) => d == null && off.add(i));
  else off.add(0);
  return { off, holidays: new Set(holidays.map((h) => h.date)) };
}

export function stageIndex(stages: Stage[]): { stagesOf: (boardId: ID) => Stage[]; kindOf: (stageId: ID) => StageKind | undefined; byId: Map<ID, Stage> } {
  const byBoard = new Map<ID, Stage[]>();
  const byId = new Map<ID, Stage>();
  for (const s of stages) {
    byId.set(s.id, s);
    const list = byBoard.get(s.boardId);
    if (list) list.push(s);
    else byBoard.set(s.boardId, [s]);
  }
  const sorted = new Map<ID, Stage[]>();
  return {
    stagesOf(boardId) {
      let out = sorted.get(boardId);
      if (!out) sorted.set(boardId, (out = sortStages(byBoard.get(boardId) ?? [])));
      return out;
    },
    kindOf: (stageId) => byId.get(stageId)?.kind,
    byId,
  };
}
