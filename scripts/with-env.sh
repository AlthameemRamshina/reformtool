#!/bin/sh
# Runs one command with this project's own logins, read from app/.env.local.
#
#   scripts/with-env.sh vercel whoami
#   scripts/with-env.sh supabase projects list
#   scripts/with-env.sh git push
#
# Reform's Supabase, Vercel and git accounts are this project's, not the ones this machine is
# signed in to. A tool run through here uses the project's login or does not run: it never
# falls back to the machine's. The names are listed in .env.example.
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$APP/.env.local}"
# Sign-ins a tool makes for this project are kept here. The .nosync ending keeps the folder
# out of iCloud, and .gitignore keeps it out of the repository.
LOGINS="$APP/.logins.nosync"

if [ ! -f "$ENV_FILE" ]; then
  echo "There is no $ENV_FILE. Copy .env.example to .env.local and fill it in." >&2
  exit 1
fi
if [ $# -eq 0 ]; then
  echo "usage: scripts/with-env.sh <command> [arguments]" >&2
  exit 2
fi

# A login the shell already carries is the machine's, so it is dropped before the file is read:
# a name left blank in the file is then not set at all.
unset VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID \
  SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_PROJECT_REF \
  GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GIT_REMOTE_URL \
  GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL

# The file is read as text, never run: a password may hold $ or ! and must arrive as typed.
CR=$(printf '\r')
while IFS= read -r line || [ -n "$line" ]; do
  line=${line%"$CR"}
  case $line in
    '' | '#'*) continue ;;
    *=*) ;;
    *) continue ;;
  esac
  key=${line%%=*}
  val=${line#*=}
  case $key in
    '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;;
  esac
  case $val in
    \"*\") val=${val#\"} val=${val%\"} ;;
    \'*\') val=${val#\'} val=${val%\'} ;;
  esac
  if [ -n "$val" ]; then export "$key=$val"; fi
done < "$ENV_FILE"

# need <what> NAME…: stop unless every name is filled in.
need() {
  what=$1
  shift
  gaps=
  for name in "$@"; do
    eval "v=\${$name-}"
    [ -n "$v" ] || gaps="$gaps $name"
  done
  if [ -n "$gaps" ]; then
    echo "$what: fill in$gaps in ${ENV_FILE##*/} first. This does not fall back to the login this machine has." >&2
    exit 1
  fi
}

case ${1##*/} in
  vercel | vc)
    # The tool keeps its sign-in in the project's own folder, never in the machine's Vercel
    # folder, so `scripts/with-env.sh vercel login` signs this project in and nothing else.
    # A VERCEL_TOKEN in the file is used instead when there is one (this version of the tool
    # takes a token only as an argument).
    export VERCEL_TELEMETRY_DISABLED=1
    mkdir -p "$LOGINS/vercel"
    chmod 700 "$LOGINS"
    set -- "$@" --global-config "$LOGINS/vercel"
    if [ -n "${VERCEL_TOKEN-}" ]; then
      set -- "$@" --token "$VERCEL_TOKEN"
    elif [ "${2-}" != login ] && ! grep -q '"token"' "$LOGINS/vercel/auth.json" 2>/dev/null; then
      echo "Vercel: sign this project in first (scripts/with-env.sh vercel login), or fill in VERCEL_TOKEN in ${ENV_FILE##*/}. This does not fall back to the login this machine has." >&2
      exit 1
    fi
    ;;
  supabase)
    need Supabase SUPABASE_ACCESS_TOKEN
    ;;
  gh)
    # GitHub's tool keeps its sign-ins in the Mac's keychain, which the whole machine shares,
    # so the project is never signed in through it (`gh auth login`): only a token from the file.
    need GitHub GH_TOKEN
    ;;
  git)
    # Commits are written under the name and email in the file. Until both are there, reading
    # and fetching still work, and a commit stops instead of taking the machine's own identity.
    n=3
    export GIT_CONFIG_KEY_2=user.useConfigOnly GIT_CONFIG_VALUE_2=true
    if [ -n "${GIT_AUTHOR_NAME-}" ] && [ -n "${GIT_AUTHOR_EMAIL-}" ]; then
      export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-$GIT_AUTHOR_NAME}"
      export GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-$GIT_AUTHOR_EMAIL}"
    else
      unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
      export GIT_CONFIG_KEY_3=user.name GIT_CONFIG_VALUE_3=
      export GIT_CONFIG_KEY_4=user.email GIT_CONFIG_VALUE_4=
      n=5
    fi
    # The machine's saved sign-ins (the keychain, an editor's prompt) are switched off. Over
    # https the token in the file is what signs in; with no token, a push stops and says so.
    unset GIT_ASKPASS SSH_ASKPASS
    export GIT_TERMINAL_PROMPT=0
    export GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=
    export GIT_CONFIG_KEY_1=core.askPass GIT_CONFIG_VALUE_1=
    if [ -n "${GH_TOKEN-}" ]; then
      export "GIT_CONFIG_KEY_$n=credential.helper"
      export "GIT_CONFIG_VALUE_$n="'!f() { test "$1" = get && printf "username=x-access-token\npassword=%s\n" "$GH_TOKEN"; }; f'
      n=$((n + 1))
    fi
    export GIT_CONFIG_COUNT=$n
    ;;
esac

exec "$@"
