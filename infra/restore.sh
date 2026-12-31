#!/bin/bash
# Puts a backup back, on this server or on a new one. It replaces everything recorded since that backup.
#   restore.sh FILE.dump   a file on this server
#   restore.sh latest      the newest backup in the backup folder
#   restore.sh r2          the newest backup in Cloudflare R2
# The current database is saved first, and stays in use until the backup has been read completely.
set -euo pipefail
umask 077
say() { printf '\n%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

source=${1:-}
[ -n "$source" ] || stop "Use: restore.sh FILE.dump | latest | r2"
case $source in
  latest | r2) ;;
  *) [ -r "$source" ] || stop "Cannot read the file $source"; source=$(cd "$(dirname "$source")" && pwd)/$(basename "$source") ;;
esac
cd "$(dirname "$0")"
[ -r .env ] || stop "infra/.env is missing. Copy it from the old server first: without the same APP_SECRET, two-step sign-in and card reprints stop working."

t=$(mktemp -d)
changing=''
finish() {
  rc=$?
  rm -rf "$t"
  if [ $rc != 0 ] && [ -n "$changing" ]; then
    if [ "$changing" = before ]; then
      say "The restore did not work. Nothing was changed. Starting the website again with the database it had." >&2
      sql -d postgres -c 'DROP DATABASE IF EXISTS church_restore' || true
      docker compose up -d < /dev/null || true
    else
      say "The backup is in place, but the website did not start. See: docker compose logs migrate app" >&2
      [ -z "${saved:-}" ] || say "To go back to how it was: bash restore.sh with the file $saved from the backup folder." >&2
    fi
  fi
}
trap finish EXIT

# The database tools of the db container, and a throwaway copy of the backup container for its folder.
db() { docker compose exec -T db "$@"; }
sql() { db psql -U church -v ON_ERROR_STOP=1 -qAt "$@" < /dev/null; }
folder() { docker compose run --rm --no-deps -T --entrypoint sh backup -c "$1" < /dev/null; }

say "Starting the database..."
docker compose up -d --wait db < /dev/null

file=$t/backup.dump
case $source in
  latest)
    name=$(folder 'cd /backups && { ls church-*.dump 2>/dev/null || ls daily-*.dump 2>/dev/null; } | tail -1')
    [ -n "$name" ] || stop "There is no backup in the backup folder."
    folder "cat '/backups/$name'" > "$file"
    ;;
  r2)
    key=$(bash r2-copy.sh list | grep '\.dump$' | sort | tail -1) || stop "Could not find a backup in R2. Is r2.env here?"
    name="$key (from R2)"
    say "Downloading $key..."
    bash r2-copy.sh get "$key" > "$file"
    ;;
  *)
    name=$source
    file=$source
    ;;
esac

say "Checking the backup..."
[ "$(head -c 5 "$file")" = PGDMP ] || stop "This is not a database backup made by this system: $name"
# Reads the whole file, so one that was cut off is found now.
db pg_restore -f /dev/null < "$file" || stop "This backup is damaged: $name"
made=$(db pg_restore -l < "$file" | sed -n 's/^;[[:space:]]*Archive created at //p')

say "Backup:  $name"
echo "Made:    ${made:-unknown}"
echo "Size:    $(wc -c < "$file" | tr -d ' ') bytes"
say "Everything recorded after that time will be gone from the website."
read -rp "Type RESTORE to continue: " answer || answer=''
[ "$answer" = RESTORE ] || stop "Stopped. Nothing was changed."

changing=before
docker compose stop app backup < /dev/null
erased=''
if [ "$(sql -d church -c "SELECT to_regclass('schema_migrations') IS NOT NULL")" = t ]; then
  saved=before-restore-$(date -u +%Y%m%d-%H%M%S).dump
  say "Saving the current database as $saved in the backup folder..."
  folder "umask 077; pg_dump -Fc -f /backups/$saved && pg_restore -l /backups/$saved > /dev/null"
  erased=$(sql -d church -c "SELECT string_agg(church_id, ',') FROM attendees WHERE status = 'erased'")
fi

say "Restoring..."
# The backup gives rights to this role. On a new server it is not there yet, and the upgrade step sets its password.
sql -d church -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'church_app') THEN CREATE ROLE church_app; END IF; END \$\$"
sql -d postgres -c 'SET client_min_messages = warning' -c 'DROP DATABASE IF EXISTS church_restore' -c 'CREATE DATABASE church_restore'
db pg_restore -U church --single-transaction --exit-on-error -d church_restore < "$file"
# Both names change together or not at all, and the old database only goes once the new one is in its place.
sql -d postgres -c 'SET client_min_messages = warning' -c 'DROP DATABASE IF EXISTS church_old WITH (FORCE)'
sql -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('church', 'church_restore')" > /dev/null
sql -d postgres -c 'BEGIN; ALTER DATABASE church RENAME TO church_old; ALTER DATABASE church_restore RENAME TO church; COMMIT'
changing=after
sql -d postgres -c 'DROP DATABASE church_old WITH (FORCE)'

say "Starting the website, and bringing an older backup up to date..."
docker compose up -d < /dev/null
ready=''
for _ in $(seq 60); do
  if docker compose exec -T app node -e "fetch('http://localhost:3000/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" < /dev/null 2> /dev/null; then
    ready=yes
    break
  fi
  sleep 2
done
[ -n "$ready" ] || exit 1
changing=''

say "Done. The website is running with the backup from ${made:-$name}."
[ -z "${saved:-}" ] || echo "The database from before is kept as $saved in the backup folder. Delete it when you no longer need it."
if [ -n "$erased" ]; then
  back=$(sql -d church -c "SELECT church_id FROM attendees WHERE status <> 'erased' AND church_id = ANY(string_to_array('$erased', ','))")
  [ -z "$back" ] || say "These people were erased after the backup was made, and are back now. Erase them again under People:
$back"
fi
