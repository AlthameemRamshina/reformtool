/** Which build Vercel makes: see vite.hosted.ts. */
import { describe, expect, it } from 'vitest';
import { hosted } from '../../../vite.hosted';

/** What Supabase's Vercel integration fills in: another database's values, under its own names. */
const integration = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://another.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'another-public-key',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'another-older-key',
  SUPABASE_URL: 'https://another.supabase.co',
  SUPABASE_SECRET_KEY: 'secret',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  POSTGRES_PASSWORD: 'database-password',
};
const workspace = { VITE_SUPABASE_URL: 'https://workspace.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'workspace-public-key' };

describe('the build Vercel makes', () => {
  it('is the database-backed one when the project has the workspace\'s two public values', () => {
    expect(hosted({ VERCEL: '1', ...workspace })).toEqual({ VITE_BACKEND: 'supabase' });
  });

  it('does not follow a database connected through the integration', () => {
    expect(hosted({ VERCEL: '1', ...integration })).toEqual({});
    // With both, the workspace's own values are the ones the app reads: nothing is renamed or handed on.
    expect(hosted({ VERCEL: '1', ...integration, ...workspace })).toEqual({ VITE_BACKEND: 'supabase' });
  });

  it('needs both values, and stays in-browser when the project says so', () => {
    expect(hosted({ VERCEL: '1', VITE_SUPABASE_URL: workspace.VITE_SUPABASE_URL })).toEqual({});
    expect(hosted({ VERCEL: '1', VITE_SUPABASE_PUBLISHABLE_KEY: workspace.VITE_SUPABASE_PUBLISHABLE_KEY })).toEqual({});
    expect(hosted({ VERCEL: '1', ...workspace, VITE_BACKEND: 'mock' })).toEqual({ VITE_BACKEND: 'mock' });
  });

  it('changes nothing for a build made anywhere else', () => {
    expect(hosted({ ...workspace })).toEqual({});
    expect(hosted({ ...integration, ...workspace })).toEqual({});
  });
});
