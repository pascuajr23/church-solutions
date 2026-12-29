# Operations

Run these on the server, in the `infra` folder of the checkout. Settings live in `infra/.env` (readable by its owner only).

## Deploy

1. `docker compose exec backup sh /backup.sh once` (skip on the first install)
2. Set `VERSION` in `.env` to the new git commit.
3. `docker compose build migrate && docker compose up -d`
4. `curl http://BIND_ADDRESS:PORT/health/ready` should answer `{"status":"ok"}`.

Do not deploy from 24 hours before an event until 2 hours after it.

## Roll back

Set `VERSION` to the previous commit and run `docker compose up -d --no-deps app`. Migrations only add, so the previous version keeps working.

## First administrator, or a locked-out one

`docker compose exec app node dist/src/cli.js create-admin EMAIL Full Name`

It prints a one-time link for choosing a password. For everyone else, use Staff, then New sign-in link.

## Restore a backup

This replaces everything recorded since the backup. Copy the current state first with `sh /backup.sh once`.

1. `docker compose stop app`
2. `docker compose exec backup pg_restore --clean --if-exists --single-transaction -d church /backups/FILE.dump`
3. `docker compose up -d`

## Reverse proxy

Send the public domain to `BIND_ADDRESS:PORT` over HTTPS. The camera only works over HTTPS. The proxy must set `X-Forwarded-For`, which Caddy does by default.

## Before an event

- The event is published and its check-in opening time is right.
- Every person at the door can sign in and sees "Open scanner" for this event.
- Print the full list from Registrations, in case the internet fails.
