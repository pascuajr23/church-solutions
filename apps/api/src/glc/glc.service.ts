import { Inject, Injectable } from '@nestjs/common';
import type { GlcClass, GlcClassSummary, GlcCourse, GlcRecord, Parsed } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { glcRecords } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

const CLASS = `SELECT c.id, c.course_id, k.name AS course_name, c.branch_id, b.name AS branch_name, c.name, c.teacher_id,
    t.first_name || ' ' || t.last_name AS teacher_name, c.location_id, c.location_text, c.status, s.*,
    (SELECT count(*)::int FROM glc_enrollments e WHERE e.class_id = c.id AND e.status <> 'dropped') AS student_count`;
const FROM = `FROM glc_classes c JOIN glc_courses k ON k.id = c.course_id JOIN branches b ON b.id = c.branch_id
  LEFT JOIN attendees t ON t.id = c.teacher_id CROSS JOIN LATERAL (
    SELECT min(starts_at) AS starts_at, max(ends_at) AS ends_at, min(starts_at) FILTER (WHERE ends_at > now()) AS next_at,
      count(*)::int AS session_count FROM glc_sessions WHERE class_id = c.id) s`;

interface ClassRow {
  courseId: string;
  branchId: string;
  teacherId: string | null;
  locationId: string | null;
  status: GlcClass['status'];
}

