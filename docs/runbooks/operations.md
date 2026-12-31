# Operations

Run these on the server, in the `infra` folder of the checkout. Settings live in `infra/.env` (readable by its owner only).

## Deploy

Every push to `main` that passes the checks is built on GitHub and stored as `ghcr.io/pascuajr23/church-solutions:COMMIT`. The server only pulls it.

1. Wait for the push's checks on GitHub to finish. If anything in `infra` changed, copy that folder to the server too: `git archive COMMIT infra | ssh SERVER 'tar -x -C CHECKOUT'`.
2. Set `VERSION` in `.env` to the first 7 characters of the new git commit, then `docker compose pull migrate app`.
3. `docker compose stop app`, so nothing is saved after the backup (skip on the first install).
4. `docker compose exec backup sh /backup.sh once` (skip on the first install)
5. `docker compose up -d`
6. `curl http://BIND_ADDRESS:PORT/health/ready` should answer `{"status":"ok"}`.

Do not deploy from 24 hours before an event until 2 hours after it.

## Roll back

Set `VERSION` to the previous commit and run `docker compose up -d --no-deps app`. Most migrations only add, so the previous version keeps working.

`003_sessions_volunteers_dgroups.sql` and `004_ministries_availability.sql` are the exceptions: versions from before them do not work with the changed database. To go back past one of them, set `VERSION` to the previous commit and restore the backup taken during the deploy (see below), which loses everything recorded since. Do not deploy either in the days before an event.

Versions from before `006_service_dates.sql` run, but plan every regular service each week again, also the ones held every two weeks or monthly.

## First administrator, or a locked-out one

`docker compose exec app node dist/src/cli.js create-admin EMAIL Full Name`

It prints a one-time link for choosing a password. For everyone else, use Staff, then New sign-in link.

## Restore a backup

This replaces everything recorded since the backup. Copy the current state first with `sh /backup.sh once`.

1. `docker compose stop app`
2. `docker compose exec backup sh -c 'dropdb --force church && createdb church && pg_restore --single-transaction --exit-on-error -d church /backups/FILE.dump'`
3. `docker compose up -d`

The database is emptied first because a restore over a newer version fails.

A restore also brings back anyone whose details were erased after that backup was made. Before restoring, list them with `docker compose exec backup psql -d church -c "SELECT church_id, updated_at FROM attendees WHERE status = 'erased'"`, and erase them again afterwards.

## Off-site backups (Cloudflare R2)

`infra/r2-copy.sh` runs from cron on the host and copies the newest database backup to R2, then reads it back to check it. It is separate from the containers, so the website and the local backups keep working when R2 is down.

- First setup: create a private bucket with a 30-day lock rule and a 35-day delete rule, and an Object Read & Write token for that bucket only. Then run `bash r2-setup.sh`.
- Schedule: `5 * * * * ALERT_ENV=/path/to/telegram.env bash /path/to/infra/r2-copy.sh >> /path/to/infra/r2-copy.log 2>&1`
- See what is there: `bash r2-copy.sh list`
- Get one back: `bash r2-copy.sh get db/FILE.dump > /tmp/FILE.dump`, then `docker compose cp /tmp/FILE.dump backup:/backups/FILE.dump`, delete the `/tmp` copy, and follow "Restore a backup".
- Keep `APP_SECRET` from `.env` in a password manager. It is not in the backups, and without it staff must set up two-step sign-in again and existing ID cards cannot be reprinted (they still scan).

## Reverse proxy

Send the public domain to `BIND_ADDRESS:PORT` over HTTPS. The camera only works over HTTPS. The proxy must set `X-Forwarded-For`, which Caddy does by default.

## After deploying sessions, volunteers and D-groups

- Accounts made earlier without a church record get one during the upgrade: their existing record when both name and email match, otherwise a new one. If someone now has two records, open the record to keep under People and use Merge a duplicate.
- Ministry heads can make events. Make someone a head on their page under People, or on the ministry's page.
- The home page shows the text from Settings, Church, About the church.
- Roles that administrators renamed or made themselves do not get the new D-group permissions. Add them under Settings, Roles.

## Before an event

- The event is published and its check-in opening time is right.
- Every person at the door can sign in and sees "Open scanner" for this event.
- Print the full list from Registrations, in case the internet fails.
