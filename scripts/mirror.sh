#!/bin/sh
# Keeps a copy of this folder outside iCloud and brings it up to date, then prints where it is.
#
#   cd "$(scripts/mirror.sh)" && node_modules/.bin/tsc -p tsconfig.app.json --noEmit
#   cd "$(scripts/mirror.sh)" && node_modules/.bin/vitest run src/features/settings
#
# When the disk is nearly full iCloud evicts source files, and tsc and vitest hang on the first
# one they read. Only files whose size or time changed are read here, so a file iCloud has taken
# away again costs nothing. Run the checks from the copy; edit only the real folder: the copy is
# overwritten every time.
#
# The logins (.env.local, .logins.nosync) and the git folder are not copied.
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
TMP="${TMPDIR:-/tmp}"
OUT="${REFORM_MIRROR:-${TMP%/}/reform-app-mirror}"
mkdir -p "$OUT"
rsync -a --delete \
  --exclude '/node_modules' --exclude '/.nm.nosync' --exclude '/.git' --exclude '/.git.nosync' \
  --exclude '/dist' --exclude '/.logins.nosync' --exclude '/.env.local' --exclude '/.vercel' --exclude '.DS_Store' \
  "$APP/" "$OUT/" >&2
[ -e "$OUT/node_modules" ] || ln -s "$APP/.nm.nosync/node_modules" "$OUT/node_modules"
echo "$OUT"
