/** Which build Vercel makes: see vite.hosted.ts. */
import { describe, expect, it } from 'vitest';
import { hosted } from '../../../vite.hosted';

const integration = {
  VERCEL: '1',
  NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-key',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'older-public-key',
  SUPABASE_SECRET_KEY: 'secret',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  POSTGRES_PASSWORD: 'database-password',
};

describe('the build Vercel makes', () => {
  it('is the database-backed one when Supabase is connected to the project', () => {
    expect(hosted(integration)).toEqual({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key' });
  });

  it('hands on the two public values and nothing else', () => {
    const handed = Object.values(hosted(integration));
    for (const secret of ['secret', 'service', 'database-password']) expect(handed).not.toContain(secret);
    expect(Object.keys(hosted(integration)).sort()).toEqual(['VITE_BACKEND', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_URL']);
  });

  it('takes the older public key when that is all there is, and the app\'s own names first', () => {
    const { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: _gone, ...older } = integration;
    expect(hosted(older).VITE_SUPABASE_PUBLISHABLE_KEY).toBe('older-public-key');
    expect(hosted({ ...integration, VITE_SUPABASE_URL: 'https://mine.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'mine' })).toMatchObject({ VITE_SUPABASE_URL: 'https://mine.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'mine' });
  });

  it('stays in-browser when the project says so, or when Supabase is not connected', () => {
    expect(hosted({ ...integration, VITE_BACKEND: 'mock' }).VITE_BACKEND).toBe('mock');
    expect(hosted({ VERCEL: '1' })).toEqual({});
    expect(hosted({ VERCEL: '1', NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' })).toEqual({});
  });

  it('changes nothing for a build made anywhere else', () => {
    const { VERCEL: _gone, ...here } = integration;
    expect(hosted(here)).toEqual({});
  });
});
