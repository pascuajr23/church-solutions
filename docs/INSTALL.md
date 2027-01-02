# Install

## Develop

Needs Node 24, pnpm (`corepack enable`) and a PostgreSQL 17 you can create databases on.

```bash
pnpm install
pnpm build
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres pnpm test
```

Tests create and drop their own databases, and use synthetic people only.

## Run locally

1. Migrate: set `MIGRATE_DATABASE_URL` and `APP_DB_PASSWORD`, then run `pnpm --filter @church/api migrate`.
2. Start the API: set `DATABASE_URL` (user `church_app`), `APP_SECRET` (32 characters or more) and `INSECURE_COOKIES=true`, then run `pnpm --filter @church/api start`.
3. Start the web app: `pnpm --filter @church/web dev` serves it and forwards `/api` to port 3000.

## Email (optional)

Password links can be emailed through a Gmail account. Create an [app password](https://myaccount.google.com/apppasswords) for it, then set:

| Variable             | Value                        |
| -------------------- | ---------------------------- |
| `GMAIL_USER`         | The Gmail address that sends |
| `GMAIL_APP_PASSWORD` | Its app password             |

Without both, nothing is emailed and staff copy the link instead.

For text messages, optional:

| Variable          | Value                                                      |
| ----------------- | ---------------------------------------------------------- |
| `PHILSMS_TOKEN`   | The API token from the PhilSMS dashboard, in single quotes |
| `PHILSMS_SENDER`  | The sender ID, once the telcos approved it (2–3 days)      |
| `SMS_DAILY_LIMIT` | Texts a day at most, 30 if not set                         |

Without the token and sender, no text is sent.

## Deploy

The Compose stack in `infra/` runs the app, PostgreSQL and hourly backups. Copy `.env.example` to `infra/.env`, fill it in, then follow [runbooks/operations.md](runbooks/operations.md).