@Injectable()
export class GlcService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
  ) {}

  courses() {
    return this.db.query<GlcCourse>(
      'SELECT id, position, name, description, requirements, min_attendance, is_active FROM glc_courses ORDER BY position, lower(name)',
    );
  }

  saveCourse(ctx: Ctx, id: string | null, body: Parsed<'saveGlcCourse'>) {
    return this.db.tx(async (q) => {
      const courseId = id ?? uuidv7();
      const [before] = await q<GlcCourse>('SELECT * FROM glc_courses WHERE id = $1 FOR UPDATE', [courseId]);
      if (id && !before) throw new AppError('NOT_FOUND');
      await q(
        `INSERT INTO glc_courses (id, position, name, description, requirements, min_attendance, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET position = $2, name = $3, description = $4, requirements = $5, min_attendance = $6, is_active = $7`,
        [
          courseId,
          body.position,
          body.name,
          body.description,
          [...new Set(body.requirements)],
          body.minAttendance,
          body.isActive,
        ],
      );
      await audit(q, ctx, id ? 'glc_course.updated' : 'glc_course.created', 'glc_course', courseId, {
        before,
        after: body,
      });
      return { id: courseId };
    });
  }

  /** Finished before the app, or taken back: the person's other classes stay as they are. */
  recordFinished(ctx: Ctx, attendeeId: string, body: Parsed<'recordGlc'>) {
    return this.db.tx(async (q) => {
      const [person] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
        [attendeeId],
      );
      const [course] = await q<{ name: string }>('SELECT name FROM glc_courses WHERE id = $1', [
        body.courseId,
      ]);
      if (!person || !course) throw new AppError('NOT_FOUND');
      let [record] = await q<{ id: string }>(
        'SELECT id FROM glc_classes WHERE is_record AND course_id = $1 AND branch_id = $2',
        [body.courseId, person.branchId],
      );
      if (!record && body.finished) {
        record = { id: uuidv7() };
        await q(
          `INSERT INTO glc_classes (id, course_id, branch_id, name, status, is_record, created_by)
           VALUES ($1, $2, $3, $4, 'finished', true, $5)`,
          [
            record.id,
            body.courseId,
            person.branchId,
            `${course.name}, finished before the app`,
            ctx.actor.id,
          ],
        );
      }
      if (body.finished)
        await q(
          // Noon in Manila, so the day shows the same everywhere.
          `INSERT INTO glc_enrollments (class_id, attendee_id, status, completed_at)
           VALUES ($1, $2, 'completed', COALESCE(($3::date + time '12:00') AT TIME ZONE 'Asia/Manila', now()))
           ON CONFLICT (class_id, attendee_id) DO UPDATE SET status = 'completed', completed_at = EXCLUDED.completed_at`,
          [record!.id, attendeeId, body.finishedOn ?? null],
        );
      else if (record)
        await q('DELETE FROM glc_enrollments WHERE class_id = $1 AND attendee_id = $2', [
          record.id,
          attendeeId,
        ]);
      await audit(q, ctx, 'glc.recorded', 'attendee', attendeeId, { after: body });
    });
  }

  /** A class stays under "now" until someone finishes it, also after its last session. */
  list(ctx: Ctx, when?: string) {
    const past = when === 'past';
    return this.db.query<GlcClassSummary>(
      `${CLASS} ${FROM} WHERE c.branch_id = ANY($1) AND NOT c.is_record AND ${past ? "c.status <> 'open'" : "c.status = 'open'"}
       ORDER BY ${past ? 's.ends_at DESC' : 'COALESCE(s.next_at, s.ends_at)'}, c.id LIMIT 1000`,
      [ctx.actor.access.units('glc.manage')],
    );
  }

  async get(id: string): Promise<GlcClass> {
    const [row] = await this.db.query<Omit<GlcClass, 'sessions' | 'students'>>(
      `${CLASS}, k.requirements, k.min_attendance ${FROM} WHERE c.id = $1`,
      [id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    const sessions = await this.db.query<GlcClass['sessions'][number]>(
      `SELECT id, topic, starts_at, ends_at, ARRAY(SELECT attendee_id FROM glc_attendance WHERE session_id = s.id) AS attendee_ids
       FROM glc_sessions s WHERE class_id = $1 ORDER BY starts_at, id`,
      [id],
    );
    const students = await this.db.query<GlcClass['students'][number]>(
      `SELECT a.id AS attendee_id, a.church_id, a.first_name || ' ' || a.last_name AS display_name,
         CASE WHEN a.branch_id <> $2 THEN b.name END AS other_satellite, e.status, e.requirements_done, e.completed_at
       FROM glc_enrollments e JOIN attendees a ON a.id = e.attendee_id JOIN branches b ON b.id = a.branch_id
       WHERE e.class_id = $1 ORDER BY lower(a.last_name), lower(a.first_name), a.id`,
      [id, row.branchId],
    );
    return { ...row, sessions, students };
  }

  create(ctx: Ctx, body: Parsed<'saveGlcClass'>) {
    if (!ctx.actor.access.can('glc.manage', body.branchId)) throw new AppError('NOT_FOUND');
    return this.db.tx(async (q) => {
      const id = uuidv7();
      const rows = await q(
        `INSERT INTO glc_classes (id, course_id, branch_id, name, created_by)
         SELECT $1, k.id, b.id, $4, $5 FROM glc_courses k, branches b WHERE k.id = $2 AND k.is_active AND b.id = $3 AND b.is_active RETURNING id`,
        [id, body.courseId, body.branchId, body.name, ctx.actor.id],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await this.saveDetails(q, ctx, id, body, {
        branchId: body.branchId,
        teacherId: null,
        locationId: null,
      });
      await audit(q, ctx, 'glc_class.created', 'glc_class', id, { after: body });
      return { id };
    });
  }

  update(ctx: Ctx, id: string, body: Parsed<'saveGlcClass'>) {
    return this.db.tx(async (q) => {
      const before = await this.lockOpen(q, id);
      await this.saveDetails(q, ctx, id, body, before);
      await audit(q, ctx, 'glc_class.updated', 'glc_class', id, { before, after: body });
    });
  }

  /** The lock makes changes to one class wait for each other. */
  private async lock(q: Query, id: string) {
    const [row] = await q<ClassRow>(
      'SELECT name, course_id, branch_id, teacher_id, location_id, location_text, status FROM glc_classes WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  private async lockOpen(q: Query, id: string) {
    const row = await this.lock(q, id);
    if (row.status !== 'open')
      throw new AppError('INVALID_TRANSITION', {
        title: `This class is ${row.status}. Open it again to change it.`,
      });
    return row;
  }

  private async saveDetails(
    q: Query,
    ctx: Ctx,
    id: string,
    body: Parsed<'saveGlcClass'>,
    before: Pick<ClassRow, 'branchId' | 'teacherId' | 'locationId'>,
  ) {
    const { access } = ctx.actor;
    // A teacher or location that is already there may stay, also when this person could not choose it.
    if (body.teacherId && body.teacherId !== before.teacherId) {
      const [teacher] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
        [body.teacherId],
      );
      if (
        !teacher ||
        !(access.can('glc.manage', teacher.branchId) || access.can('volunteer.cross', before.branchId))
      )
        throw new AppError('NOT_FOUND', { title: 'We could not find that teacher.' });
    }
    let locationText = body.locationText;
    if (body.locationId) {
      const [location] = await q<{ label: string }>(
        `SELECT concat_ws(', ', l.name, l.address) AS label FROM locations l
         WHERE l.id = $1 AND (l.id = $3 OR (l.is_active AND EXISTS (
           SELECT 1 FROM branch_tree t WHERE t.ancestor_id = l.branch_id AND t.descendant_id = $2)))`,
        [body.locationId, before.branchId, before.locationId],
      );
      if (!location) throw new AppError('NOT_FOUND', { title: 'We could not find that location.' });
      locationText = location.label;
    }
    await q(
      'UPDATE glc_classes SET name = $2, teacher_id = $3, location_id = $4, location_text = $5 WHERE id = $1',
      [id, body.name, body.teacherId ?? null, body.locationId ?? null, locationText],
    );
    await this.saveSessions(q, id, body.sessions);
  }

  private async saveSessions(q: Query, classId: string, sessions: Parsed<'saveGlcClass'>['sessions']) {
    const current = await q<{ id: string; used: boolean }>(
      'SELECT id, EXISTS (SELECT 1 FROM glc_attendance WHERE session_id = s.id) AS used FROM glc_sessions s WHERE class_id = $1',
      [classId],
    );
    if (sessions.some((s) => s.id && !current.some((c) => c.id === s.id))) throw new AppError('NOT_FOUND');
    const removed = current.filter((c) => !sessions.some((s) => s.id === c.id));
    if (removed.some((r) => r.used))
      throw new AppError('SESSION_IN_USE', { title: 'A session with attendance cannot be removed.' });
    await q('DELETE FROM glc_sessions WHERE id = ANY($1)', [removed.map((r) => r.id)]);
    for (const s of sessions)
      await q(
        `INSERT INTO glc_sessions (id, class_id, topic, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET topic = $3, starts_at = $4, ends_at = $5`,
        [s.id ?? uuidv7(), classId, s.topic, s.startsAt, s.endsAt],
      );
  }

  setStatus(ctx: Ctx, id: string, status: GlcClass['status']) {
    return this.db.tx(async (q) => {
      const before = await this.lock(q, id);
      if ((before.status === 'open') === (status === 'open'))
        throw new AppError('INVALID_TRANSITION', { title: `This class is already ${before.status}.` });
      await q('UPDATE glc_classes SET status = $2 WHERE id = $1', [id, status]);
      await audit(q, ctx, 'glc_class.status_changed', 'glc_class', id, {
        before: { status: before.status },
        after: { status },
      });
    });
  }

  enroll(ctx: Ctx, id: string, body: Parsed<'glcEnroll'>) {
    return this.db.tx(async (q) => {
      await this.lockOpen(q, id);
      const person = body.credential
        ? await this.attendees.resolve(q, body.credential)
        : await this.ownPerson(q, ctx, body.attendeeId!);
      // Someone who dropped out can come back, with what they attended before.
      const rows = await q(
        `INSERT INTO glc_enrollments AS e (class_id, attendee_id) VALUES ($1, $2)
         ON CONFLICT (class_id, attendee_id) DO UPDATE SET status = 'enrolled' WHERE e.status = 'dropped' RETURNING class_id`,
        [id, person.id],
      );
      if (!rows.length) throw new AppError('ALREADY_ENROLLED');
      await audit(q, ctx, 'glc_class.enrolled', 'glc_class', id, { after: { attendeeId: person.id } });
      return { attendeeId: person.id, displayName: `${person.firstName} ${person.lastName}` };
    });
  }

  private async ownPerson(q: Query, ctx: Ctx, attendeeId: string) {
    const [person] = await q<{ id: string; firstName: string; lastName: string; branchId: string }>(
      `SELECT id, first_name, last_name, branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
      [attendeeId],
    );
    if (!person || !ctx.actor.access.can('glc.manage', person.branchId)) throw new AppError('ID_NOT_FOUND');
    return person;
  }

  updateEnrollment(ctx: Ctx, id: string, body: Parsed<'glcEnrollment'>) {
    return this.db.tx(async (q) => {
      await this.lockOpen(q, id);
      const [before] = await q<{
        status: GlcRecord['status'];
        requirementsDone: string[];
        requirements: string[];
        attendedEnough: boolean;
      }>(
        `SELECT e.status, e.requirements_done, k.requirements,
           (SELECT count(*) * 100 >= k.min_attendance * (SELECT count(*) FROM glc_sessions WHERE class_id = c.id)
            FROM glc_attendance t JOIN glc_sessions s ON s.id = t.session_id WHERE s.class_id = c.id AND t.attendee_id = e.attendee_id) AS attended_enough
         FROM glc_enrollments e JOIN glc_classes c ON c.id = e.class_id JOIN glc_courses k ON k.id = c.course_id
         WHERE e.class_id = $1 AND e.attendee_id = $2`,
        [id, body.attendeeId],
      );
      if (!before) throw new AppError('NOT_FOUND');
      const done = [...new Set(body.requirementsDone ?? before.requirementsDone)];
      // One that was recorded before the course changed may stay.
      if (done.some((r) => !before.requirements.includes(r) && !before.requirementsDone.includes(r)))
        throw new AppError('VALIDATION_FAILED', {
          fields: { requirementsDone: 'This is not a requirement of the course.' },
        });
      const status = body.status ?? before.status;
      const completes = status === 'completed' && before.status !== 'completed';
      const finished = before.attendedEnough && before.requirements.every((r) => done.includes(r));
      if (completes && !finished && !body.anyway) throw new AppError('NOT_FINISHED');
      await q(
        `UPDATE glc_enrollments SET status = $3, requirements_done = $4,
           completed_at = CASE WHEN $3 = 'completed' THEN COALESCE(completed_at, now()) END WHERE class_id = $1 AND attendee_id = $2`,
        [id, body.attendeeId, status, done],
      );
      await audit(
        q,
        ctx,
        completes && !finished ? 'glc_class.completed_anyway' : 'glc_class.enrollment_updated',
        'glc_class',
        id,
        {
          before: { status: before.status, requirementsDone: before.requirementsDone },
          after: { attendeeId: body.attendeeId, status, requirementsDone: done },
        },
      );
    });
  }

  /** Replaces the list for one session. What someone attended before they dropped out stays. */
  setAttendance(ctx: Ctx, id: string, body: Parsed<'glcAttendance'>) {
    const ids = [...new Set(body.attendeeIds)];
    return this.db.tx(async (q) => {
      await this.lockOpen(q, id);
      const session = await q<{ held: boolean }>(
        "SELECT starts_at < now() + interval '1 hour' AS held FROM glc_sessions WHERE id = $1 AND class_id = $2",
        [body.sessionId, id],
      );
      const students = await q(
        `SELECT 1 FROM glc_enrollments e WHERE class_id = $1 AND attendee_id = ANY($2) AND (status <> 'dropped'
           OR EXISTS (SELECT 1 FROM glc_attendance t WHERE t.session_id = $3 AND t.attendee_id = e.attendee_id))`,
        [id, ids, body.sessionId],
      );
      if (!session.length || students.length !== ids.length) throw new AppError('NOT_FOUND');
      if (ids.length && !session[0]!.held)
        throw new AppError('INVALID_TRANSITION', { title: 'This session has not started yet.' });
      await q(
        `DELETE FROM glc_attendance t USING glc_enrollments e WHERE t.session_id = $1 AND e.class_id = $2 AND e.attendee_id = t.attendee_id
           AND e.status <> 'dropped' AND t.attendee_id <> ALL($3)`,
        [body.sessionId, id, ids],
      );
      await q('INSERT INTO glc_attendance SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [
        body.sessionId,
        ids,
      ]);
      await audit(q, ctx, 'glc_class.attendance_saved', 'glc_class', id, {
        after: { sessionId: body.sessionId, attendeeIds: ids },
      });
    });
  }

  /** Every class someone is or was in, newest first. */
  records(attendeeId: string) {
    return glcRecords(this.db.query, attendeeId);
  }
}
