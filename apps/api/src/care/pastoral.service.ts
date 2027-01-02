import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type {
  AttendancePattern,
  CareList,
  DgroupHealth,
  MyDgroupCare,
  Parsed,
  Pattern,
  ToCall,
} from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { missedDgroup } from '../lib/people.js';
import { PATTERNS, patternsOf } from '../lib/patterns.js';
import type { Ctx } from '../lib/route.js';

/** Came to at least this many D-group meetings in the year, so someone who never really started is not on the care list. */
const USED_TO_COME = 2;
/** The leader has a month to reach a slipping member before the pastors are asked to call. */
const LEADER_DAYS = 30;
/** SQL, for follow-up f: the pastors need to call, as the leader could not be told or did not reach them in time. */
const FOR_PASTORS = `(f.reached_at IS NULL AND (NOT f.leader_told
  OR f.notified_at < now() - interval '${LEADER_DAYS} days'))`;

/** Who is slipping away, who cares for them, and how D-groups are doing. */
@Injectable()
export class PastoralService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    const run = () => void this.followUps();
    run();
    this.timer = setInterval(run, 6 * 3_600_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /**
   * Tells each D-group leader once when a member starts slipping, and clears the follow-up when they come back.
   * Returns how many leaders were told.
   */
  async followUps(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.db.tx(async (q) => {
        const members = await q<{ attendeeId: string; pattern: Pattern; missedInARow: number }>(
          `SELECT attendee_id, pattern, missed_in_a_row FROM ${patternsOf(`SELECT attendee_id AS id FROM dgroup_members`)} x`,
        );
        const slipping = members.filter((m) => m.pattern === 'slipping' || m.pattern === 'away');
        await q(`DELETE FROM leader_followups WHERE NOT (attendee_id = ANY($1))`, [
          slipping.map((m) => m.attendeeId),
        ]);
        const fresh = await q<{
          attendeeId: string;
          name: string;
          dgroupId: string;
          dgroupName: string;
          leaderId: string | null;
          leaderTold: boolean;
        }>(
          `INSERT INTO leader_followups (attendee_id, dgroup_id, leader_attendee_id, leader_told)
           SELECT a.id, g.id, g.leader_attendee_id,
             COALESCE(l.status = 'active' AND NOT l.notices_off
               AND EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = l.id AND u.status = 'active'), false)
             FROM attendees a JOIN dgroup_members dm ON dm.attendee_id = a.id JOIN dgroups g ON g.id = dm.dgroup_id
             LEFT JOIN attendees l ON l.id = g.leader_attendee_id
            WHERE a.id = ANY($1) AND a.status = 'active' AND g.leader_attendee_id IS DISTINCT FROM a.id
           ON CONFLICT (attendee_id) DO NOTHING
           RETURNING attendee_id, (SELECT first_name || ' ' || last_name FROM attendees WHERE id = attendee_id) AS name,
             dgroup_id, (SELECT name FROM dgroups WHERE id = dgroup_id) AS dgroup_name,
             leader_attendee_id AS leader_id, leader_told`,
          [slipping.map((m) => m.attendeeId)],
        );
        for (const f of fresh) {
          if (!f.leaderId) continue;
          const missed = slipping.find((m) => m.attendeeId === f.attendeeId)!.missedInARow;
          await notify(
            q,
            f.leaderId,
            `${f.name} missed the last ${missed} meetings of ${f.dgroupName}`,
            `Please reach out this week, then mark them reached on My D-group. If they are not reached within a month, the pastors are asked to call.`,
            '/dgroups',
          );
        }
        return fresh.filter((f) => f.leaderTold).length;
      });
    } catch (e) {
      console.error(
        JSON.stringify({ level: 'error', event: 'leader_followups_failed', message: (e as Error).message }),
      );
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** The leader reached a slipping member of their own D-group. */
  leaderReached(ctx: Ctx, attendeeId: string) {
    return this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE leader_followups f SET reached_at = now() FROM dgroups g
          WHERE f.attendee_id = $1 AND g.id = f.dgroup_id AND g.leader_attendee_id = $2 AND f.reached_at IS NULL
          RETURNING f.attendee_id`,
        [attendeeId, ctx.actor.attendeeId],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'dgroup.member_reached', 'attendee', attendeeId);
      return {};
    });
  }

  async pattern(id: string): Promise<AttendancePattern> {
    const [p] = await this.db.query<AttendancePattern>(
      `SELECT pattern, last_at, weeks_away, weeks_came, missed_in_a_row FROM ${patternsOf(`SELECT $1::uuid AS id`)} x`,
      [id],
    );
    return p!;
  }

  /**
   * Slipping and away people who used to come (or, with ?pattern=, new or back ones), each with who cares for them,
   * and every satellite's counts.
   */
  async careList(ctx: Ctx, pattern?: string): Promise<CareList> {
    const places = ctx.actor.access.units('care.manage');
    const rows = await this.db.query<{ branchId: string; pattern: Pattern; n: number }>(
      `SELECT a.branch_id, x.pattern, count(*)::int AS n
         FROM ${patternsOf(`SELECT id FROM attendees WHERE branch_id = ANY($1) AND status = 'active'`)} x
         JOIN attendees a ON a.id = x.attendee_id GROUP BY 1, 2`,
      [places],
    );
    const names = await this.db.query<{ id: string; name: string }>(
      `SELECT id, name FROM branches WHERE id = ANY($1) AND kind = 'satellite' ORDER BY lower(name)`,
      [places],
    );
    const wanted: Pattern[] = PATTERNS.includes(pattern as Pattern)
      ? [pattern as Pattern]
      : ['slipping', 'away'];
    const people = await this.db.query<CareList['people'][number]>(
      `SELECT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS name, a.church_id, a.phone, b.id AS branch_id,
          b.name AS branch_name, x.pattern, x.last_at, x.weeks_away, x.weeks_came, x.missed_in_a_row,
          (SELECT g.name FROM dgroup_members dm JOIN dgroups g ON g.id = dm.dgroup_id WHERE dm.attendee_id = a.id) AS dgroup_name,
          CASE WHEN c.assigned_to IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.full_name) END AS assigned_to,
          c.assigned_at, c.reached_at,
          (SELECT max(n.written_at) FROM care_notes n WHERE n.attendee_id = a.id) AS last_note_at,
          CASE WHEN f.attendee_id IS NULL THEN NULL ELSE json_build_object('name', l.first_name || ' ' || l.last_name,
            'notifiedAt', f.notified_at, 'told', f.leader_told) END AS leader
        FROM ${patternsOf(`SELECT id FROM attendees WHERE branch_id = ANY($1) AND status = 'active'`)} x
        JOIN attendees a ON a.id = x.attendee_id JOIN branches b ON b.id = a.branch_id
        LEFT JOIN care_assignments c ON c.attendee_id = a.id LEFT JOIN users u ON u.id = c.assigned_to
        LEFT JOIN leader_followups f ON f.attendee_id = a.id LEFT JOIN attendees l ON l.id = f.leader_attendee_id
       WHERE x.pattern = ANY($2) AND (x.pattern IN ('new', 'back') OR (x.weeks_came >= ${USED_TO_COME} AND ${FOR_PASTORS}))
         -- Away for more than half a year is for a pastor's own follow-up, not this week's list.
         AND COALESCE(x.weeks_away, 0) <= 26
       ORDER BY c.assigned_to IS NOT NULL, x.missed_in_a_row DESC, lower(a.last_name) LIMIT 500`,
      [places, wanted],
    );
    const carers = await this.db.query<{ id: string; name: string }>(
      `SELECT DISTINCT u.id, u.full_name AS name FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.permission = 'care.manage'
         JOIN branch_tree t ON t.ancestor_id = ur.branch_id AND t.descendant_id = ANY($1)
        WHERE u.status = 'active' ORDER BY name`,
      [places],
    );
    return {
      people,
      carers,
      places: names.map((b) => ({
        branchId: b.id,
        branchName: b.name,
        counts: Object.fromEntries(
          PATTERNS.map((p) => [p, rows.find((r) => r.branchId === b.id && r.pattern === p)?.n ?? 0]),
        ) as Record<Pattern, number>,
      })),
    };
  }

  /** Someone on the care list is given to a care team member, or taken off them. */
  assign(ctx: Ctx, attendeeId: string, { userId }: Parsed<'assignCare'>) {
    return this.db.tx(async (q) => {
      await this.mayCare(q, ctx, attendeeId);
      if (!userId) {
        await q('DELETE FROM care_assignments WHERE attendee_id = $1', [attendeeId]);
      } else {
        const [carer] = await q(
          `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id
             JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.permission = 'care.manage'
             JOIN branch_tree t ON t.ancestor_id = ur.branch_id
             JOIN attendees a ON a.id = $2 AND t.descendant_id = a.branch_id
            WHERE u.id = $1 AND u.status = 'active' LIMIT 1`,
          [userId, attendeeId],
        );
        if (!carer) throw new AppError('FORBIDDEN', { title: 'That person is not on the care team there.' });
        await q(
          `INSERT INTO care_assignments (attendee_id, assigned_to, assigned_by) VALUES ($1, $2, $3)
           ON CONFLICT (attendee_id) DO UPDATE SET assigned_to = $2, assigned_by = $3, assigned_at = now(), reached_at = NULL`,
          [attendeeId, userId, ctx.actor.id],
        );
      }
      await audit(q, ctx, 'care.assigned', 'attendee', attendeeId, { after: { userId } });
      return {};
    });
  }

  /** The carer reached them: they stay on the list, marked, until they come back. */
  reached(ctx: Ctx, attendeeId: string) {
    return this.db.tx(async (q) => {
      await this.mayCare(q, ctx, attendeeId);
      const rows = await q(
        `UPDATE care_assignments SET reached_at = now() WHERE attendee_id = $1 RETURNING attendee_id`,
        [attendeeId],
      );
      if (!rows.length)
        throw new AppError('NOT_FOUND', { title: 'Give them to someone on the care team first.' });
      await audit(q, ctx, 'care.reached', 'attendee', attendeeId);
      return {};
    });
  }

  private async mayCare(q: Db['query'], ctx: Ctx, attendeeId: string) {
    const [a] = await q<{ branchId: string }>(
      `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
      [attendeeId],
    );
    if (!a || !ctx.actor.access.units('care.manage').includes(a.branchId)) throw new AppError('NOT_FOUND');
  }

  /** Notices of the last 2 weeks that reached nobody, by person, for the care team to call instead. */
  toCall(ctx: Ctx): Promise<ToCall[]> {
    return this.db.query<ToCall>(
      `SELECT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS name, a.phone, a.guardian_phone,
          b.name AS branch_name,
          CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active') THEN 'notices_off'
               ELSE 'no_account' END AS reason,
          json_agg(json_build_object('title', m.body, 'at', m.created_at) ORDER BY m.created_at DESC) AS notices
        FROM message_log m JOIN attendees a ON a.id = m.attendee_id AND a.status = 'active'
        JOIN branches b ON b.id = a.branch_id
       WHERE m.channel = 'notice' AND m.called_at IS NULL AND m.created_at > now() - interval '14 days'
         AND a.branch_id = ANY($1)
         AND (m.status = 'opted_out' OR NOT EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active'))
       GROUP BY a.id, b.name ORDER BY max(m.created_at) DESC LIMIT 300`,
      [ctx.actor.access.units('care.manage')],
    );
  }

  called(ctx: Ctx, attendeeId: string) {
    return this.db.tx(async (q) => {
      await this.mayCare(q, ctx, attendeeId);
      const rows = await q(
        `UPDATE message_log SET called_at = now(), called_by = $2
          WHERE attendee_id = $1 AND channel = 'notice' AND called_at IS NULL RETURNING id`,
        [attendeeId, ctx.actor.id],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'care.called', 'attendee', attendeeId, { after: { notices: rows.length } });
      return {};
    });
  }

  /** Each D-group's last 8 weeks: meetings, who joined and left, and whether it has gone quiet. */
  dgroupHealth(ctx: Ctx): Promise<DgroupHealth[]> {
    return this.db.query<DgroupHealth>(
      `SELECT g.id, g.name, b.id AS branch_id, b.name AS branch_name,
          l.id AS leader_id, l.first_name || ' ' || l.last_name AS leader_name,
          (SELECT count(*)::int FROM dgroup_members m WHERE m.dgroup_id = g.id) AS members,
          (SELECT count(*)::int FROM dgroup_meetings t WHERE t.dgroup_id = g.id AND t.met_at > now() - interval '56 days' AND t.met_at <= now()) AS meetings,
          (SELECT max(t.met_at) FROM dgroup_meetings t WHERE t.dgroup_id = g.id AND t.met_at <= now()) AS last_met_at,
          (SELECT count(*)::int FROM dgroup_members m WHERE m.dgroup_id = g.id AND m.joined_at > now() - interval '56 days') AS joined,
          (SELECT count(*)::int FROM audit_logs x WHERE x.entity_type = 'dgroup' AND x.entity_id = g.id::text
             AND x.action IN ('dgroup.left', 'dgroup.member_removed') AND x.created_at > now() - interval '56 days') AS left,
          COALESCE((SELECT max(t.met_at) FROM dgroup_meetings t WHERE t.dgroup_id = g.id AND t.met_at <= now()) < now() - interval '21 days', true) AS quiet
        FROM dgroups g JOIN branches b ON b.id = g.branch_id LEFT JOIN attendees l ON l.id = g.leader_attendee_id
       WHERE g.branch_id = ANY($1)
       ORDER BY quiet DESC, meetings, lower(b.name), lower(g.name) LIMIT 1000`,
      [ctx.actor.access.units('dgroup.manage')],
    );
  }

  /** A D-group leader's own members: how they come, and who needs a visit. */
  async myDgroupCare(ctx: Ctx): Promise<MyDgroupCare> {
    if (!ctx.actor.attendeeId) return { groups: [] };
    const groups = await this.db.query<{ id: string; name: string }>(
      `SELECT id, name FROM dgroups WHERE leader_attendee_id = $1 ORDER BY lower(name)`,
      [ctx.actor.attendeeId],
    );
    if (!groups.length) return { groups: [] };
    const members = await this.db.query<
      MyDgroupCare['groups'][number]['members'][number] & { dgroupId: string }
    >(
      `SELECT m.dgroup_id, a.id AS attendee_id, a.first_name || ' ' || a.last_name AS name, a.phone,
          x.pattern, x.last_at, x.weeks_away,
          (SELECT max(t.met_at) FROM dgroup_meeting_people p JOIN dgroup_meetings t ON t.id = p.meeting_id
            WHERE p.attendee_id = a.id AND t.dgroup_id = m.dgroup_id AND t.met_at <= now()) AS last_dgroup_at,
          ${missedDgroup('a')} AS missed_dgroup, f.notified_at AS told_at, f.reached_at
        FROM ${patternsOf(`SELECT m.attendee_id AS id FROM dgroup_members m WHERE m.dgroup_id = ANY($1)`)} x
        JOIN attendees a ON a.id = x.attendee_id AND a.status = 'active'
        JOIN dgroup_members m ON m.attendee_id = a.id LEFT JOIN leader_followups f ON f.attendee_id = a.id
       ORDER BY lower(a.last_name), lower(a.first_name)`,
      [groups.map((g) => g.id)],
    );
    return {
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        members: members
          .filter((m) => m.dgroupId === g.id)
          .map(({ dgroupId: _, ...m }) => ({
            ...m,
            needsVisit: (m.pattern === 'slipping' || m.pattern === 'away') && !m.reachedAt,
          })),
      })),
    };
  }
}
