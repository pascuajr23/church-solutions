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

`003_sessions_volunteers_dgroups.sql`, `004_ministries_availability.sql` and `007_satellites.sql` are the exceptions: versions from before them do not work with the changed database. To go back past one of them, set `VERSION` to the previous commit and restore the backup taken during the deploy (see below), which loses everything recorded since. Do not deploy any of them in the days before an event.

Versions from before `006_service_dates.sql` run, but plan every regular service each week again, also the ones held every two weeks or monthly.

## First administrator, or a locked-out one

`docker compose exec app node dist/src/cli.js create-admin EMAIL Full Name`

It prints a one-time link for choosing a password. For everyone else, use Satellite settings, Accounts and roles, New sign-in link.

## Restore a backup

This replaces everything recorded since the backup. One command does all of it:

- `bash restore.sh latest` uses the newest backup in the backup folder.
- `bash restore.sh r2` downloads and uses the newest one in Cloudflare R2.
- `bash restore.sh FILE.dump` uses a file you have, such as one downloaded in the app.

It checks the file, shows when it was made and how large it is, and asks you to type RESTORE. Then it saves the current database as `before-restore-TIME.dump` in the backup folder, restores, starts everything, and waits until the website answers. If the restore fails, the website starts again with the database it had. `VERSION` in `.env` must be the version that made the backup, or a newer one, which brings the backup up to date.

A restore also brings back anyone whose details were erased after that backup was made. The command lists them at the end. Erase them again. On a new server it cannot know about them, so check the audit log of the old one if you still have it.

`before-restore` files are never removed by themselves. Delete them when you no longer need them, because they hold personal details.

## Move to a new server

1. Install Docker with its Compose plugin on the new server. Copy the `infra` folder there.
2. Copy `infra/.env` and `infra/r2.env` from the old server or your password manager. They hold secrets, so copy them over SSH and keep them readable by their owner only (`chmod 600`). `APP_SECRET` has to stay the same, otherwise staff must set up two-step sign-in again and existing ID cards cannot be reprinted.
3. In `.env`, change `BIND_ADDRESS`, `BACKUP_PATH` and `EXPORT_PATH` if they are different on this server.
4. On the old server, stop the website and make a last backup: `docker compose stop app`, then `docker compose exec backup sh /backup.sh once`. If that server is gone, use R2.
5. If the image is private, sign in with `docker login ghcr.io`.
6. On the new server, before `docker compose up`, run `bash restore.sh FILE.dump` with the copied file, or `bash restore.sh r2`.
7. Point the reverse proxy or domain to the new server, and check that you can sign in.
8. Add the cron line for `r2-copy.sh` (see below). Turn it off on the old server, and do not start the old website again.

Do not use `restore.sh latest` on a new server that has already been running empty: its newest backup is then an empty one. The size that is shown tells you.

## Download a backup in the app

A system administrator can list and download backups in System settings, after typing their password again. Each download is in the audit log. The file holds every person's details, so keep it somewhere safe and delete it when you are done.

The app reads the backup folder as user and group 1000. `backup.sh` gives that group read access to the files, also to older ones, after each hourly backup. The folder itself must let the app in: if the list does not open, run `chmod 755` on it, or `chgrp 1000` and `chmod 750`. `docker compose logs backup` shows `backups_not_readable_by_app` when the folder does not accept this, as some network drives do.

## Test accounts

`docker compose exec app node dist/src/cli.js create-test-accounts --satellites CH,NC --hub HS`

It makes one account for each type of access in each satellite, and one for the hub, and prints them with one password. Use the codes from Settings; leave out `--hub` when there is none. Run it again for a new password. They show up among the real people and ministries as "Test ...", so close them when you are done:

`docker compose exec app node dist/src/cli.js remove-test-accounts`

## Load test

Only on your own computer, with a local PostgreSQL 17. In `apps/api`, after `pnpm build`:

1. `DATABASE_URL=postgresql://postgres@127.0.0.1:5432/church_load node load/seed.mjs` makes 141 satellites and 300,000 people. It takes one to two minutes.
2. Start the API on it: `DATABASE_URL=postgresql://church_app:app-test@127.0.0.1:5432/church_load APP_SECRET=any-32-characters-or-more-for-local-use node dist/src/main.js`
3. `DATABASE_URL=postgresql://postgres@127.0.0.1:5432/church_load node load/run.mjs --users 100 --seconds 30`
4. Before each release, the Sunday peak: `DATABASE_URL=postgresql://postgres@127.0.0.1:5432/church_load node load/run.mjs --sunday --users 400 --think 3000 --seconds 60`. It puts every satellite's morning service on now and scans at all of them at once. It prints PASS or FAIL against the marks (scans answered within 1 s and pages within 1.5 s for 95 in 100, under 1% errors) and exits with 1 on a fail. Do not release on a fail. Change a mark with `--scan-p95`, `--page-p95` or `--max-errors`.

