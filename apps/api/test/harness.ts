import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Branch, ErrorCode, Me, OneTimeLink, Role } from '@church/api-contract';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { recordFor } from '../src/lib/account-record.js';
import { newToken, hashToken } from '../src/lib/crypto.js';
import { uuidv7, wrap } from '../src/lib/db.js';
import { migrate } from '../src/migrate.js';

export const PASSWORD = 'synthetic-test-password';
const ownerUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:55432/postgres';

// Tests read responses freely, so the body is deliberately loose here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reply = { status: number; body: any; text: string; headers: Headers };

let addresses = 0;
export class Client {
  cookie = '';
  csrf = '';
  /** Each client gets its own address, like visitors behind the proxy, so rate limits apply per client. */
  private readonly address = `10.0.${Math.floor(++addresses / 250)}.${addresses % 250}`;
  constructor(private readonly base: string) {}

  async send(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: this.cookie,
        'x-csrf-token': this.csrf,
        'x-forwarded-for': this.address,
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return {
      status: res.status,
      text,
      headers: res.headers,
      body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null,
    };
  }
  get = (path: string) => this.send('GET', path);
  post = (path: string, body: unknown = {}, headers?: Record<string, string>) =>
    this.send('POST', path, body, headers);

  async login(email: string, code?: string) {
    const res = await this.post('/auth/login', { email, password: PASSWORD, code });
    if (res.status === 200) this.csrf = ((await this.get('/auth/me')).body as Me).csrfToken;
    return res;
  }
}

export interface World {
  app: NestExpressApplication;
  origin: string;
  owner: pg.Client;
  appDb: pg.Client;
  admin: Client;
  church: Branch;
  /** The first satellite. */
  main: Branch;
  /** Adds a satellite, or a hub, under the church or another place. */
  place: (name: string, code: string, kind?: 'hub' | 'satellite', parentId?: string) => Promise<string>;
  anon: () => Client;
  /** Has the role at a satellite, which is also their own. Without one, both are the main satellite. */
  staff: (
    role: string,
    at?: { home?: string; at?: string },
  ) => Promise<{ client: Client; id: string; email: string; attendeeId: string }>;
  event: (
    by: Client,
    changes?: Record<string, unknown>,
    publish?: boolean,
  ) => Promise<{ id: string; code: string }>;
  close: () => Promise<void>;
}

export const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
let serial = 0;
export const person = (changes: Record<string, unknown> = {}) => ({
  firstName: `Test${++serial}`,
  lastName: `Person${serial}`,
  birthDate: '1990-05-05',
  phone: `0917${String(1_000_000 + serial)}`,
  consent: true,
  ...changes,
});
export const guardian = { name: 'Synthetic Guardian', phone: '09180000001', consent: true };

export function expectError(res: Reply, code: ErrorCode) {
  assert.equal(res.body?.code, code, `${res.status} ${res.text}`);
}
export function ok(res: Reply) {
  assert.equal(res.status, 200, res.text);
  return res.body;
}

export async function createWorld(config: { backupDir?: string } = {}): Promise<World> {
  const name = 'church_test_' + randomUUID().replace(/-/g, '');
  const root = new pg.Client({ connectionString: ownerUrl });
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);
  const url = new URL(ownerUrl);
  url.pathname = '/' + name;
  await migrate(url.href, 'app-test');
  await migrate(url.href, 'app-test'); // a second deploy must change nothing
  const owner = new pg.Client({ connectionString: url.href });
  await owner.connect();
  url.username = 'church_app';
  url.password = 'app-test';
  const appDb = new pg.Client({ connectionString: url.href });
  await appDb.connect();

  const app = await createApp({
    databaseUrl: url.href,
    appSecret: 'test-secret-'.repeat(4),
    secureCookies: true,
    port: 0,
    webDir: undefined,
    exportDir: undefined,
    backupDir: config.backupDir,
  });
  await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const anon = () => new Client(origin + '/api/v1');

  const adminId = uuidv7();
  const token = newToken();
  await owner.query(
    `INSERT INTO users (id, email, full_name, attendee_id) VALUES ($1, 'admin@example.test', 'Test Admin', $2)`,
    [adminId, await recordFor(wrap(owner), 'admin@example.test', 'Test Admin')],
  );
  await owner.query(
    `INSERT INTO user_roles SELECT $1, r.id, b.id FROM roles r, branches b WHERE r.is_system AND b.kind = 'church'`,
    [adminId],
  );
  await owner.query(`INSERT INTO password_links VALUES ($1, $2, now() + interval '1 day')`, [
    hashToken(token),
    adminId,
  ]);
  const admin = anon();
  ok(await admin.post('/auth/password/set', { token, password: PASSWORD }));
  ok(await admin.login('admin@example.test'));
  const roles: Role[] = ok(await admin.get('/roles'));
  const branches: Branch[] = ok(await admin.get('/branches'));
  const church = branches.find((b) => b.kind === 'church')!;
  const main = branches.find((b) => b.kind === 'satellite')!;
  // Most tests are not about D-groups; the D-group test turns this back on.
  await owner.query('UPDATE settings SET volunteers_need_dgroup = false');

  return {
    app,
    origin,
    owner,
    appDb,
    admin,
    church,
    main,
    async place(name, code, kind = 'satellite', parentId = church.id) {
      return ok(await admin.post('/branches', { name, code, kind, parentId })).id;
    },
    anon,
    async staff(role, where = {}) {
      const email = `staff${++serial}@example.test`;
      const record = ok(await admin.post('/attendees', person({ branchId: where.home ?? main.id })));
      const link: OneTimeLink = ok(
        await admin.post('/users', {
          email,
          attendeeId: record.id,
          roles: [
            { roleId: roles.find((r) => r.name === role)!.id, branchId: where.at ?? where.home ?? main.id },
          ],
        }),
      );
      const client = anon();
      ok(await client.post('/auth/password/set', { token: link.token, password: PASSWORD }));
      ok(await client.login(email));
      return { client, id: link.id, email, attendeeId: record.id };
    },
    async event(by, changes = {}, publish = true) {
      const body = {
        name: 'Youth Night',
        description: null,
        locationText: 'Main hall',
        sessions: [{ startsAt: inHours(3), endsAt: inHours(6) }],
        regOpensAt: inHours(-24),
        regClosesAt: inHours(2),
        capacity: null,
        branchId: main.id,
        ...changes,
      };
      const { id } = ok(await by.post('/events', body));
      if (publish) ok(await by.post(`/events/${id}/actions`, { action: 'publish' }));
      return { id, code: ok(await by.get(`/events/${id}`)).eventCode };
    },
    async close() {
      await app.close();
      await owner.end();
      await appDb.end();
      await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await root.end();
    },
  };
}
