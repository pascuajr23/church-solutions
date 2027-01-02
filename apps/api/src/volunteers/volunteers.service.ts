import { Inject, Injectable } from '@nestjs/common';
import { ERRORS } from '@church/api-contract';
import type {
  RotationResult,
  TeamResult,
  VolunteerTeam,
  SwapOffer,
  EventStatus,
  MyVolunteering,
  Parsed,
  Permission,
  ServingSlot,
  Volunteer,
  VolunteerNeed,
  VolunteerNotice,
  VolunteerRequest,
} from '@church/api-contract';
import { servesAt } from '../events/events.service.js';
import { placesFor } from '../events/registrations.service.js';
import { audit } from '../lib/audit.js';
import type { EventPlace } from '../lib/access.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { notify } from '../lib/notify.js';
import { AppError } from '../lib/errors.js';
import { dgroupLate, lastDgroup } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

type Slot = Parsed<'takeSlot'>;

/** Volunteers only see and change upcoming sessions of events that are really happening. */
const UPCOMING = `s.starts_at > now() AND e.status IN ('published', 'closed')`;
/** People still need to see where they serve while it is going on. */
const NOT_OVER = UPCOMING.replace('starts_at', 'ends_at');
/** Pending requests at the satellite of ministry m that are only about its roles, so its head can answer them. Others wait for the event's manager. */
export const ITS_REQUESTS = `volunteer_requests r JOIN event_sessions s ON s.id = r.session_id JOIN events e ON e.id = r.event_id
  LEFT JOIN session_volunteers v ON v.session_id = r.session_id AND v.attendee_id = r.attendee_id
  WHERE r.status = 'pending' AND e.branch_id = m.branch_id AND e.status IN ('published', 'closed') AND s.ends_at > now() AND NOT EXISTS (
    SELECT 1 FROM unnest(ARRAY[v.role, r.to_role]) x(role) WHERE role IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM ministry_roles mr WHERE mr.ministry_id = m.id AND lower(mr.name) = lower(x.role)))`;
export const WAITING = `(SELECT count(*)::int FROM ${ITS_REQUESTS})`;
/** Teams of event $1: its own, and those of its satellite. */
const OF_EVENT = `(t.event_id = $1 OR t.branch_id = (SELECT branch_id FROM events WHERE id = $1))`;
const SLOT = `e.id AS event_id, e.name AS event_name, e.location_text, s.id AS session_id, s.name AS session_name, s.starts_at, s.ends_at`;

/** They already serve somewhere else while session s is on. */
export const isBusy = (attendee: string) => `EXISTS (
  SELECT 1 FROM session_volunteers ov JOIN event_sessions o ON o.id = ov.session_id JOIN events oe ON oe.id = o.event_id
  WHERE ov.attendee_id = ${attendee} AND o.id <> s.id AND o.starts_at < s.ends_at AND o.ends_at > s.starts_at
    AND oe.status IN ('published', 'closed'))`;
/** The church day of session s, for someone's own days and dates away. */
export const isAway = (attendee: string) => `EXISTS (
  SELECT 1 FROM availability x WHERE x.attendee_id = ${attendee} AND (
    NOT extract(dow FROM s.starts_at AT TIME ZONE e.timezone)::int = ANY(x.weekdays)
    OR x.away && daterange((s.starts_at AT TIME ZONE e.timezone)::date, (s.ends_at AT TIME ZONE e.timezone)::date, '[]')))`;
/**
 * A role of a ministry at the place of event e is for people who do that role, there or in the same ministry work at
 * another satellite. That ministry's head still decides. Any other role is for everyone.
 */
const mayServe = (role: string, attendee: string) => `(
  NOT EXISTS (SELECT 1 FROM ministry_roles mr WHERE mr.branch_id = e.branch_id AND lower(mr.name) = lower(${role}))
  OR EXISTS (SELECT 1 FROM ministry_members mm, unnest(mm.roles) r WHERE mm.attendee_id = ${attendee} AND lower(r) = lower(${role})))`;
/** What each session s of event e needs. A need for one date replaces the one for every session. */
export const NEEDS = `volunteer_needs n JOIN events e ON e.id = n.event_id JOIN event_sessions s ON s.event_id = e.id AND (
  n.session_id = s.id OR (n.session_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM volunteer_needs d WHERE d.session_id = s.id AND lower(d.role) = lower(n.role))))`;
/** What someone with these roles may do at the event, from the event_duties view. */
const DUTIES: Record<string, Permission[]> = {
  registration: ['registration.manage', 'checkin.perform', 'checkin.by_name'],
  'check-in': ['checkin.perform'],
  'check-in lead': ['checkin.perform', 'checkin.by_name'],
};

/** Serving this many weeks in a row, they rest: a rotation gives them the next week off. */
export const REST_AFTER = 4;
/** SQL: the weeks in a row, up to 8, person `a` served just before the week of `at`. */
export const weeksInARow = (
  a: string,
  at: string,
) => `(SELECT COALESCE(min(k) - 1, 8) FROM generate_series(1, 8) k
  WHERE NOT EXISTS (SELECT 1 FROM session_volunteers wv JOIN event_sessions ws ON ws.id = wv.session_id
    WHERE wv.attendee_id = ${a} AND ws.starts_at >= date_trunc('week', ${at}) - make_interval(weeks => k)
      AND ws.starts_at < date_trunc('week', ${at}) - make_interval(weeks => k - 1)))`;

