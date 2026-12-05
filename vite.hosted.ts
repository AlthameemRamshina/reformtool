/**
 * Which build Vercel makes.
 *
 * A build made on Vercel, for a project that Supabase's Vercel integration is connected to, is
 * the database-backed one. The integration fills in the project's address and its public key
 * under NEXT_PUBLIC_ names; here they are handed on under the names the app reads. Only those
 * two public values are handed on. The integration's other settings (the secret key, the
 * service key, the database password) are never given a VITE_ name, so they never reach the
 * browser.
 *
 * Anywhere else (this machine, the tests, scripts/deploy-vercel.sh, which builds here and
 * uploads the files) nothing changes: the build is the in-browser one unless VITE_BACKEND
 * says otherwise. VITE_BACKEND=mock on a Vercel project keeps that project in-browser too.
 */
export function hosted(env: Record<string, string | undefined>): Record<string, string> {
  if (!env.VERCEL) return {};
  const url = env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return {};
  return { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key, VITE_BACKEND: env.VITE_BACKEND || 'supabase' };
}
