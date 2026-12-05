/**
 * Which build Vercel makes.
 *
 * A build made on Vercel is the database-backed one when the Vercel project has the
 * workspace's two public Supabase values under the names the app reads, VITE_SUPABASE_URL and
 * VITE_SUPABASE_PUBLISHABLE_KEY (Settings → Environment Variables; the same values as in
 * .env.local). Nothing else needs setting there. Without them the build is the in-browser
 * one, and VITE_BACKEND=mock keeps it that way even with them.
 *
 * What Supabase's Vercel integration fills in (NEXT_PUBLIC_SUPABASE_URL and the rest) is
 * deliberately not used. Connected from Vercel's side it makes a new, empty database, and a
 * build that followed it would show a sign-in page nobody can get through, while the
 * workspace sits in another database. That happened on 5 December 2026. Which database the
 * app talks to is said in one place, by name.
 *
 * Anywhere else (this machine, the tests, scripts/deploy-vercel.sh, which builds here and
 * uploads the files) nothing changes: the build is the in-browser one unless VITE_BACKEND
 * says otherwise.
 */
export function hosted(env: Record<string, string | undefined>): Record<string, string> {
  if (!env.VERCEL) return {};
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) return {};
  return { VITE_BACKEND: env.VITE_BACKEND || 'supabase' };
}
