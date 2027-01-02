import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type {
  Attendee,
  AttendeeDetail,
  AttendeeSummary,
  Candidate,
  DataQuality,
  DuplicatePair,
  Guardian,
  IssuedId,
  Parsed,
  Permission,
} from '@church/api-contract';
import { assertBelow } from '../admin/users.service.js';
import { audit } from '../lib/audit.js';
import { newIdBody, parseChurchId } from '../lib/church-id.js';
import { CONFIG, type Config } from '../lib/config.js';
import { hashToken, newToken, seal, unseal } from '../lib/crypto.js';
import { Db, PAGE_SIZE, type Query, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import {
  ageOn,
  dgroupLate,
  glcRecords,
  isMinor,
  lastDgroup,
  mask,
  missedDgroup,
  missedServices,
  normalizePhone,
  searchClause,
  lockDgroups,
} from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

export const QR_PREFIX = 'CHV1:';
const UUID = /^[0-9a-f-]{36}$/i;

type Person = Pick<
  Parsed<'createAttendee'>,
  'firstName' | 'lastName' | 'birthDate' | 'phone' | 'email' | 'guardian' | 'sex' | 'firstVisit'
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
  guardianRecord: Guardian['record'];
};
const COLUMNS = `a.id, a.church_id, a.first_name, a.last_name, a.status, a.birth_date, a.sex, a.phone, a.email, a.branch_id, b.name AS branch_name,
  a.guardian_name, a.guardian_phone, a.guardian_consent_at, a.guardian_consent_by, a.guardian_verified_at, a.consent_recorded_at, a.created_at,
  (SELECT json_build_object('id', g.id, 'name', g.first_name || ' ' || g.last_name, 'churchId', g.church_id)
   FROM attendees g WHERE g.id = a.guardian_attendee_id) AS guardian_record,
  COALESCE((SELECT json_agg(json_build_object('id', m.id, 'name', m.name, 'roles', mm.roles, 'isHead', mm.is_head) ORDER BY lower(m.name))
            FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE mm.attendee_id = a.id), '[]') AS ministries,
  (SELECT json_build_object('id', g.id, 'name', g.name) FROM dgroup_members m JOIN dgroups g ON g.id = m.dgroup_id WHERE m.attendee_id = a.id) AS dgroup,
  ${lastDgroup('a')} AS last_dgroup_at, ${dgroupLate('a')} AS dgroup_late,
  (SELECT ARRAY(SELECT DISTINCT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY 1)
   FROM users u WHERE u.attendee_id = a.id AND u.status = 'active') AS staff_roles`;
/** Whoever holds one of these at a place may find its people by name. */
const SEARCH: Permission[] = [
  'attendee.search_limited',
  'attendee.read',
  'user.manage',
  'dgroup.manage',
  'ministry.manage',
  'event.manage',
  'volunteer.manage',
  'glc.manage',
];
/** Young enough that someone must take them home. */
const CHILD = `a.status = 'active' AND a.birth_date > current_date - make_interval(years => (SELECT pickup_min_age FROM settings))`;
/** Another active record b that is likely person a, unless staff said they are not. */
const SAME_PERSON = `b.id <> a.id AND b.status = 'active' AND (
    (lower(b.first_name) = lower(a.first_name) AND lower(b.last_name) = lower(a.last_name) AND b.birth_date IS NOT DISTINCT FROM a.birth_date)
    OR b.phone_normalized = a.phone_normalized AND lower(b.first_name) = lower(a.first_name))
  AND NOT EXISTS (SELECT 1 FROM attendee_not_duplicates n WHERE n.first_id = LEAST(a.id, b.id) AND n.second_id = GREATEST(a.id, b.id))`;
/** Gaps the data quality page counts; a record with none of them is complete. */
const validPhone = (col: string) => `COALESCE(${col} ~ '^\\+?[0-9 ().-]+$' AND (
  regexp_replace(${col}, '\\D', '', 'g') ~ '^(0|63)?9[0-9]{9}$'
  OR regexp_replace(${col}, '\\D', '', 'g') ~ '^(0|63)[2-8][0-9]{7,9}$'
  OR (${col} LIKE '+%' AND regexp_replace(${col}, '\\D', '', 'g') ~ '^[1-9][0-9]{7,14}$'
      AND regexp_replace(${col}, '\\D', '', 'g') !~ '^63')), true)`;