Measured on 1 January 2027 on one Mac, with 141 satellites, 300,000 people and 95,000 volunteers:

- 100 users without a pause between requests: 257 requests a second, no errors.
- 400 users who pause 3 seconds: most pages answered in 7 to 20 ms, one dropped connection.
- The app used about 200 MB of memory.

Sunday peak on 2 January 2027, same Mac: 400 users who pause up to 3 seconds, 255 requests a second, scans 209 ms and pages 606 ms at p95, no errors: PASS. This is the server's own time. From the Philippines, add the trip to the US servers (about 0.35 s a request today), until there is a server in the Philippines.

The live server is slower and shared with other services, so measure again before many satellites join.

## Off-site backups (Cloudflare R2)

`infra/r2-copy.sh` runs from cron on the host and copies the newest database backup to R2, then reads it back to check it. It is separate from the containers, so the website and the local backups keep working when R2 is down.

- First setup: create a private bucket with a 30-day lock rule and a 35-day delete rule, and an Object Read & Write token for that bucket only. Then run `bash r2-setup.sh`.
- Schedule: `5 * * * * ALERT_ENV=/path/to/telegram.env bash /path/to/infra/r2-copy.sh >> /path/to/infra/r2-copy.log 2>&1`
- See what is there: `bash r2-copy.sh list`
- Restore the newest one: `bash restore.sh r2`. For an older one: `bash r2-copy.sh get db/FILE.dump > FILE.dump`, then `bash restore.sh FILE.dump`, and delete the copy.
- Keep `APP_SECRET` from `.env` in a password manager. It is not in the backups, and without it staff must set up two-step sign-in again and existing ID cards cannot be reprinted (they still scan).

## Reverse proxy

Send the public domain to `BIND_ADDRESS:PORT` over HTTPS. The camera only works over HTTPS. The proxy must set `X-Forwarded-For`, which Caddy does by default.

## After deploying sessions, volunteers and D-groups

- Accounts made earlier without a church record get one during the upgrade: their existing record when both name and email match, otherwise a new one. If someone now has two records, open the record to keep under People and use Merge a duplicate.
- Ministry heads can make events. Make someone a head on their page under People, or on the ministry's page.
- The home page shows the About the church text from System settings.
- Roles that administrators renamed or made themselves do not get the new D-group permissions. Add them under System settings, Roles.

## Messages: email, texts and notices

- **What goes out.** In-app notices freely. Email only for password links and the reports to pastors and administrators (Gmail allows 500 a day). Texts only two kinds, never bulk: one thank-you to each adult first-timer 3 hours to 3 days after they check in, between 9 AM and 8 PM Manila; and the password link, when someone asks for the reset email a third time in a day without setting one. Every text is plain and fits one SMS unit (160 characters).
- **Settings.** `PHILSMS_TOKEN` and `PHILSMS_SENDER` in `.env`, then `docker compose up -d`. Quote the token: it has a `|`. PhilSMS refuses every text until the telcos approve the sender ID (2–3 days after applying). `SMS_DAILY_LIMIT` (30) caps texts a Manila day.
- **Units.** System administrators see the SMS units left on System status, which turns Degraded under 100 units. Top up in the PhilSMS dashboard.
- **Message log.** Settings, Message log: every email, text and notice, sent, failed or opted out. Sign-in links are never kept. Rows older than a year are deleted each day; an erased person's rows lose their name, number and text.
- **Missing D-group meetings.** After 2 missed meetings the leader gets a notice and marks the member reached on My D-group. If the leader cannot get notices, or has not reached them within a month, the member appears on the Care page under Who needs a call.
- **To call.** A notice that reaches nobody (no account, or notices off) appears for two weeks under To call on the Care page, with the person's number, until someone marks them called.
- **Opting out.** Everything but password emails can be turned off: by the person on My account, by anyone who manages people on the person's record, by replying STOP to a text (read from PhilSMS every 15 minutes), or with the Stop link in a report email, which is also the mail app's own Unsubscribe.
- **Privacy notice.** The standard notice describes all of this. If the church uses its own notice in Settings, add the same, raise its version so people are asked again, and keep the two in step.

## Before an event

- The event is published and its check-in opening time is right.
- Every person at the door can sign in and sees "Open scanner" for this event.
- Print the full list from Registrations, in case the internet fails.
