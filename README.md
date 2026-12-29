# Church check-in

Register once, get a permanent Church ID, and use it for every event: registration, check-in at the door, and attendance reports.

| Folder                  | What it holds                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/api-contract` | Every endpoint, its permission and its input rules in one table. Validation, the web client's types and `openapi.json` all come from it. |
| `apps/api`              | NestJS API and SQL migrations (PostgreSQL 17)                                                                                            |
| `apps/web`              | React web app: public registration, staff pages and the door scanner                                                                     |
| `infra`                 | Dockerfile, Compose stack and backups                                                                                                    |
| `docs`                  | Decisions and runbooks                                                                                                                   |

## Develop

Needs Node 24, pnpm (`corepack enable`) and a PostgreSQL 17 you can create databases on.

```bash
pnpm install
pnpm build
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres pnpm test
```

Tests create and drop their own databases, and use synthetic people only.

To run it, set `MIGRATE_DATABASE_URL` and `APP_DB_PASSWORD` for `pnpm --filter @church/api migrate`, then `DATABASE_URL` (user `church_app`), `APP_SECRET` and `INSECURE_COOKIES=true` for `pnpm --filter @church/api start`. `pnpm --filter @church/web dev` serves the web app and forwards `/api` to port 3000.

## Deploy

See [docs/runbooks/operations.md](docs/runbooks/operations.md).