const GAPS = [
  'no-birth',
  'no-sex',
  'no-phone',
  'no-email',
  'no-guardian',
  'no-pickup',
  'guardian-no-contact',
  'bad-contact',
  'duplicates',
] as const;
const SHOW: Record<string, string> = {
  staff: `EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active')`,
  volunteers: `(EXISTS (SELECT 1 FROM ministry_members m WHERE m.attendee_id = a.id) OR EXISTS (SELECT 1 FROM session_volunteers v WHERE v.attendee_id = a.id))`,
  // Leaders are in one too, also at the top of the tree.
  'no-sex': `a.status = 'active' AND a.sex IS NULL`,
  // Details to fix: each opens the person, where it is put right.
  'no-birth': `a.status = 'active' AND a.birth_date IS NULL`,
  'no-phone': `a.status = 'active' AND a.phone IS NULL AND a.guardian_phone IS NULL AND a.guardian_attendee_id IS NULL`,
  'no-guardian': `${CHILD} AND a.guardian_attendee_id IS NULL`,
  duplicates: `a.status = 'active' AND EXISTS (SELECT 1 FROM attendees b WHERE ${SAME_PERSON})`,
  'no-email': `a.status = 'active' AND a.email IS NULL AND a.guardian_attendee_id IS NULL`,
  // Entered before numbers were checked: the same rule as isValidPhone in the contract, and a plain email shape.
  'bad-contact': `a.status = 'active' AND (NOT ${validPhone('a.phone')} OR NOT ${validPhone('a.guardian_phone')}
    OR a.email !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$')`,
  // A child nobody may take home by scanning a card: no guardian record and no one else allowed.
  'no-pickup': `${CHILD} AND a.guardian_attendee_id IS NULL AND NOT EXISTS (SELECT 1 FROM pickup_people p WHERE p.child_id = a.id)`,
  'guardian-no-contact': `${CHILD} AND COALESCE(
    (SELECT g.phone IS NULL AND g.email IS NULL FROM attendees g WHERE g.id = a.guardian_attendee_id),
    a.guardian_name IS NOT NULL AND a.guardian_phone IS NULL)`,
  'no-dgroup': `a.status = 'active' AND NOT EXISTS (SELECT 1 FROM dgroup_members m WHERE m.attendee_id = a.id) AND NOT EXISTS (SELECT 1 FROM dgroups g WHERE g.leader_attendee_id = a.id)`,
  'at-dgroup': `a.status = 'active' AND NOT ${dgroupLate('a')}`,
  'dgroup-late': `a.status = 'active' AND ${dgroupLate('a')}`,
  leaders: 'EXISTS (SELECT 1 FROM dgroups g WHERE g.leader_attendee_id = a.id)',
  'leaders-late': `EXISTS (SELECT 1 FROM dgroups g JOIN branches gb ON gb.id = g.branch_id WHERE g.leader_attendee_id = a.id AND NOT EXISTS (
    SELECT 1 FROM dgroup_meetings t WHERE t.dgroup_id = g.id AND t.met_at >= now() - make_interval(months => gb.dgroup_warning_months)))`,
  'missed-services': missedServices('a'),
  'missed-dgroup': missedDgroup('a'),
  'glc-done': `EXISTS (SELECT 1 FROM glc_enrollments n WHERE n.attendee_id = a.id AND n.status = 'completed')`,
};

function present(row: Row): Attendee {
  const {
    guardianName,
    guardianPhone,
    guardianConsentAt,
    guardianConsentBy,
    guardianVerifiedAt,
    guardianRecord,
    ...rest
  } = row;
  return {
    ...rest,
    age: row.birthDate === null ? null : ageOn(row.birthDate),
    isMinor: isMinor(row.birthDate),
    guardian: guardianName
      ? {
          name: guardianName,
          phone: guardianPhone,
          consentAt: guardianConsentAt,
          consentBy: guardianConsentBy,
          verifiedAt: guardianVerifiedAt,
          record: guardianRecord,
        }
      : null,
  };
}

