#!/bin/sh
# Puts the app on Vercel, in Reform's own Vercel account (team "Reform Media", project
# "reformtool"), signed in as the project (scripts/with-env.sh) and never as the account this
# machine is signed in to.
#
# The build is made on this machine and uploaded as static files, so nothing is installed or
# built on Vercel and what goes up is what was checked here. vercel.json (sent with it) makes
# every address open the app, and asks search engines not to list it.
#
# This is the frontend on its mock data layer: there is no backend and no real sign-in. Anyone
# with the address can open it as any person, and each browser keeps its own copy of the data.
#
# Run the tests first: this only typechecks.
set -e
cd "$(dirname "$0")/.."
RUN="$(pwd)/scripts/with-env.sh"

# Where this goes. VERCEL_ORG_ID and VERCEL_PROJECT_ID in .env.local win when both are filled in.
SCOPE=reform-media
PROJECT=reformtool

# Says who this deploys as, and stops here if the project is not signed in to Vercel.
"$RUN" vercel whoami

OUT="${TMPDIR:-/tmp}/reform-workspace-deploy"
node_modules/.bin/tsc -p tsconfig.app.json --noEmit
rm -rf "$OUT"
node_modules/.bin/vite build --outDir "$OUT" --emptyOutDir
cp vercel.json "$OUT/vercel.json"
cd "$OUT"

if "$RUN" sh -c '[ -n "${VERCEL_ORG_ID-}" ] && [ -n "${VERCEL_PROJECT_ID-}" ]'; then
  exec "$RUN" vercel deploy --prod --yes
fi
# The built folder is linked, not the app's own: linking writes files beside what it links.
"$RUN" vercel link --yes --project "$PROJECT" --scope "$SCOPE"
exec "$RUN" vercel deploy --prod --yes --scope "$SCOPE"
