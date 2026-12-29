#!/bin/bash
# Copies the newest database backup to R2. Runs from cron on the host, apart from the containers:
# the website and the local backups never wait for it. Old copies are removed by the bucket's lifecycle rule.
#   r2-copy.sh             copy the newest backup, then check it by reading it back
#   r2-copy.sh list        show what is in R2 (up to 1000 files)
#   r2-copy.sh get KEY     write one backup to standard output
# ALERT_ENV may name a file with TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. It alerts once on failure and once on recovery.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
. "${R2_ENV:-./r2.env}"
url=$R2_ENDPOINT/$R2_BUCKET
# The keys go through stdin so they never show in the process list.
r2() { printf 'user = "%s:%s"\n' "$R2_ACCESS_KEY_ID" "$R2_SECRET_ACCESS_KEY" | curl -sS -f --connect-timeout 15 -m 180 -K - --aws-sigv4 "aws:amz:auto:s3" "$@"; }

case "${1:-copy}" in
  list) r2 "$url?list-type=2&prefix=db%2F" | grep -oE '<Key>[^<]+' | cut -c6-; exit ;;
  get) r2 "$url/${2:?which file?}"; exit ;;
  copy) ;;
  *) echo "Use: r2-copy.sh [list | get KEY]"; exit 2 ;;
esac

exec 9> r2-copy.lock; flock -n 9 || exit 0
t=$(mktemp -d); step="start"
tell() {
  [ -r "${ALERT_ENV:-}" ] || return 0
  ( . "$ALERT_ENV"
    printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TELEGRAM_BOT_TOKEN" |
      curl -sS -f -m 20 -o /dev/null -K - --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$1" )
}
finish() {
  rc=$?; rm -rf "$t"
  if [ $rc != 0 ]; then
    echo "$(date '+%F %T') FAILED at: $step"
    # The marker is only set once the message was sent, so a lost alert is tried again next hour.
    [ -e r2-copy.failed ] || { tell "🔴 - Church check-in backup to R2 - failed at: $step. The website is not affected." && touch r2-copy.failed; } || true
  elif [ -e r2-copy.failed ]; then
    { tell "🟢 - Church check-in backup to R2 - working again" && rm -f r2-copy.failed; } || true
  fi
}
trap finish EXIT

step="read the local backup"
f=$(timeout 60 docker compose exec -T backup sh -c 'ls /backups/church-*.dump | tail -1' < /dev/null)
f=${f##*/}
[[ $f =~ ^church-([0-9]{8})-([0-9]{2})([0-9]{2})\.dump$ ]]
timeout 120 docker compose exec -T backup cat "/backups/$f" < /dev/null > "$t/$f"
[ "$(head -c 5 "$t/$f")" = PGDMP ]

step="save to R2"
# The bucket lock refuses to overwrite, so a backup that is already there is only checked.
r2 -I -o /dev/null "$url/db/$f" 2>/dev/null || r2 -o /dev/null -T "$t/$f" "$url/db/$f"
step="check the copy in R2"
r2 -o "$t/back" "$url/db/$f" && cmp -s "$t/$f" "$t/back"

step="local backups have stopped (newest is $f)"
made=$(date -u -d "${BASH_REMATCH[1]} ${BASH_REMATCH[2]}:${BASH_REMATCH[3]}" +%s)
[ $(($(date +%s) - made)) -lt 7500 ]
echo "$(date '+%F %T') OK $f $(stat -c %s "$t/$f") bytes"