@Injectable()
export class AttendeesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Gaps in the records of each place they may change, worked out when asked. */
  async quality(ctx: Ctx): Promise<DataQuality> {
    const places = await this.db.query<Omit<DataQuality['places'][number], 'weeks'>>(
      `SELECT b.id AS branch_id, b.name AS branch_name, count(*)::int AS people,
         count(*) FILTER (WHERE NOT (${GAPS.map((g) => `COALESCE(${SHOW[g]}, false)`).join(' OR ')}))::int AS complete,
         json_build_object(${GAPS.map((g) => `'${g}', count(*) FILTER (WHERE ${SHOW[g]})`).join(', ')}) AS gaps
       FROM attendees a JOIN branches b ON b.id = a.branch_id
       WHERE a.status = 'active' AND a.branch_id = ANY($1) GROUP BY b.id, b.name ORDER BY lower(b.name)`,
      [ctx.actor.access.units('attendee.write')],
    );
    // This week's count is kept, so the trend builds up as the page is used.
    const weeks = await this.db.tx(async (q) => {
      for (const p of places)
        await q(
          `INSERT INTO data_quality_weeks (branch_id, week, people, complete, gaps)
           VALUES ($1, date_trunc('week', now() AT TIME ZONE 'Asia/Manila')::date, $2, $3, $4)
           ON CONFLICT (branch_id, week) DO UPDATE SET people = $2, complete = $3, gaps = $4`,
          [p.branchId, p.people, p.complete, JSON.stringify(p.gaps)],
        );
      return q<{ branchId: string; week: string; people: number; complete: number }>(
        `SELECT branch_id, to_char(week, 'YYYY-MM-DD') AS week, people, complete FROM data_quality_weeks
         WHERE branch_id = ANY($1) AND week > current_date - 84 ORDER BY week`,
        [places.map((p) => p.branchId)],
      );
    });
    return {
      places: places.map((p) => ({
        ...p,
        weeks: weeks.filter((w) => w.branchId === p.branchId).map(({ branchId: _, ...w }) => w),
      })),
    };
  }

  /** Likely pairs, each once, the older record first. */
  async duplicatePairs(ctx: Ctx): Promise<DuplicatePair[]> {
    const rows = await this.db.query<{ a: string; b: string }>(
      `SELECT a.id AS a, b.id AS b FROM attendees a JOIN attendees b ON a.id < b.id AND ${SAME_PERSON}
       WHERE a.status = 'active' AND a.branch_id = ANY($1) AND b.branch_id = ANY($1)
       ORDER BY a.id LIMIT 50`,
      [ctx.actor.access.units('attendee.write')],
    );
    const ids = [...new Set(rows.flatMap((r) => [r.a, r.b]))];
    const people = new Map(
      (
        await this.db.query<Row>(
          `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id WHERE a.id = ANY($1)`,
          [ids],
        )
      ).map((r) => [r.id, present(r)]),
    );
    return rows.map((r) => ({ first: people.get(r.a)!, second: people.get(r.b)! }));
  }

  notDuplicates(ctx: Ctx, firstId: string, secondId: string) {
    const [low, high] = [firstId, secondId].sort();
    return this.db.tx(async (q) => {
      const found = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = ANY($1) AND status = 'active'`,
        [[low, high]],
      );
      if (
        low === high ||
        found.length !== 2 ||
        found.some((p) => !ctx.actor.access.can('attendee.write', p.branchId))
      )
        throw new AppError('NOT_FOUND');
      await q(
        'INSERT INTO attendee_not_duplicates (first_id, second_id, decided_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [low, high, ctx.actor.id],
      );
      await audit(q, ctx, 'attendee.not_duplicate', 'attendee', low, { after: { other: high } });
    });
  }

  /** Fills in only what is empty, so nothing already on the record is overwritten from a list. */
  fill(ctx: Ctx, id: string, body: Parsed<'fillAttendee'>) {
    return this.db.tx(async (q) => {
      const [before] = await q<{
        birthDate: string | null;
        sex: string | null;
        phone: string | null;
        email: string | null;
        guardianName: string | null;
      }>(
        `SELECT birth_date, sex, phone, email, guardian_name FROM attendees WHERE id = $1 AND status = 'active' FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      const birthDate = before.birthDate ?? body.birthDate ?? null;
      if (!before.birthDate && body.birthDate && isMinor(birthDate) && !before.guardianName)
        throw new AppError('GUARDIAN_REQUIRED');
      const phone = before.phone ?? body.phone ?? null;
      await q(
        `UPDATE attendees SET birth_date = $2, sex = $3, phone = $4, phone_normalized = $5, email = $6, updated_at = now(), updated_by = $7
         WHERE id = $1`,
        [
          id,
          birthDate,
          before.sex ?? body.sex ?? null,
          phone,
          normalizePhone(phone),
          before.email ?? body.email ?? null,
          ctx.actor.id,
        ],
      );
      await audit(q, ctx, 'attendee.updated', 'attendee', id, { before, after: body });
    });
  }

  async list(ctx: Ctx, q = '', cursor?: string, show = '') {
    const idBody = parseChurchId(q);
    const params: unknown[] = [
      ctx.actor.access.units('attendee.read'),
      cursor && UUID.test(cursor) ? cursor : null,
      idBody,
      ctx.actor.access.units('attendee.minors'),
    ];
    // Looking after children ($4) shows only people under 18.
    const rows = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id
       WHERE (a.branch_id = ANY($1) OR (a.branch_id = ANY($4) AND a.birth_date > current_date - interval '18 years')) AND ($2::uuid IS NULL OR a.id < $2) AND (a.status <> 'erased' OR a.id_body = $3)
         AND ${searchClause(q, params)} AND ${Object.hasOwn(SHOW, show) ? SHOW[show] : 'true'}
       ORDER BY a.id DESC LIMIT ${PAGE_SIZE + 1}`,
      params,
    );
    return toPage(rows.map(present));
  }

  /**
   * No contact details, for helpers who only need to pick the right person. People of the actor's own places come first.
   * Anyone else is only found by their whole Church ID, which they gave the actor, or with volunteer.cross.
   */
  async lookup(ctx: Ctx, term = '', elsewhere = false): Promise<AttendeeSummary[]> {
    if (term.trim().length < 2) return [];
    const { access, permissions, homeBranchId } = ctx.actor;
    const everyone = elsewhere && permissions.has('volunteer.cross');
    const idBody = parseChurchId(term);
    const params: unknown[] = [access.units(...SEARCH), idBody];
    const rows = await this.db.query<
      Omit<AttendeeSummary, 'isMinor'> & { birthDate: string; branchId: string; branchName: string }
    >(
      `SELECT a.id, a.church_id, a.first_name, a.last_name, a.status, a.birth_date, a.branch_id, b.name AS branch_name,
         ${lastDgroup('a')} AS last_dgroup_at, ${dgroupLate('a')} AS dgroup_late
       FROM attendees a JOIN branches b ON b.id = a.branch_id
       WHERE a.status = 'active' AND (a.id_body = $2 OR ${everyone ? 'true' : 'a.branch_id = ANY($1)'} AND ${searchClause(term, params)})
       ORDER BY a.branch_id = ANY($1) DESC, a.last_name, a.first_name LIMIT 20`,
      params,
    );
    const own = access.places().add(homeBranchId);
    return rows.map(({ birthDate, branchId, branchName, lastDgroupAt, dgroupLate: late, ...r }) => ({
      ...r,
      isMinor: isMinor(birthDate),
      ...(!own.has(branchId) && { otherSatellite: branchName }),
      ...((everyone || this.maySearch(ctx, branchId)) && { lastDgroupAt, dgroupLate: late }),
    }));
  }

  private maySearch({ actor }: Ctx, branchId: string) {
    return SEARCH.some((p) => actor.access.can(p, branchId));
  }

  async get(id: string): Promise<AttendeeDetail> {
    const [row] = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM attendees a JOIN branches b ON b.id = a.branch_id WHERE a.id = $1`,
      [id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    const history = await this.db.query<AttendeeDetail['history'][number]>(
      `SELECT e.id AS event_id, e.name AS event_name, e.starts_at, bool_or(x.registered) AS registered, min(x.at) AS checked_in_at
       FROM (SELECT event_id, true AS registered, NULL::timestamptz AS at FROM event_registrations
             WHERE attendee_id = $1 AND status = 'registered'
             UNION ALL
             SELECT event_id, false, checked_in_at FROM attendance_records WHERE attendee_id = $1 AND status = 'valid') x
       JOIN events e ON e.id = x.event_id GROUP BY e.id ORDER BY e.starts_at DESC`,
      [id],
    );
    const volunteering = await this.db.query<AttendeeDetail['volunteering'][number]>(
      `SELECT e.id AS event_id, e.name AS event_name, s.id AS session_id, s.name AS session_name, s.starts_at, v.role
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE v.attendee_id = $1 AND s.ends_at > now() AND e.status <> 'cancelled' ORDER BY s.starts_at`,
      [id],
    );
    const leads = await this.db.query<{ id: string; name: string }>(
      'SELECT id, name FROM dgroups WHERE leader_attendee_id = $1 ORDER BY lower(name)',
      [id],
    );
    const household = await this.db.query<AttendeeDetail['household'][number]>(
      `SELECT a.id, a.church_id, a.first_name || ' ' || a.last_name AS name,
         CASE WHEN a.id = me.guardian_attendee_id THEN 'guardian' WHEN a.guardian_attendee_id = me.id THEN 'child' ELSE 'sibling' END AS relation
       FROM attendees me JOIN attendees a ON a.status = 'active' AND a.id <> me.id AND (
         a.id = me.guardian_attendee_id OR a.guardian_attendee_id = me.id OR a.guardian_attendee_id = me.guardian_attendee_id)
       WHERE me.id = $1 ORDER BY a.id = me.guardian_attendee_id DESC, a.birth_date NULLS LAST LIMIT 30`,
      [id],
    );
    return {
      ...present(row),
      history,
      volunteering,
      leads,
      household,
      glc: await glcRecords(this.db.query, id),
    };
  }

  /** From every satellite, because one person has one record in the whole church. */
  findMatches(q: Query, p: Person) {
    const same = `(lower(last_name) = lower($2) AND lower(first_name) = lower($1) AND birth_date = $3)`;
    return q<Match & { branchId: string }>(
      `SELECT id, church_id, first_name, last_name, birth_date, branch_id, ${same} IS TRUE AS same_person
       FROM attendees WHERE status = 'active' AND (${same} OR phone_normalized = $4 OR lower(email) = $5)
       ORDER BY same_person DESC LIMIT 5`,
      [p.firstName, p.lastName, p.birthDate, normalizePhone(p.phone), p.email ?? null],
    );
  }

  /** Someone from elsewhere has to show their ID card, so staff learn no more than that there is a record. */
  candidates(ctx: Ctx, matches: (Match & { branchId: string })[]): Candidate[] {
    return matches.map((m) => {
      const displayName = `${m.firstName} ${m.lastName}`;
      return this.maySearch(ctx, m.branchId)
        ? { id: m.id, churchId: m.churchId, displayName }
        : { displayName: isMinor(m.birthDate) ? null : mask(displayName) };
    });
  }

  /** Stops two simultaneous submissions of the same person from both passing the duplicate check. */
  lockPerson(q: Query, p: Person) {
    return q('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${p.firstName}|${p.lastName}|${p.birthDate}`.toLowerCase(),
    ]);
  }

  async insert(q: Query, p: Person, by: { userId: string | null; branchId: string }): Promise<IssuedId> {
    const minor = isMinor(p.birthDate);
    if (minor && !p.guardian) throw new AppError('GUARDIAN_REQUIRED');
    const guardian = minor ? p.guardian : null;
    const [branch] = await q<{ id: string; code: string }>(
      `SELECT id, code FROM branches WHERE id = $1 AND is_active AND kind = 'satellite'`,
      [by.branchId],
    );
    if (!branch) throw new AppError('NOT_FOUND');
    const id = uuidv7();
    const [row] = await q<{ churchId: string }>(
      `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, birth_date, phone, phone_normalized, email, branch_id,
         guardian_name, guardian_phone, guardian_consent_at, guardian_consent_by, guardian_verified_at, guardian_verified_by,
         consent_recorded_at, consent_version, created_by, updated_by, sex, first_visit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
         CASE WHEN $11::text IS NULL THEN NULL ELSE now() END,
         CASE WHEN $11::text IS NULL THEN NULL WHEN $13::uuid IS NULL THEN 'self_declared' ELSE 'staff' END,
         CASE WHEN $11::text IS NULL OR $13::uuid IS NULL THEN NULL ELSE now() END,
         CASE WHEN $11::text IS NULL THEN NULL ELSE $13::uuid END,
         now(), (SELECT notice_version FROM settings), $13, $13, $14, $15)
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
        p.sex ?? null,
        p.firstVisit ?? null,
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
    await q(
      'INSERT INTO attendee_identifiers (id, attendee_id, token_hash, sealed_token) VALUES ($1, $2, $3, $4)',
      [uuidv7(), attendeeId, hashToken(token), seal(this.config.appSecret, token)],
    );
    return token;
  }

  create(ctx: Ctx, body: Parsed<'createAttendee'>): Promise<IssuedId> {
    const branchId = body.branchId ?? ctx.actor.homeBranchId;
    if (!ctx.actor.access.can('attendee.create', branchId))
      throw body.branchId
        ? new AppError('NOT_FOUND')
        : new AppError('VALIDATION_FAILED', { fields: { branchId: 'Choose a satellite.' } });
    return this.db.tx(async (q) => {
      await this.lockPerson(q, body);
      const matches = await this.findMatches(q, body);
      if (matches.length && !body.forceReason)
        throw new AppError('DUPLICATE_ATTENDEE_CANDIDATES', {
          candidates: this.candidates(ctx, matches),
          canCreate: true,
        });
      const issued = await this.insert(q, body, { userId: ctx.actor.id, branchId });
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
      if (body.branchId !== row.branchId) {
        const { access } = ctx.actor;
        const branch = await q(`SELECT 1 FROM branches WHERE id = $1 AND is_active AND kind = 'satellite'`, [
          body.branchId,
        ]);
        if (
          !branch.length ||
          !access.can('attendee.write', row.branchId) ||
          !access.can('attendee.write', body.branchId)
        )
          throw new AppError('NOT_FOUND');
      }
      // The D-group's name may contain its leader's name, which erasing them could not find here.
      const { dgroup: _, ministries: __, lastDgroupAt: ___, dgroupLate: ____, ...before } = present(row);
      const sameGuardian =
        guardian?.name === before.guardian?.name && guardian?.phone === before.guardian?.phone;
      await q(
        `UPDATE attendees SET first_name = $2, last_name = $3, birth_date = $4, phone = $5, phone_normalized = $6, email = $7, status = $8,
           branch_id = $9, updated_at = now(), updated_by = $10, sex = COALESCE($11, sex) WHERE id = $1`,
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
          body.sex ?? null,
        ],
      );
      await q('UPDATE users SET full_name = $2 WHERE attendee_id = $1', [
        id,
        `${body.firstName} ${body.lastName}`,
      ]);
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

  setSex(ctx: Ctx, id: string, sex: 'male' | 'female') {
    return this.db.tx(async (q) => {
      const [row] = await q<{ sex: string | null }>(
        `SELECT sex FROM attendees WHERE id = $1 AND status <> 'erased' FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      await q('UPDATE attendees SET sex = $2, updated_at = now(), updated_by = $3 WHERE id = $1', [
        id,
        sex,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'attendee.updated', 'attendee', id, { before: { sex: row.sex }, after: { sex } });
    });
  }

  setStatus(ctx: Ctx, id: string, status: 'active' | 'inactive') {
    return this.db.tx(async (q) => {
      const [row] = await q<{ status: string }>(
        `SELECT status FROM attendees WHERE id = $1 AND status IN ('active', 'inactive') FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      if (row.status === status) return;
      await q('UPDATE attendees SET status = $2, updated_at = now(), updated_by = $3 WHERE id = $1', [
        id,
        status,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'attendee.updated', 'attendee', id, {
        before: { status: row.status },
        after: { status },
      });
    });
  }

  setBranch(ctx: Ctx, id: string, branchId: string) {
    return this.db.tx(async (q) => {
      const [row] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status <> 'erased' FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      if (row.branchId === branchId) return;
      const { access } = ctx.actor;
      const branch = await q(`SELECT 1 FROM branches WHERE id = $1 AND is_active AND kind = 'satellite'`, [
        branchId,
      ]);
      if (
        !branch.length ||
        !access.can('attendee.write', row.branchId) ||
        !access.can('attendee.write', branchId)
      )
        throw new AppError('NOT_FOUND');
      await q('UPDATE attendees SET branch_id = $2, updated_at = now(), updated_by = $3 WHERE id = $1', [
        id,
        branchId,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'attendee.updated', 'attendee', id, {
        before: { branchId: row.branchId },
        after: { branchId },
      });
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
        'UPDATE attendee_identifiers SET revoked_at = now(), sealed_token = NULL WHERE attendee_id = $1 AND revoked_at IS NULL',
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

  /** The card as it was issued, for reprinting. It only makes a QR code for someone who never had one. */
  showCard(ctx: Ctx, id: string): Promise<IssuedId> {
    return this.db.tx(async (q) => {
      const [row] = await q<{
        churchId: string;
        displayName: string;
        tokenHash: string | null;
        sealedToken: string | null;
      }>(
        `SELECT a.church_id, a.first_name || ' ' || a.last_name AS display_name, i.token_hash, i.sealed_token
         FROM attendees a LEFT JOIN attendee_identifiers i ON i.attendee_id = a.id AND i.revoked_at IS NULL
         WHERE a.id = $1 AND a.status = 'active' ORDER BY i.issued_at DESC LIMIT 1 FOR UPDATE OF a`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      const never =
        !row.tokenHash &&
        !(await q('SELECT 1 FROM attendee_identifiers WHERE attendee_id = $1', [id])).length;
      const token = never
        ? await this.issueToken(q, id)
        : row.sealedToken && unseal(this.config.appSecret, row.sealedToken);
      if (!token || (!never && hashToken(token) !== row.tokenHash)) throw new AppError('CARD_NOT_KEPT');
      await audit(q, ctx, 'attendee.card_shown', 'attendee', id);
      return { id, churchId: row.churchId, displayName: row.displayName, token };
    });
  }

  /** Cannot be undone. Attendance stays, under "Removed person", so event totals do not change. */
  async erase(ctx: Ctx, id: string, body: Parsed<'eraseAttendee'>) {
    const files = await this.db.tx(async (q) => {
      const [row] = await q<{ idBody: string; branchId: string }>(
        `SELECT id_body, branch_id FROM attendees WHERE id = $1 AND status <> 'erased' FOR UPDATE`,
        [id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      if (parseChurchId(body.churchId) !== row.idBody)
        throw new AppError('VALIDATION_FAILED', { fields: { churchId: 'This is not the Church ID shown.' } });
      const [account] = await q<{ id: string }>('SELECT id FROM users WHERE attendee_id = $1 FOR UPDATE', [
        id,
      ]);
      if (account) await this.assertMayRemove(q, ctx, account.id, row.branchId);
      const erasedFiles = await q<{ filename: string }>('SELECT erase_attendee($1, $2) AS filename', [
        id,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'attendee.erased', 'attendee', id, { reason: body.reason });
      return erasedFiles;
    });
    await this.forgetFiles(files);
  }

  /** Moves everything from a duplicate to this person, then erases the duplicate. Cannot be undone. */
  async merge(ctx: Ctx, id: string, duplicateId: string) {
    const files = await this.db.tx(async (q) => {
      await lockDgroups(q);
      const people = await q<{
        id: string;
        churchId: string;
        branchId: string;
        status: string;
        userId: string | null;
      }>(
        `SELECT a.id, a.church_id, a.branch_id, a.status, (SELECT u.id FROM users u WHERE u.attendee_id = a.id) AS user_id
         FROM attendees a WHERE a.id IN ($1, $2) AND a.status <> 'erased' ORDER BY a.id FOR UPDATE`,
        [id, duplicateId],
      );
      const kept = people.find((p) => p.id === id);
      const duplicate = people.find((p) => p.id === duplicateId);
      const { access } = ctx.actor;
      if (
        !kept ||
        !duplicate ||
        !access.can('attendee.erase', kept.branchId) ||
        !access.can('attendee.erase', duplicate.branchId)
      )
        throw new AppError('NOT_FOUND');
      if (kept === duplicate) throw new AppError('CONFLICT', { title: 'Choose a different person.' });
      if (kept.status !== 'active')
        throw new AppError('CONFLICT', { title: 'This person is not active. Make them active first.' });
      if (duplicate.userId) {
        if (kept.userId) await this.assertMayRemove(q, ctx, duplicate.userId, duplicate.branchId);
        else if (!access.can('user.manage', kept.branchId) || !access.can('user.manage', duplicate.branchId))
          throw new AppError('FORBIDDEN');
      }
      const changed = await q<{ filename: string }>('SELECT merge_attendee($1, $2, $3) AS filename', [
        id,
        duplicateId,
        ctx.actor.id,
      ]);
      // They may now lead more, so the same rule applies as for giving someone a role.
      const account = kept.userId ?? duplicate.userId;
      if (account) await assertBelow(q, ctx, account);
      const loop = await q(
        `WITH RECURSIVE below AS (
           SELECT id FROM dgroups WHERE leader_attendee_id = $1
           UNION
           SELECT g.id FROM below JOIN dgroup_members m ON m.dgroup_id = below.id JOIN dgroups g ON g.leader_attendee_id = m.attendee_id)
         SELECT 1 FROM below JOIN dgroup_members m ON m.dgroup_id = below.id WHERE m.attendee_id = $1`,
        [id],
      );
      if (loop.length)
        throw new AppError('CONFLICT', {
          title: 'One of them is in a D-group below the other. Take them out of that D-group first.',
        });
      await audit(q, ctx, 'attendee.merged', 'attendee', id, { after: { duplicate: duplicate.churchId } });
      return changed;
    });
    await this.forgetFiles(files);
  }

  /** Removing a person removes their sign-in too, so the rules for managing accounts apply. */
  private async assertMayRemove(q: Query, ctx: Ctx, userId: string, branchId: string) {
    if (userId === ctx.actor.id)
      throw new AppError('CONFLICT', {
        title: 'You are signed in as this person, so you cannot remove them.',
      });
    if (!ctx.actor.access.can('user.manage', branchId)) throw new AppError('FORBIDDEN');
    await assertBelow(q, ctx, userId);
  }

  private async forgetFiles(files: { filename: string }[]) {
    // The report job writes missing files again within minutes, from the cleaned copy.
    if (this.config.exportDir)
      for (const { filename } of files) await rm(join(this.config.exportDir, filename), { force: true });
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

  /** The same person as resolve gives, found by their record ID. */
  async byId(q: Query, id: string) {
    const [row] = await q<{
      id: string;
      churchId: string;
      firstName: string;
      lastName: string;
      birthDate: string;
    }>(
      `SELECT id, church_id, first_name, last_name, birth_date FROM attendees WHERE id = $1 AND status = 'active'`,
      [id],
    );
    if (!row) throw new AppError('ID_NOT_FOUND');
    return row;
  }

  /** Only the QR code, so nobody acts for someone else by typing their Church ID. */
  async resolveScanned(q: Query, credential: string) {
    if (!credential.startsWith(QR_PREFIX)) throw new AppError('SCAN_REQUIRED');
    return this.resolve(q, credential);
  }
}
