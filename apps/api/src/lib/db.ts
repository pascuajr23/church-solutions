import { randomBytes } from 'node:crypto';
import pg from 'pg';

pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v); // keep birth dates as YYYY-MM-DD, not a local-time Date

export interface Query {
  <T>(sql: string, params?: unknown[]): Promise<T[]>;
}

const camel = (row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), v]),
  );

export const wrap =
  (client: pg.Pool | pg.ClientBase): Query =>
  async <T>(sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows.map(camel) as T[];

export class Db {
  private readonly pool: pg.Pool;
  readonly query: Query;

  constructor(url: string) {
    this.pool = new pg.Pool({
      connectionString: url,
      max: 20,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    });
    this.pool.on('error', (e) =>
      console.error(JSON.stringify({ level: 'error', event: 'db_pool', message: e.message })),
    );
    this.query = wrap(this.pool);
  }

  async tx<T>(fn: (q: Query) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  onModuleDestroy() {
    return this.pool.end();
  }
}

/** Time-ordered UUIDv7, so ordering by id is ordering by creation. */
export function uuidv7(): string {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export const PAGE_SIZE = 50;
/** Rows must be fetched with LIMIT PAGE_SIZE + 1, newest id first. */
export function toPage<T extends { id: string }>(rows: T[]) {
  const items = rows.slice(0, PAGE_SIZE);
  return { items, nextCursor: rows.length > PAGE_SIZE ? items.at(-1)!.id : null };
}
