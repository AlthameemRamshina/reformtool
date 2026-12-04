/**
 * Helpers for the HR tests: picking a day in the kit's calendar, reading an exported CSV,
 * and finding things in the sample data without naming dates that move with the clock.
 */
import { configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import type { ID, ISODate } from '@/domain/types';
import { SEED, tables } from '@/test/app';

/** The whole app is rendered for each test, and a page's module is fetched the first time it is opened. */
export function patient(): void {
  configure({ asyncUtilTimeout: 8000 });
  vi.setConfig({ testTimeout: 60_000 });
}

/** Open a date field (found by its label) and choose a day, turning the month if it has to. */
export async function pickDate(user: UserEvent, field: HTMLElement, date: ISODate): Promise<void> {
  await user.click(field);
  const cell = () => document.querySelector<HTMLElement>(`[role="grid"] [data-date="${date}"]`);
  const shown = () => document.querySelector<HTMLElement>('[role="grid"] [tabindex="0"]')?.dataset.date ?? '';
  await waitFor(() => expect(document.querySelector('[role="grid"]')).not.toBeNull());
  for (let i = 0; i < 24 && shown().slice(0, 7) !== date.slice(0, 7); i++) {
    await user.click(screen.getByRole('button', { name: shown().slice(0, 7) < date.slice(0, 7) ? 'Next month' : 'Previous month' }));
  }
  const day = cell();
  if (!day) throw new Error(`the calendar does not show ${date}`);
  await user.click(day);
}

/** A time field takes "HH:MM" in one go. */
export function setTime(field: HTMLElement, value: string): void {
  fireEvent.change(field, { target: { value } });
}

/** Catch the next file the page saves, and hand back its text. */
export function catchDownload(): () => Promise<string> {
  let blob: Blob | null = null;
  const urls = URL as unknown as { createObjectURL: (b: Blob) => string; revokeObjectURL: (u: string) => void };
  urls.createObjectURL = (b: Blob) => {
    blob = b;
    return 'blob:test';
  };
  urls.revokeObjectURL = () => {};
  // jsdom would try to navigate to the blob address when the link is clicked.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return async () => {
    await waitFor(() => expect(blob).not.toBeNull());
    const b = blob as unknown as Blob;
    if (typeof b.text === 'function') return await b.text();
    if (typeof b.arrayBuffer === 'function') return new TextDecoder().decode(await b.arrayBuffer());
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(b);
    });
  };
}

export const memberOf = (userId: ID) => tables().members.find((m) => m.userId === userId && m.tenantId === SEED.reformTenantId)!;
export const requestsOf = (userId: ID) => tables().leaveRequests.filter((r) => r.userId === userId && r.tenantId === SEED.reformTenantId);
export const markOf = (userId: ID, date: ISODate) => tables().attendance.find((a) => a.userId === userId && a.date === date && a.tenantId === SEED.reformTenantId);

/** The rows of a table's body. */
export function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole('row').slice(1);
}

/** The row of a table that names this person. */
export function rowOf(table: HTMLElement, name: string): HTMLElement {
  const row = bodyRows(table).find((r) => r.getAttribute('aria-label') === name || (r.firstElementChild != null && within(r.firstElementChild as HTMLElement).queryByText(name) != null));
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}
