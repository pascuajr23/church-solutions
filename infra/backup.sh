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
[ "$1" = once ] && { backup; exit; }
while true; do backup; sleep 3600; done
