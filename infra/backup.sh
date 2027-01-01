#!/bin/sh
# Hourly database copies: the last 48 hours, plus one a day for 30 days. "once" makes a single copy and exits.
umask 077
backup() {
  file=/backups/church-$(date -u +%Y%m%d-%H%M).dump
  if pg_dump -Fc -f "$file.part" && pg_restore -l "$file.part" >/dev/null; then
    mv "$file.part" "$file"
    echo "{\"level\":\"info\",\"event\":\"backup_saved\",\"file\":\"$file\"}"
    daily=/backups/daily-$(date -u +%Y%m%d).dump
    cp "$file" "$daily.part" && mv "$daily.part" "$daily" # the day's latest copy wins
    find /backups -name 'church-*.dump' -mmin +2880 -delete
    find /backups -name 'daily-*.dump' -mtime +30 -delete
    # Lets the app (group 1000) read them for downloading. A folder that refuses this still has its backups.
    chgrp 1000 /backups/church-*.dump /backups/daily-*.dump && chmod 640 /backups/church-*.dump /backups/daily-*.dump ||
      echo '{"level":"warn","event":"backups_not_readable_by_app"}'
  else
    rm -f "$file.part"
    echo '{"level":"error","event":"backup_failed"}'
    return 1
  fi
}
# Once a week: put the newest backup into a throwaway database and count the people in it, so a backup that cannot
# really be restored is found before it is needed. The result is shown on the Backups page in Settings.
drill() {
  latest=$(ls -t /backups/church-*.dump 2>/dev/null | head -1)
  [ -n "$latest" ] || return 0
  [ -f /backups/drill.json ] && [ -z "$(find /backups/drill.json -mtime +6)" ] && return 0
  people=''
  if dropdb --if-exists --maintenance-db=postgres church_drill && createdb --maintenance-db=postgres church_drill &&
    pg_restore --no-owner --no-acl -d church_drill "$latest" 2>/tmp/drill.log; then
    people=$(psql -d church_drill -Atc 'SELECT count(*) FROM attendees' 2>/dev/null)
  fi
  dropdb --if-exists --maintenance-db=postgres church_drill
  ok=false
  [ -n "$people" ] && ok=true
  printf '{"checkedAt":"%s","file":"%s","ok":%s,"people":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$latest")" \
    "$ok" "${people:-null}" >/backups/drill.json.part && mv /backups/drill.json.part /backups/drill.json
  chgrp 1000 /backups/drill.json && chmod 640 /backups/drill.json
  echo "{\"level\":\"$([ $ok = true ] && echo info || echo error)\",\"event\":\"restore_drill\",\"ok\":$ok}"
}
[ "$1" = once ] && { backup; exit; }
[ "$1" = drill ] && { rm -f /backups/drill.json; drill; exit; }
while true; do backup && drill; sleep 3600; done