@Injectable()
export class VolunteersService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async teams(eventId: string): Promise<VolunteerTeam[]> {
    const rows = await this.db.query<VolunteerTeam & { members: VolunteerTeam['members'] | null }>(
      `SELECT t.id, t.name, t.branch_id IS NOT NULL AS shared, (SELECT json_agg(json_build_object('attendeeId', a.id, 'displayName', a.first_name || ' ' || a.last_name, 'role', m.role)
           ORDER BY lower(m.role), a.last_name, a.first_name)
         FROM volunteer_team_members m JOIN attendees a ON a.id = m.attendee_id AND a.status = 'active' WHERE m.team_id = t.id) AS members
       FROM volunteer_teams t WHERE ${OF_EVENT} ORDER BY t.branch_id IS NULL, lower(t.name)`,
      [eventId],
    );
    return rows.map((t) => ({ ...t, members: t.members ?? [] }));
  }

  /** A satellite's teams are used by all its events, so only someone who manages volunteers there changes them. */
  private async assertTeamPlace(q: Query, ctx: Ctx, eventId: string, shared: boolean) {
    const [event] = await q<{ branchId: string }>('SELECT branch_id FROM events WHERE id = $1', [eventId]);
    if (!event) throw new AppError('NOT_FOUND');
    if (shared && !ctx.actor.access.can('volunteer.manage', event.branchId)) throw new AppError('FORBIDDEN');
    return event.branchId;
  }

  /** Saving a team assigns nobody; putting it on dates does. */
  saveTeam(ctx: Ctx, eventId: string, teamId: string | null, body: Parsed<'saveTeam'>) {
    return this.db.tx(async (q) => {
      const id = teamId ?? uuidv7();
      const shared = !!body.shared;
      if (teamId) {
        const [was] = await q<{ shared: boolean }>(
          `SELECT t.branch_id IS NOT NULL AS shared FROM volunteer_teams t WHERE t.id = $2 AND ${OF_EVENT} FOR UPDATE`,
          [eventId, id],
        );
        if (!was) throw new AppError('NOT_FOUND');
        const branchId = await this.assertTeamPlace(q, ctx, eventId, shared || was.shared);
        await q('UPDATE volunteer_teams SET name = $2, event_id = $3, branch_id = $4 WHERE id = $1', [
          id,
          body.name,
          shared ? null : eventId,
          shared ? branchId : null,
        ]);
        await q('DELETE FROM volunteer_team_members WHERE team_id = $1', [id]);
      } else {
        const branchId = await this.assertTeamPlace(q, ctx, eventId, shared);
        await q(
          'INSERT INTO volunteer_teams (id, event_id, branch_id, name, created_by) VALUES ($1, $2, $3, $4, $5)',
          [id, shared ? null : eventId, shared ? branchId : null, body.name, ctx.actor.id],
        );
      }
      for (const m of body.members)
        await q(
          `INSERT INTO volunteer_team_members (team_id, attendee_id, role) SELECT $1, id, $3 FROM attendees WHERE id = $2 AND status = 'active'
           ON CONFLICT (team_id, attendee_id) DO UPDATE SET role = $3`,
          [id, m.attendeeId, m.role],
        );
      await audit(q, ctx, teamId ? 'event.team_changed' : 'event.team_saved', 'event', eventId, {
        after: { id, ...body },
      });
      return { id };
    });
  }

  deleteTeam(ctx: Ctx, eventId: string, teamId: string) {
    return this.db.tx(async (q) => {
      const [team] = await q<{ shared: boolean }>(
        `SELECT t.branch_id IS NOT NULL AS shared FROM volunteer_teams t WHERE t.id = $2 AND ${OF_EVENT}`,
        [eventId, teamId],
      );
      if (!team) throw new AppError('NOT_FOUND');
      await this.assertTeamPlace(q, ctx, eventId, team.shared);
      await q('DELETE FROM volunteer_teams WHERE id = $1', [teamId]);
      await audit(q, ctx, 'event.team_deleted', 'event', eventId, { before: { id: teamId } });
    });
  }

  /** Each member is assigned as if one by one, so the same checks apply; whoever cannot serve is skipped, not forced. */
  applyTeam(ctx: Ctx, eventId: string, teamId: string, body: Parsed<'applyTeam'>): Promise<TeamResult> {
    return this.db.tx(async (q) => {
      const [team] = await this.teamsOf(q, eventId, teamId);
      if (!team) throw new AppError('NOT_FOUND');
      const result: TeamResult = { assigned: 0, skipped: [] };
      for (const m of team.members) {
        await q('SAVEPOINT team_member');
        try {
          await this.assignIn(q, ctx, eventId, {
            attendeeId: m.attendeeId,
            role: m.role,
            sessionIds: body.sessionIds,
          });
          await q('RELEASE SAVEPOINT team_member');
          result.assigned++;
        } catch (e) {
          await q('ROLLBACK TO SAVEPOINT team_member');
          await q('RELEASE SAVEPOINT team_member');
          const constraint = (e as { constraint?: string })?.constraint;
          if (constraint === 'volunteer_needs_dgroup') {
            result.skipped.push({ displayName: m.displayName, reason: ERRORS.NOT_IN_DGROUP[1] });
            continue;
          }
          // These are checked before anything is written, so the rest of the team still goes on.
          if (!(e instanceof AppError) || e.code === 'NOT_FOUND' || e.code === 'INVALID_TRANSITION') throw e;
          result.skipped.push({ displayName: m.displayName, reason: e.extra.title ?? ERRORS[e.code][1] });
        }
      }
      return result;
    });
  }

  private teamsOf(q: Query, eventId: string, teamId: string) {
    return q<VolunteerTeam>(
      `SELECT t.id, t.name, COALESCE((SELECT json_agg(json_build_object('attendeeId', a.id, 'displayName', a.first_name || ' ' || a.last_name, 'role', m.role))
         FROM volunteer_team_members m JOIN attendees a ON a.id = m.attendee_id AND a.status = 'active' WHERE m.team_id = t.id), '[]') AS members
       FROM volunteer_teams t WHERE ${OF_EVENT} AND t.id = $2`,
      [eventId, teamId],
    );
  }

  /** Covers the same sessions as the event itself: recurring events go back 30 days. */
  list(eventId: string) {
    return this.db.query<Volunteer>(
      `SELECT v.session_id, v.attendee_id, a.church_id, a.first_name || ' ' || a.last_name AS display_name, v.role, v.answer,
         EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active') AS has_account,
         CASE WHEN e.checkin THEN EXISTS (SELECT 1 FROM attendance_records r
           WHERE r.session_id = v.session_id AND r.attendee_id = v.attendee_id AND r.status = 'valid') END AS checked_in,
         ${lastDgroup('a')} AS last_dgroup_at, ${dgroupLate('a')} AS dgroup_late,
         ${weeksInARow('a.id', 's.starts_at')} AS weeks_in_a_row,
         (SELECT b.name FROM branches b WHERE b.id = a.branch_id AND NOT EXISTS (
           SELECT 1 FROM branch_tree t WHERE t.ancestor_id = e.branch_id AND t.descendant_id = b.id)) AS other_satellite
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
       JOIN events e ON e.id = s.event_id JOIN attendees a ON a.id = v.attendee_id
       WHERE e.id = $1 AND (NOT e.recurring OR s.ends_at > now() - interval '30 days')
       ORDER BY s.starts_at, lower(v.role), lower(a.last_name), lower(a.first_name)`,
      [eventId],
    );
  }

  /** Every change to an event's volunteers waits here, so places are counted by one change at a time. */
  private async lockEvent(q: Query, id: string) {
    const [event] = await q<{ status: EventStatus; branchId: string }>(
      'SELECT status, branch_id FROM events WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!event) throw new AppError('NOT_FOUND');
    return event;
  }

  /** Nobody gives a volunteer more than they may do themselves. */
  private async assertDuty(q: Query, { actor: { access } }: Ctx, eventId: string, role: string) {
    // Lowercased by the database, as event_duties does. JavaScript sees some letters differently.
    const [{ duty, ...event }] = await q<EventPlace & { duty: string }>(
      'SELECT lower($2) AS duty, branch_id, life_stage_id, location_id FROM events WHERE id = $1',
      [eventId, role],
    );
    // At that event: a ministry head may give what they may do at their own ministry's events.
    if (!(DUTIES[duty!] ?? []).every((p) => access.canAtEvent(p, event)))
      throw new AppError('FORBIDDEN', {
        title: `Volunteers with the role ${role} can register people or check them in, so only someone who may do that can give it.`,
      });
  }

  /** People from elsewhere only join in when they belong to a ministry here, asked for it, or the actor may choose from other satellites. */
  private async assertReachable(
    q: Query,
    { actor: { access } }: Ctx,
    event: { id: string; branchId: string },
    person: { id: string; branchId: string },
  ) {
    if (access.isUnder(person.branchId, event.branchId) || access.can('volunteer.cross', event.branchId))
      return;
    const known = await q(
      `SELECT 1 FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE mm.attendee_id = $1 AND m.branch_id = $2
       UNION ALL SELECT 1 FROM volunteer_requests WHERE attendee_id = $1 AND event_id = $3 AND signup AND status = 'pending'
       UNION ALL SELECT 1 FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id WHERE v.attendee_id = $1 AND s.event_id = $3
       LIMIT 1`,
      [person.id, event.branchId, event.id],
    );
    if (!known.length)
      throw new AppError('FORBIDDEN', {
        title: 'This person belongs to another satellite. They can ask to serve at this event themselves.',
      });
  }

  private rejectPending(q: Query, ctx: Ctx, attendeeId: string, sessionIds: string[]) {
    return q(
      `UPDATE volunteer_requests SET status = 'rejected', decided_by = $3, decided_at = now()
       WHERE attendee_id = $1 AND session_id = ANY($2) AND status = 'pending'`,
      [attendeeId, sessionIds, ctx.actor.id],
    );
  }

  /** Nobody is told about what they did themselves. */
  private notify(q: Query, ctx: Ctx, attendeeId: string, kind: VolunteerNotice['kind'], slot: Slot) {
    return q(
      `INSERT INTO volunteer_notices (id, attendee_id, session_id, kind, role)
       SELECT $1, $2, $3, $4, $5 WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = $6 AND attendee_id = $2)`,
      [uuidv7(), attendeeId, slot.sessionId, kind, slot.role, ctx.actor.id],
    );
  }

  assign(ctx: Ctx, eventId: string, body: Parsed<'assignVolunteer'>) {
    return this.db.tx((q) => this.assignIn(q, ctx, eventId, body));
  }

  async assignIn(q: Query, ctx: Ctx, eventId: string, body: Parsed<'assignVolunteer'>) {
    const { attendeeId, role } = body;
    const sessionIds = [...new Set(body.sessionIds)];
    const event = await this.lockEvent(q, eventId);
    if (event.status === 'cancelled' || event.status === 'archived') throw new AppError('INVALID_TRANSITION');
    const [person] = await q<{ id: string; branchId: string }>(
      `SELECT id, branch_id FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`,
      [attendeeId],
    );
    if (!person) throw new AppError('ID_NOT_FOUND');
    await this.assertReachable(q, ctx, { id: eventId, branchId: event.branchId }, person);
    const sessions = await q<{
      id: string;
      role: string | null;
      startsAt: Date;
      away: boolean;
      busy: boolean;
    }>(
      `SELECT s.id, v.role, s.starts_at, ${isAway('$3')} AS away, ${isBusy('$3')} AS busy FROM event_sessions s JOIN events e ON e.id = s.event_id
       LEFT JOIN session_volunteers v ON v.session_id = s.id AND v.attendee_id = $3
       WHERE s.event_id = $1 AND s.id = ANY($2) ORDER BY s.starts_at`,
      [eventId, sessionIds, attendeeId],
    );
    if (sessions.length !== sessionIds.length) throw new AppError('NOT_FOUND');
    // Saving the same role again changes nothing, so a waiting request for that session stays open.
    const changed = sessions.filter((s) => s.role !== role);
    if (changed.length) await this.assertDuty(q, ctx, eventId, role);
    const away = changed.filter((s) => s.away || s.busy);
    if (away.length && !body.anyway) {
      const day = (d: Date) =>
        d.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
      const days = away.slice(0, 5).map((s) => day(s.startsAt));
      if (away.length > 5) days.push(`${away.length - 5} more`);
      throw new AppError('UNAVAILABLE', {
        title: away.some((s) => s.busy)
          ? `They already serve somewhere else at that time, or said they cannot serve, on ${days.join(', ')}.`
          : `They said they cannot serve on ${days.join(', ')}.`,
      });
    }
    for (const { id: sessionId, role: before } of changed) {
      await q(
        `INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (session_id, attendee_id) DO UPDATE SET role = $3, assigned_by = $4, assigned_at = now()`,
        [sessionId, attendeeId, role, ctx.actor.id],
      );
      await this.notify(q, ctx, attendeeId, before === null ? 'assigned' : 'role_changed', {
        sessionId,
        role,
      });
    }
    await this.rejectPending(
      q,
      ctx,
      attendeeId,
      changed.map((s) => s.id),
    );
    await audit(q, ctx, 'event.volunteer_assigned', 'event', eventId, { after: { ...body, sessionIds } });
  }

  remove(ctx: Ctx, eventId: string, body: Parsed<'removeVolunteer'>) {
    return this.db.tx((q) => this.removeIn(q, ctx, eventId, body));
  }

  async removeIn(q: Query, ctx: Ctx, eventId: string, body: Parsed<'removeVolunteer'>) {
    await this.lockEvent(q, eventId);
    const [removed] = await q<{ role: string }>(
      `DELETE FROM session_volunteers v USING event_sessions s
       WHERE s.id = v.session_id AND s.event_id = $1 AND v.session_id = $2 AND v.attendee_id = $3 RETURNING v.role`,
      [eventId, body.sessionId, body.attendeeId],
    );
    if (!removed) throw new AppError('NOT_FOUND');
    await this.rejectPending(q, ctx, body.attendeeId, [body.sessionId]);
    await this.notify(q, ctx, body.attendeeId, 'removed', { sessionId: body.sessionId, ...removed });
    await audit(q, ctx, 'event.volunteer_removed', 'event', eventId, { before: { ...body, ...removed } });
  }

  /** Like the event's sessions, dates of recurring events go back 30 days. */
  needs(eventId: string, q = this.db.query) {
    return q<VolunteerNeed>(
      `SELECT min(role) AS role, needed, COALESCE(array_agg(session_id ORDER BY s.starts_at) FILTER (WHERE session_id IS NOT NULL), '{}') AS session_ids
       FROM volunteer_needs n JOIN events e ON e.id = n.event_id LEFT JOIN event_sessions s ON s.id = n.session_id
       WHERE n.event_id = $1 AND (s.id IS NULL OR NOT e.recurring OR s.ends_at > now() - interval '30 days')
       GROUP BY lower(role), needed, session_id IS NULL ORDER BY lower(role), session_id IS NULL DESC, min(s.starts_at)`,
      [eventId],
    );
  }

  setNeeds(ctx: Ctx, eventId: string, needs: VolunteerNeed[]) {
    return this.db.tx(async (q) => {
      await this.lockEvent(q, eventId);
      const before = await this.needs(eventId, q);
      const rows = needs.flatMap((n) =>
        (n.sessionIds.length ? n.sessionIds : [null]).map((sessionId) => ({ ...n, sessionId })),
      );
      const dates = [...new Set(needs.flatMap((n) => n.sessionIds))];
      const known = await q('SELECT 1 FROM event_sessions WHERE event_id = $1 AND id = ANY($2)', [
        eventId,
        dates,
      ]);
      if (known.length !== dates.length) throw new AppError('NOT_FOUND');
      await q('DELETE FROM volunteer_needs WHERE event_id = $1', [eventId]);
      await q(
        `INSERT INTO volunteer_needs (event_id, role, needed, session_id)
         SELECT $1, * FROM unnest($2::text[], $3::int[], $4::uuid[])`,
        [eventId, rows.map((n) => n.role), rows.map((n) => n.needed), rows.map((n) => n.sessionId)],
      );
      await audit(q, ctx, 'event.volunteer_needs_changed', 'event', eventId, { before, after: needs });
    });
  }

  requests(eventId: string) {
    return this.db.query<VolunteerRequest>(
      `SELECT r.id, r.attendee_id, a.first_name || ' ' || a.last_name AS display_name, r.session_id, v.role,
         r.signup, r.to_session_id, r.to_role, r.reason, r.requested_at, r.status, d.full_name AS decided_by,
         ${lastDgroup('a')} AS last_dgroup_at, ${dgroupLate('a')} AS dgroup_late
       FROM volunteer_requests r JOIN attendees a ON a.id = r.attendee_id
       LEFT JOIN session_volunteers v ON v.session_id = r.session_id AND v.attendee_id = r.attendee_id
       LEFT JOIN users d ON d.id = r.decided_by
       WHERE r.event_id = $1 ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT 200`,
      [eventId],
    );
  }

  /** The active church record of the signed-in user. */
  private async me(q: Query, ctx: Ctx) {
    const [me] = await q<{ id: string }>(
      `SELECT a.id FROM attendees a JOIN users u ON u.attendee_id = a.id WHERE u.id = $1 AND a.status = 'active'`,
      [ctx.actor.id],
    );
    return me?.id;
  }

  /** Events and open slots are those of their own satellite, everything above it, and where they are in a ministry. With `elsewhere`: of that place. */
  async mine(ctx: Ctx, elsewhere?: string): Promise<MyVolunteering> {
    const places = placesFor(ctx, elsewhere);
    const me = await this.me(this.db.query, ctx);
    if (!me)
      return {
        linked: false,
        notices: [],
        events: [],
        assignments: [],
        signups: [],
        open: [],
        ministries: [],
        availability: { weekdays: [0, 1, 2, 3, 4, 5, 6], away: [] },
      };
    const notices = await this.db.query<VolunteerNotice>(
      `SELECT n.id, n.kind, e.name AS event_name, COALESCE(s.name, n.session_name) AS session_name,
         COALESCE(s.starts_at, n.starts_at) AS starts_at, n.role, n.created_at
       FROM volunteer_notices n LEFT JOIN event_sessions s ON s.id = n.session_id JOIN events e ON e.id = COALESCE(s.event_id, n.event_id)
       WHERE n.attendee_id = $1 AND n.read_at IS NULL AND e.status <> 'draft' AND (e.status <> 'cancelled' OR n.kind = 'cancelled')
       ORDER BY n.created_at DESC, 5 LIMIT 100`,
      [me],
    );
    const near = `(e.branch_id = ANY($2) OR (NOT $3 AND e.branch_id IN (
      SELECT m.branch_id FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE mm.attendee_id = $1)))`;
    const events = await this.db.query<MyVolunteering['events'][number]>(
      `SELECT e.id, e.name, e.location_text, min(s.starts_at) AS starts_at
       FROM events e JOIN event_sessions s ON s.event_id = e.id WHERE ${NOT_OVER} AND (${near} OR (NOT $3 AND ${servesAt('$1')}))
       GROUP BY e.id ORDER BY 4, e.id`,
      [me, places, !!elsewhere],
    );
    const assignments = await this.db.query<MyVolunteering['assignments'][number]>(
      `SELECT ${SLOT}, v.role, v.answer,
         (SELECT CASE WHEN r.status <> 'approved' THEN json_build_object(
            'toSessionId', r.to_session_id, 'toRole', r.to_role, 'reason', r.reason, 'status', r.status) END
          FROM volunteer_requests r
          WHERE r.session_id = v.session_id AND r.attendee_id = v.attendee_id AND NOT r.signup AND r.requested_at >= v.assigned_at
          ORDER BY r.requested_at DESC LIMIT 1) AS request
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE v.attendee_id = $1 AND ${NOT_OVER} ORDER BY s.starts_at`,
      [me],
    );
    const open = await this.db.query<ServingSlot & { left: number }>(
      `SELECT * FROM (
         SELECT ${SLOT}, n.role, n.needed - (SELECT count(*)::int FROM session_volunteers v
                                             WHERE v.session_id = s.id AND lower(v.role) = lower(n.role)) AS "left"
         FROM ${NEEDS} WHERE ${UPCOMING} AND s.starts_at < now() + interval '26 weeks' AND ${near} AND ${mayServe('n.role', '$1')}) slots
       WHERE "left" > 0 ORDER BY starts_at, event_name, lower(role) LIMIT 500`,
      [me, places, !!elsewhere],
    );
    const signups = await this.db.query<ServingSlot>(
      `SELECT ${SLOT}, r.to_role AS role
       FROM volunteer_requests r JOIN event_sessions s ON s.id = r.session_id JOIN events e ON e.id = s.event_id
       WHERE r.attendee_id = $1 AND r.signup AND r.status = 'pending' AND ${UPCOMING} ORDER BY s.starts_at`,
      [me],
    );
    const ministries = await this.db.query<MyVolunteering['ministries'][number]>(
      `SELECT m.id, m.name, mm.roles, mm.is_head, CASE WHEN mm.is_head THEN ${WAITING} ELSE 0 END AS pending
       FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE mm.attendee_id = $1 ORDER BY lower(m.name)`,
      [me],
    );
    const [availability = { weekdays: [0, 1, 2, 3, 4, 5, 6], away: [] }] = await this.db.query<
      MyVolunteering['availability']
    >(
      `SELECT weekdays, COALESCE((SELECT json_agg(json_build_object('from', lower(d), 'to', upper(d) - 1) ORDER BY d) FROM unnest(away) d), '[]') AS away
       FROM availability WHERE attendee_id = $1`,
      [me],
    );
    return { linked: true, notices, events, assignments, signups, open, ministries, availability };
  }

  setAvailability(ctx: Ctx, { weekdays, away }: Parsed<'availability'>) {
    return this.db.tx(async (q) => {
      const me = await this.me(q, ctx);
      if (!me) throw new AppError('ACCOUNT_NOT_LINKED');
      await q(
        `INSERT INTO availability (attendee_id, weekdays, away)
         SELECT $1, $2, COALESCE(range_agg(daterange(f, t, '[]')), '{}') FROM unnest($3::date[], $4::date[]) d(f, t)
         ON CONFLICT (attendee_id) DO UPDATE SET weekdays = EXCLUDED.weekdays, away = EXCLUDED.away`,
        [me, [...new Set(weekdays)].sort(), away.map((d) => d.from), away.map((d) => d.to)],
      );
    });
  }

  async read(ctx: Ctx, ids: string[]) {
    await this.db.query(
      `UPDATE volunteer_notices SET read_at = now()
       WHERE id = ANY($2) AND read_at IS NULL AND attendee_id = (SELECT attendee_id FROM users WHERE id = $1)`,
      [ctx.actor.id, ids],
    );
  }

  /**
   * Checks under the event lock that someone may take a slot, and returns the role as the event spells it.
   * `leaving` is the session they would give up for it.
   */
  private async assertOpen(q: Query, eventId: string, slot: Slot, attendeeId: string, leaving?: string) {
    const [open] = await q<{ role: string; full: boolean; allowed: boolean }>(
      `SELECT n.role, ${mayServe('n.role', '$4')} AS allowed, n.needed <= (SELECT count(*) FROM session_volunteers v
                                   WHERE v.session_id = s.id AND lower(v.role) = lower(n.role)) AS "full"
       FROM ${NEEDS} WHERE e.id = $1 AND s.id = $2 AND lower(n.role) = lower($3) AND ${UPCOMING}`,
      [eventId, slot.sessionId, slot.role, attendeeId],
    );
    if (!open) throw new AppError('NOT_FOUND');
    if (!open.allowed)
      throw new AppError('FORBIDDEN', {
        title: `Only members of the ministry with the role ${open.role} can serve there.`,
      });
    const [serving] = await q<{ role: string }>(
      'SELECT role FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2',
      [slot.sessionId, attendeeId],
    );
    if (serving && (slot.sessionId !== leaving || serving.role.toLowerCase() === open.role.toLowerCase()))
      throw new AppError('ALREADY_SERVING');
    if (open.full) throw new AppError('SLOT_FULL');
    return open.role;
  }

  /** Locks the event of a session, for a volunteer who only names the session. */
  private async begin(q: Query, ctx: Ctx, sessionId: string) {
    const attendeeId = await this.me(q, ctx);
    if (!attendeeId) throw new AppError('ACCOUNT_NOT_LINKED');
    const [session] = await q<{ eventId: string }>('SELECT event_id FROM event_sessions WHERE id = $1', [
      sessionId,
    ]);
    if (!session) throw new AppError('NOT_FOUND');
    await this.lockEvent(q, session.eventId);
    // Holds off erasing or deactivating this person until their change is saved.
    const active = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active' FOR SHARE`, [
      attendeeId,
    ]);
    if (!active.length) throw new AppError('ACCOUNT_NOT_LINKED');
    return { attendeeId, eventId: session.eventId };
  }

  /** Their role at an upcoming session. */
  private async serving(q: Query, sessionId: string, attendeeId: string) {
    const [row] = await q<{ role: string }>(
      `SELECT v.role FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE v.session_id = $1 AND v.attendee_id = $2 AND ${UPCOMING}`,
      [sessionId, attendeeId],
    );
    return row?.role;
  }

  private insert(q: Query, ctx: Ctx, attendeeId: string, slot: Slot) {
    return q(
      'INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by) VALUES ($1, $2, $3, $4)',
      [slot.sessionId, attendeeId, slot.role, ctx.actor.id],
    );
  }

  take(ctx: Ctx, body: Slot) {
    return this.db.tx(async (q) => {
      const { attendeeId, eventId } = await this.begin(q, ctx, body.sessionId);
      const role = await this.assertOpen(q, eventId, body, attendeeId);
      const id = uuidv7();
      await q(
        `INSERT INTO volunteer_requests (id, event_id, session_id, attendee_id, to_session_id, to_role, reason, signup)
         VALUES ($1, $2, $3, $4, $3, $5, '', true)`,
        [id, eventId, body.sessionId, attendeeId, role],
      );
      await audit(q, ctx, 'event.volunteer_signup_requested', 'event', eventId, {
        after: { requestId: id, attendeeId, sessionId: body.sessionId, role },
      });
      return { id };
    });
  }

  requestChange(ctx: Ctx, { sessionId, to, reason }: Parsed<'volunteerChange'>) {
    return this.db.tx(async (q) => {
      const { attendeeId, eventId } = await this.begin(q, ctx, sessionId);
      if (!(await this.serving(q, sessionId, attendeeId))) throw new AppError('NOT_FOUND');
      const toRole = to && (await this.assertOpen(q, eventId, to, attendeeId, sessionId));
      const toSessionId = to?.sessionId ?? null;
      const id = uuidv7();
      await q(
        `INSERT INTO volunteer_requests (id, event_id, session_id, attendee_id, to_session_id, to_role, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, eventId, sessionId, attendeeId, toSessionId, toRole, reason],
      );
      await audit(q, ctx, 'event.volunteer_change_requested', 'event', eventId, {
        after: { requestId: id, attendeeId, sessionId, toSessionId, toRole },
      });
      return { id };
    });
  }

  decide(ctx: Ctx, eventId: string, id: string, approve: boolean) {
    return this.db.tx((q) => this.decideIn(q, ctx, eventId, id, approve));
  }

  async decideIn(q: Query, ctx: Ctx, eventId: string, id: string, approve: boolean) {
    await this.lockEvent(q, eventId);
    const [request] = await q<{
      attendeeId: string;
      sessionId: string;
      toSessionId: string | null;
      toRole: string | null;
      signup: boolean;
      status: string;
      role: string | null;
      active: boolean;
    }>(
      `SELECT r.attendee_id, r.session_id, r.to_session_id, r.to_role, r.signup, r.status, v.role, a.status = 'active' AS active
       FROM volunteer_requests r JOIN attendees a ON a.id = r.attendee_id
       LEFT JOIN session_volunteers v ON v.session_id = r.session_id AND v.attendee_id = r.attendee_id
       WHERE r.id = $1 AND r.event_id = $2 FOR KEY SHARE OF a`,
      [id, eventId],
    );
    if (!request) throw new AppError('NOT_FOUND');
    const { status, role, active, ...change } = request;
    const { attendeeId, sessionId, toSessionId, toRole, signup } = change;
    if (status !== 'pending') throw new AppError('ALREADY_DECIDED');
    let slot = role && { sessionId, role };
    if (approve) {
      if (!active)
        throw new AppError('CONFLICT', {
          title: 'This person is no longer active. Decline the request instead.',
        });
      if (!signup && !(await this.serving(q, sessionId, attendeeId)))
        throw new AppError('CONFLICT', {
          title:
            'This session has already started, or they no longer serve there. Decline the request instead.',
        });
      const target = toSessionId && toRole ? { sessionId: toSessionId, role: toRole } : null;
      if (target) {
        await this.assertDuty(q, ctx, eventId, target.role);
        target.role = await this.assertOpen(
          q,
          eventId,
          target,
          attendeeId,
          signup ? undefined : sessionId,
        ).catch((e) => {
          // The role is no longer offered or that session has started, so there is no place left to give.
          throw e instanceof AppError && e.code === 'NOT_FOUND' ? new AppError('SLOT_FULL') : e;
        });
        slot = target;
      }
      if (!signup)
        await q('DELETE FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2', [
          sessionId,
          attendeeId,
        ]);
      if (target) await this.insert(q, ctx, attendeeId, target);
    }
    await q('UPDATE volunteer_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1', [
      id,
      approve ? 'approved' : 'rejected',
      ctx.actor.id,
    ]);
    const kind = !approve ? (signup ? 'signup_declined' : 'declined') : toSessionId ? 'approved' : 'removed';
    if (signup && !approve) slot = { sessionId, role: toRole! };
    if (slot) await this.notify(q, ctx, attendeeId, kind, slot);
    await audit(
      q,
      ctx,
      approve ? 'event.volunteer_change_approved' : 'event.volunteer_change_declined',
      'event',
      eventId,
      { after: { requestId: id, ...change } },
    );
  }

  /**
   * Fills each session's open slots in the month, in order, from ministry members at the event's place who do the role,
   * are free and have not said they are away. Fewest slots that month first, then who served longest ago.
   * Roles no ministry has are left for people to take or be given by hand.
   */
  buildRotation(ctx: Ctx, eventId: string, { month }: Parsed<'buildRotation'>): Promise<RotationResult> {
    return this.db.tx(async (q) => {
      const event = await this.lockEvent(q, eventId);
      if (event.status !== 'published' && event.status !== 'closed') throw new AppError('INVALID_TRANSITION');
      const slots = await q<{
        sessionId: string;
        sessionName: string | null;
        startsAt: Date;
        role: string;
        missing: number;
      }>(
        `SELECT s.id AS session_id, s.name AS session_name, s.starts_at, n.role,
           n.needed - (SELECT count(*)::int FROM session_volunteers v WHERE v.session_id = s.id AND lower(v.role) = lower(n.role)) AS missing
         FROM ${NEEDS} WHERE e.id = $1 AND s.starts_at > now()
           AND to_char(s.starts_at AT TIME ZONE e.timezone, 'YYYY-MM') = $2 ORDER BY s.starts_at, lower(n.role)`,
        [eventId, month],
      );
      const count = new Map<string, number>();
      const short: RotationResult['short'] = [];
      let assigned = 0;
      for (const slot of slots.filter((x) => x.missing > 0)) {
        const allowed = await this.assertDuty(q, ctx, eventId, slot.role).then(
          () => true,
          () => false,
        );
        const people = allowed
          ? await q<{ id: string; served: Date | null }>(
              `SELECT DISTINCT a.id, (SELECT max(o.starts_at) FROM session_volunteers ov JOIN event_sessions o ON o.id = ov.session_id
                  WHERE ov.attendee_id = a.id AND o.starts_at < s.starts_at) AS served
               FROM event_sessions s JOIN events e ON e.id = s.event_id
               JOIN ministries m ON m.branch_id = e.branch_id JOIN ministry_members mm ON mm.ministry_id = m.id
               JOIN attendees a ON a.id = mm.attendee_id AND a.status = 'active'
               WHERE s.id = $1 AND EXISTS (SELECT 1 FROM unnest(mm.roles) r WHERE lower(r) = lower($2))
                 AND (NOT (SELECT volunteers_need_dgroup FROM settings)
                      OR EXISTS (SELECT 1 FROM dgroup_members dm WHERE dm.attendee_id = a.id)
                      OR EXISTS (SELECT 1 FROM dgroups dg WHERE dg.leader_attendee_id = a.id))
                 AND NOT ${isAway('a.id')} AND NOT ${isBusy('a.id')}
                 AND ${weeksInARow('a.id', 's.starts_at')} < ${REST_AFTER}
                 AND NOT EXISTS (SELECT 1 FROM session_volunteers x WHERE x.session_id = s.id AND x.attendee_id = a.id)`,
              [slot.sessionId, slot.role],
            )
          : [];
        // In the month so far, counting what this run has given.
        const mine = await q<{ attendeeId: string; n: number }>(
          `SELECT v.attendee_id, count(*)::int AS n FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
           JOIN events e ON e.id = s.event_id WHERE v.attendee_id = ANY($1)
             AND to_char(s.starts_at AT TIME ZONE e.timezone, 'YYYY-MM') = $2 GROUP BY 1`,
          [people.map((p) => p.id), month],
        );
        for (const m of mine) count.set(m.attendeeId, m.n);
        const picked = people
          .sort(
            (x, y) =>
              (count.get(x.id) ?? 0) - (count.get(y.id) ?? 0) ||
              (x.served?.getTime() ?? 0) - (y.served?.getTime() ?? 0) ||
              x.id.localeCompare(y.id),
          )
          .slice(0, slot.missing);
        for (const p of picked) {
          await q(
            `INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by, answer) VALUES ($1, $2, $3, $4, 'pending')`,
            [slot.sessionId, p.id, slot.role, ctx.actor.id],
          );
          await this.notify(q, ctx, p.id, 'assigned', { sessionId: slot.sessionId, role: slot.role });
          count.set(p.id, (count.get(p.id) ?? 0) + 1);
        }
        assigned += picked.length;
        if (picked.length < slot.missing)
          short.push({
            startsAt: slot.startsAt.toISOString(),
            sessionName: slot.sessionName,
            role: slot.role,
            missing: slot.missing - picked.length,
          });
      }
      await audit(q, ctx, 'event.rotation_built', 'event', eventId, { after: { month, assigned } });
      return { assigned, short };
    });
  }

  /** Saying no frees the slot and tells whoever gave it. Once they said yes, changes go through a request. */
  answer(ctx: Ctx, sessionId: string, accept: boolean) {
    return this.db.tx(async (q) => {
      const me = await this.me(q, ctx);
      const [row] = await q<{
        eventId: string;
        role: string;
        by: string | null;
        eventName: string;
        startsAt: Date;
      }>(
        `SELECT s.event_id, v.role, u.attendee_id AS by, e.name AS event_name, s.starts_at
         FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
         LEFT JOIN users u ON u.id = v.assigned_by
         WHERE v.session_id = $1 AND v.attendee_id = $2 AND v.answer = 'pending' AND ${NOT_OVER}`,
        [sessionId, me ?? null],
      );
      if (!row || !me) throw new AppError('NOT_FOUND');
      await this.lockEvent(q, row.eventId);
      if (accept)
        await q(
          `UPDATE session_volunteers SET answer = 'accepted' WHERE session_id = $1 AND attendee_id = $2`,
          [sessionId, me],
        );
      else {
        await q('DELETE FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2', [sessionId, me]);
        if (row.by && row.by !== me)
          await notify(
            q,
            row.by,
            `A volunteer cannot serve at ${row.eventName}`,
            `${row.role}, ${day(row.startsAt)}. The slot is open again.`,
            `/events/${row.eventId}`,
          );
      }
      await audit(
        q,
        ctx,
        accept ? 'event.volunteer_accepted' : 'event.volunteer_declined',
        'event',
        row.eventId,
        {
          after: { sessionId, attendeeId: me, role: row.role },
        },
      );
    });
  }

  /** Who does the same role at that place, is free, and has an account to say yes with. */
  private swapPeople(q: Query, sessionId: string, me: string) {
    return q<{ attendeeId: string; name: string; role: string }>(
      `SELECT DISTINCT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS name, v.role
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       JOIN ministries m ON m.branch_id = e.branch_id JOIN ministry_members mm ON mm.ministry_id = m.id
       JOIN attendees a ON a.id = mm.attendee_id AND a.status = 'active'
       WHERE v.session_id = $1 AND v.attendee_id = $2 AND ${NOT_OVER} AND a.id <> $2
         AND EXISTS (SELECT 1 FROM unnest(mm.roles) r WHERE lower(r) = lower(v.role))
         AND EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active')
         AND NOT ${isAway('a.id')} AND NOT ${isBusy('a.id')}
         AND NOT EXISTS (SELECT 1 FROM session_volunteers x WHERE x.session_id = s.id AND x.attendee_id = a.id)
       ORDER BY 2`,
      [sessionId, me],
    );
  }

  async swapCandidates(ctx: Ctx, sessionId: string) {
    const me = await this.me(this.db.query, ctx);
    if (!me) throw new AppError('NOT_FOUND');
    return (await this.swapPeople(this.db.query, sessionId, me)).map(({ attendeeId, name }) => ({
      attendeeId,
      name,
    }));
  }

  offerSwap(ctx: Ctx, sessionId: string, { attendeeId }: Parsed<'offerSwap'>) {
    return this.db.tx(async (q) => {
      const me = await this.me(q, ctx);
      if (!me) throw new AppError('NOT_FOUND');
      const person = (await this.swapPeople(q, sessionId, me)).find((p) => p.attendeeId === attendeeId);
      if (!person) throw new AppError('ID_NOT_FOUND');
      await q(
        `UPDATE swap_offers SET status = 'cancelled' WHERE session_id = $1 AND from_attendee_id = $2 AND status = 'pending'`,
        [sessionId, me],
      );
      await q(
        `INSERT INTO swap_offers (id, session_id, from_attendee_id, to_attendee_id, role) VALUES ($1, $2, $3, $4, $5)`,
        [uuidv7(), sessionId, me, attendeeId, person.role],
      );
      await notify(
        q,
        attendeeId,
        'Someone asked you to take their place serving',
        'Answer under Events, Mine.',
        '/events?view=mine',
      );
    });
  }

  async swaps(ctx: Ctx) {
    const me = await this.me(this.db.query, ctx);
    if (!me) return [];
    return this.db.query<SwapOffer>(
      `SELECT o.id, o.session_id, e.name AS event_name, s.name AS session_name, s.starts_at, o.role,
         f.first_name || ' ' || f.last_name AS from_name, t.first_name || ' ' || t.last_name AS to_name, o.to_attendee_id = $1 AS incoming
       FROM swap_offers o JOIN event_sessions s ON s.id = o.session_id JOIN events e ON e.id = s.event_id
       JOIN attendees f ON f.id = o.from_attendee_id JOIN attendees t ON t.id = o.to_attendee_id
       WHERE o.status = 'pending' AND $1 IN (o.from_attendee_id, o.to_attendee_id) AND ${UPCOMING} ORDER BY s.starts_at`,
      [me],
    );
  }

  /** The one asked says yes or no; the one who asked can only take it back. Saying yes moves the slot, if both still fit. */
  answerSwap(ctx: Ctx, id: string, accept: boolean) {
    return this.db.tx(async (q) => {
      const me = await this.me(q, ctx);
      const [offer] = await q<{
        sessionId: string;
        from: string;
        to: string;
        role: string;
        eventId: string;
        eventName: string;
      }>(
        `SELECT o.session_id, o.from_attendee_id AS from, o.to_attendee_id AS to, o.role, s.event_id, e.name AS event_name
         FROM swap_offers o JOIN event_sessions s ON s.id = o.session_id JOIN events e ON e.id = s.event_id
         WHERE o.id = $1 AND o.status = 'pending' AND $2 IN (o.from_attendee_id, o.to_attendee_id) AND ${UPCOMING} FOR UPDATE OF o`,
        [id, me ?? null],
      );
      if (!offer) throw new AppError('NOT_FOUND');
      const asked = offer.to === me;
      await this.lockEvent(q, offer.eventId);
      if (asked && accept) {
        const [still] = await q<{ away: boolean; busy: boolean; here: boolean; serves: boolean }>(
          `SELECT ${isAway('$2')} AS away, ${isBusy('$2')} AS busy,
             EXISTS (SELECT 1 FROM session_volunteers x WHERE x.session_id = s.id AND x.attendee_id = $3 AND x.role = $4) AS here,
             EXISTS (SELECT 1 FROM session_volunteers x WHERE x.session_id = s.id AND x.attendee_id = $2) AS serves
           FROM event_sessions s JOIN events e ON e.id = s.event_id WHERE s.id = $1`,
          [offer.sessionId, offer.to, offer.from, offer.role],
        );
        if (!still?.here) throw new AppError('NOT_FOUND');
        if (still.away || still.busy || still.serves) throw new AppError('UNAVAILABLE');
        await q('DELETE FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2', [
          offer.sessionId,
          offer.from,
        ]);
        await q(
          `INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by) VALUES ($1, $2, $3, $4)`,
          [offer.sessionId, offer.to, offer.role, ctx.actor.id],
        );
      }
      await q(`UPDATE swap_offers SET status = $2, answered_at = now() WHERE id = $1`, [
        id,
        !asked ? 'cancelled' : accept ? 'accepted' : 'declined',
      ]);
      if (asked)
        await notify(
          q,
          offer.from,
          accept
            ? `Your place at ${offer.eventName} was taken`
            : `Your swap at ${offer.eventName} was declined`,
          accept ? 'You no longer serve there.' : 'You still serve there.',
          '/events?view=mine',
        );
      await audit(q, ctx, 'event.volunteer_swap', 'event', offer.eventId, {
        after: {
          sessionId: offer.sessionId,
          from: offer.from,
          to: offer.to,
          status: !asked ? 'cancelled' : accept ? 'accepted' : 'declined',
        },
      });
    });
  }
}

const day = (d: Date) =>
  d.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
