import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type {
  Attendee,
  AttendeeDetail,
  AttendeeSummary,
  Candidate,
  Guardian,
  IssuedId,
  Parsed,
} from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { newIdBody, parseChurchId } from '../lib/church-id.js';
import { CONFIG, type Config } from '../lib/config.js';
import { hashToken, newToken } from '../lib/crypto.js';
import { Db, PAGE_SIZE, type Query, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { ageOn, isMinor, normalizePhone } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

export const QR_PREFIX = 'CHV1:';
const UUID = /^[0-9a-f-]{36}$/i;

type Person = Pick<
  Parsed<'createAttendee'>,
  'firstName' | 'lastName' | 'birthDate' | 'phone' | 'email' | 'guardian'
>;
export interface Match {
  id: string;
  churchId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  samePerson: boolean;
}
type Row = Omit<Attendee, 'age' | 'isMinor' | 'guardian'> & {
  guardianName: string | null;
  guardianPhone: string;
  guardianConsentAt: string;
  guardianConsentBy: Guardian['consentBy'];
  guardianVerifiedAt: string | null;
};
const COLUMNS = `a.id, a.church_id, a.first_name, a.last_name, a.status, a.birth_date, a.phone, a.email, a.branch_id, b.name AS branch_name,
  a.guardian_name, a.guardian_phone, a.guardian_consent_at, a.guardian_consent_by, a.guardian_verified_at, a.consent_recorded_at, a.created_at`;

function present(row: Row): Attendee {
  const { guardianName, guardianPhone, guardianConsentAt, guardianConsentBy, guardianVerifiedAt, ...rest } =
    row;
  return {
    ...rest,
    age: ageOn(row.birthDate),
    isMinor: isMinor(row.birthDate),
    guardian: guardianName
      ? {
          name: guardianName,
          phone: guardianPhone,
          consentAt: guardianConsentAt,
          consentBy: guardianConsentBy,
          verifiedAt: guardianVerifiedAt,
        }
      : null,
  };
}

/** Matches every word against names, or the whole text against a Church ID or phone number. */
function searchClause(term: string, first: number): { sql: string; params: unknown[] } {
  const words = term
    .trim()
    .slice(0, 100)
    .split(/\s+/)
    .map((w) => '%' + w.replace(/[\\%_]/g, '\\$&') + '%');
  const digits = term.replace(/\D/g, '');
  return {
    sql: `(((a.first_name || ' ' || a.last_name) ILIKE ALL ($${first}::text[])) OR a.id_body = $${first + 1} OR a.phone_normalized = $${first + 2})`,
    params: [words, parseChurchId(term), digits.length >= 7 ? normalizePhone(term) : null],
  };
}

@Injectable()
export class AttendeesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async list(q = '', cursor?: string) {
    const search = searchClause(q, 2);
    const rows = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id
       WHERE ($1::uuid IS NULL OR a.id < $1) AND (a.status <> 'erased' OR a.id_body = $3) AND ${search.sql} ORDER BY a.id DESC LIMIT ${PAGE_SIZE + 1}`,
      [cursor && UUID.test(cursor) ? cursor : null, ...search.params],
    );
    return toPage(rows.map(present));
  }

  /** No contact details, for helpers who only need to pick the right person. */
  async lookup(term = ''): Promise<AttendeeSummary[]> {
    if (term.trim().length < 2) return [];
    const search = searchClause(term, 1);
    const rows = await this.db.query<Omit<AttendeeSummary, 'isMinor'> & { birthDate: string }>(
      `SELECT a.id, church_id, first_name, last_name, status, birth_date FROM attendees a
       WHERE status = 'active' AND ${search.sql} ORDER BY last_name, first_name LIMIT 20`,
      search.params,
    );
    return rows.map(({ birthDate, ...r }) => ({ ...r, isMinor: isMinor(birthDate) }));
  }

  async get(id: string): Promise<AttendeeDetail> {
    const [row] = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id WHERE a.id = $1`,
      [id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    const history = await this.db.query<AttendeeDetail['history'][number]>(
      `SELECT e.id AS event_id, e.name AS event_name, e.starts_at, r.id IS NOT NULL AS registered, t.checked_in_at
       FROM events e
       LEFT JOIN event_registrations r ON r.event_id = e.id AND r.attendee_id = $1 AND r.status = 'registered'
       LEFT JOIN attendance_records t ON t.event_id = e.id AND t.attendee_id = $1 AND t.status = 'valid'
       WHERE r.id IS NOT NULL OR t.id IS NOT NULL ORDER BY e.starts_at DESC`,
      [id],
    );
    return { ...present(row), history };
  }

  findMatches(q: Query, p: Person) {
    return q<Match>(
      `SELECT * FROM (
         SELECT id, church_id, first_name, last_name, birth_date,
           (lower(first_name) = lower($1) AND lower(last_name) = lower($2) AND birth_date = $3) AS same_person,
           phone_normalized = $4 OR lower(email) = $5 AS same_contact
         FROM attendees WHERE status = 'active') m
       WHERE same_person OR same_contact ORDER BY same_person DESC LIMIT 5`,
      [p.firstName, p.lastName, p.birthDate, normalizePhone(p.phone), p.email ?? null],
    );
  }

  /** Stops two simultaneous submissions of the same person from both passing the duplicate check. */
  lockPerson(q: Query, p: Person) {
    return q('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${p.firstName}|${p.lastName}|${p.birthDate}`.toLowerCase(),
    ]);
  }

  async insert(q: Query, p: Person, by: { userId: string | null; branchId?: string }): Promise<IssuedId> {
    const minor = isMinor(p.birthDate);
    if (minor && !p.guardian) throw new AppError('GUARDIAN_REQUIRED');
    const guardian = minor ? p.guardian : null;
    const [branch] = await q<{ id: string; code: string }>(
      'SELECT id, code FROM branches WHERE is_active AND ($1::uuid IS NULL OR id = $1) ORDER BY created_at LIMIT 1',
      [by.branchId ?? null],
    );
    if (!branch) throw new AppError('NOT_FOUND');
    const id = uuidv7();
    const [row] = await q<{ churchId: string }>(
      `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, birth_date, phone, phone_normalized, email, branch_id,
         guardian_name, guardian_phone, guardian_consent_at, guardian_consent_by, guardian_verified_at, guardian_verified_by,
         consent_recorded_at, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
         CASE WHEN $11::text IS NULL THEN NULL ELSE now() END,
         CASE WHEN $11::text IS NULL THEN NULL WHEN $13::uuid IS NULL THEN 'self_declared' ELSE 'staff' END,
         CASE WHEN $11::text IS NULL OR $13::uuid IS NULL THEN NULL ELSE now() END,
         CASE WHEN $11::text IS NULL THEN NULL ELSE $13::uuid END,
         now(), $13, $13)
       RETURNING church_id`,
      [
        id,
        branch.code,
        newIdBody(),
        p.firstName,
        p.lastName,
        p.birthDate,
        p.phone ?? null,
        normalizePhone(p.phone),
        p.email ?? null,
        branch.id,
        guardian?.name ?? null,
        guardian?.phone ?? null,
        by.userId,
      ],
    );
    return {
      id,
      churchId: row!.churchId,
      displayName: `${p.firstName} ${p.lastName}`,
      token: await this.issueToken(q, id),
    };
  }

  private async issueToken(q: Query, attendeeId: string) {
    const token = QR_PREFIX + newToken();
    await q('INSERT INTO attendee_identifiers (id, attendee_id, token_hash) VALUES ($1, $2, $3)', [
      uuidv7(),
      attendeeId,
      hashToken(token),
    ]);
    return token;
  }

  create(ctx: Ctx, body: Parsed<'createAttendee'>): Promise<IssuedId> {
    return this.db.tx(async (q) => {
      await this.lockPerson(q, body);
      const matches = await this.findMatches(q, body);
      if (matches.length && !body.forceReason) {
        const candidates: Candidate[] = matches.map((m) => ({
          id: m.id,
          churchId: m.churchId,
          displayName: `${m.firstName} ${m.lastName}`,
        }));
        throw new AppError('DUPLICATE_ATTENDEE_CANDIDATES', { candidates, canCreate: true });
      }
      const issued = await this.insert(q, body, { userId: ctx.actor.id, branchId: body.branchId });
      await audit(
        q,
        ctx,
        matches.length ? 'attendee.created_despite_match' : 'attendee.created',
        'attendee',
        issued.id,
        { reason: body.forceReason },
      );
      return issued;
    });
  }

  update(ctx: Ctx, id: string, body: Parsed<'updateAttendee'>) {
    const guardian = isMinor(body.birthDate) ? body.guardian : null;
    if (isMinor(body.birthDate) && !guardian) throw new AppError('GUARDIAN_REQUIRED');
    return this.db.tx(async (q) => {
      const [row] = await q<Row>(
        `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id WHERE a.id = $1 AND a.status <> 'erased' FOR UPDATE OF a`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      const before = present(row);
      const sameGuardian =
        guardian?.name === before.guardian?.name && guardian?.phone === before.guardian?.phone;
      await q(
        `UPDATE attendees SET first_name = $2, last_name = $3, birth_date = $4, phone = $5, phone_normalized = $6, email = $7, status = $8,
           branch_id = $9, updated_at = now(), updated_by = $10 WHERE id = $1`,
        [
          id,
          body.firstName,
          body.lastName,
          body.birthDate,
          body.phone ?? null,
          normalizePhone(body.phone),
          body.email ?? null,
          body.status,
          body.branchId,
          ctx.actor.id,
        ],
      );
      // An adult's earlier guardian record is kept: it documents the consent given at the time.
      if (guardian && !sameGuardian)
        await q(
          `UPDATE attendees SET guardian_name = $2, guardian_phone = $3, guardian_consent_at = now(), guardian_consent_by = 'staff',
             guardian_verified_at = now(), guardian_verified_by = $4 WHERE id = $1`,
          [id, guardian.name, guardian.phone, ctx.actor.id],
        );
      await audit(q, ctx, 'attendee.updated', 'attendee', id, { before, after: body });
    });
  }

  rotateQr(ctx: Ctx, id: string): Promise<IssuedId> {
    return this.db.tx(async (q) => {
      const [row] = await q<{ churchId: string; firstName: string; lastName: string }>(
        `SELECT church_id, first_name, last_name FROM attendees WHERE id = $1 AND status <> 'erased' FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      await q(
        'UPDATE attendee_identifiers SET revoked_at = now() WHERE attendee_id = $1 AND revoked_at IS NULL',
        [id],
      );
      await audit(q, ctx, 'attendee.qr_rotated', 'attendee', id);
      return {
        id,
        churchId: row.churchId,
        displayName: `${row.firstName} ${row.lastName}`,
        token: await this.issueToken(q, id),
      };
    });
  }

  /** Cannot be undone. Attendance stays, under "Removed person", so event totals do not change. */
  erase(ctx: Ctx, id: string, body: Parsed<'eraseAttendee'>) {
    return this.db.tx(async (q) => {
      const [row] = await q<{ idBody: string }>(
        `SELECT id_body FROM attendees WHERE id = $1 AND status <> 'erased' FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      if (parseChurchId(body.churchId) !== row.idBody)
        throw new AppError('VALIDATION_FAILED', { fields: { churchId: 'This is not the Church ID shown.' } });
      const files = await q<{ filename: string }>('SELECT erase_attendee($1, $2) AS filename', [
        id,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'attendee.erased', 'attendee', id, { reason: body.reason });
      // The report job writes missing files again within minutes, from the cleaned copy.
      if (this.config.exportDir)
        for (const { filename } of files) await rm(join(this.config.exportDir, filename), { force: true });
    });
  }

  verifyGuardian(ctx: Ctx, id: string) {
    return this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE attendees SET guardian_verified_at = now(), guardian_verified_by = $2
         WHERE id = $1 AND guardian_name IS NOT NULL AND guardian_verified_at IS NULL RETURNING id`,
        [id, ctx.actor.id],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'attendee.guardian_verified', 'attendee', id);
    });
  }

  /** Finds a person from scanned QR text or a typed Church ID. */
  async resolve(q: Query, credential: string) {
    const isToken = credential.startsWith(QR_PREFIX);
    const [row] = await q<{
      id: string;
      churchId: string;
      firstName: string;
      lastName: string;
      birthDate: string;
    }>(
      `SELECT a.id, a.church_id, a.first_name, a.last_name, a.birth_date FROM attendees a WHERE a.status = 'active' AND ` +
        (isToken
          ? 'a.id = (SELECT attendee_id FROM attendee_identifiers WHERE token_hash = $1 AND revoked_at IS NULL)'
          : 'a.id_body = $1'),
      [isToken ? hashToken(credential) : parseChurchId(credential)],
    );
    if (!row) throw new AppError('ID_NOT_FOUND');
    return row;
  }
}
