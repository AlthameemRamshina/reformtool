/**
 * Hiring: the stages a candidate moves through, in order, and the small things the pages
 * derive from an opening and its candidates.
 */
import type { View } from '@/data';
import type { AuditEntry, Candidate, CandidateStage, Opening } from '@/domain/types';
import type { PillTone } from '@/ui';

export const CANDIDATE_STAGES: CandidateStage[] = ['applied', 'shortlisted', 'interview', 'offer', 'hired', 'rejected'];

export const CANDIDATE_STAGE: Record<CandidateStage, { label: string; tone: PillTone; color: string }> = {
  applied: { label: 'Applied', tone: 'neutral', color: 'var(--color-ink3, #9a8f97)' },
  shortlisted: { label: 'Shortlisted', tone: 'info', color: 'var(--brand-focus)' },
  interview: { label: 'Interview', tone: 'pur', color: 'var(--color-purple, #6f5be8)' },
  offer: { label: 'Offer', tone: 'yellow', color: 'var(--color-yellow, #e0a100)' },
  hired: { label: 'Hired', tone: 'ok', color: 'var(--color-green, #12a594)' },
  rejected: { label: 'Rejected', tone: 'bad', color: 'var(--brand-action)' },
};

export const isCandidateStage = (s: unknown): s is CandidateStage => typeof s === 'string' && (CANDIDATE_STAGES as string[]).includes(s);

export const CANDIDATE_SOURCE: Record<Candidate['source'], string> = { link: 'Public link', referral: 'Referral', manual: 'Added by hand' };

export function stageCounts(candidates: Iterable<Candidate>): Record<CandidateStage, number> {
  const out: Record<CandidateStage, number> = { applied: 0, shortlisted: 0, interview: 0, offer: 0, hired: 0, rejected: 0 };
  for (const c of candidates) out[c.stage]++;
  return out;
}

/** Still being considered: not hired, not rejected. */
export const inPlay = (c: Candidate): boolean => c.stage !== 'hired' && c.stage !== 'rejected';

/** The team a role is for: its board, or a named desk for a team without one. */
export function teamOf(v: View, o: Opening): string {
  return (o.boardId ? v.board(o.boardId)?.name : null) ?? o.desk ?? 'No team';
}

/** The public application page of a role, as a path. */
export function applyPath(tenantSlug: string, openingSlug: string): string {
  return `/apply/${tenantSlug}/${openingSlug}`;
}

export function applyUrl(tenantSlug: string, openingSlug: string): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}${applyPath(tenantSlug, openingSlug)}`;
}

/** The reason for a rejection is kept in the candidate's notes: there is no other place for it. */
export function withRejection(notes: string, reason: string): string {
  const line = `Rejected: ${reason.trim()}`;
  return notes.trim() ? `${notes.trim()}\n${line}` : line;
}

export interface StageMove {
  from: CandidateStage | null;
  to: CandidateStage | null;
  entry: AuditEntry;
}

/** A candidate's moves between stages, newest first, read from the audit log (empty without `audit.view`). */
export function stageMoves(v: View, candidateId: string): StageMove[] {
  const out: StageMove[] = [];
  for (const a of v.audit) {
    if (a.area !== 'hiring' || a.entityId !== candidateId || a.action !== 'stage') continue;
    const m = /: (\w+) → (\w+)$/.exec(a.summary);
    out.push({ from: m && isCandidateStage(m[1]) ? m[1] : null, to: m && isCandidateStage(m[2]) ? m[2] : null, entry: a });
  }
  return out;
}
