import { Inject, Injectable } from '@nestjs/common';
import type { Analytics, HeadCount } from '@church/api-contract';
import { z } from 'zod';
import { ageGroup, byAge } from '../lib/age.js';
import { AppError } from '../lib/errors.js';
import { Db } from '../lib/db.js';
import { missedServices } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

const LOCAL = (col: string) => `(${col} AT TIME ZONE 'Asia/Manila')`;
/** Events of the chosen life stage ($3), or every event. */
const STAGE = `($3::uuid IS NULL OR e.life_stage_id = $3)`;
/** Everyone's first check-in ever. A first-timer said so when signing up, and this was it. */
const FIRSTS = `firsts AS (SELECT DISTINCT ON (t.attendee_id) t.attendee_id, t.checked_in_at, t.event_id
  FROM attendance_records t WHERE t.status = 'valid' ORDER BY t.attendee_id, t.checked_in_at)`;
const FIRST_TIMER = `a.first_visit AND e.branch_id = ANY($1) AND ${STAGE}`;

/** Trends over the places the admin may see. $1: those places, $2: since when. */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async get(ctx: Ctx, monthsText?: string, lifeStage?: string): Promise<Analytics> {
    const months = Math.min(24, Math.max(1, Number(monthsText) || 12));
    if (lifeStage && !z.uuid().safeParse(lifeStage).success) throw new AppError('VALIDATION_FAILED');
    const stage = lifeStage || null;
    const places = ctx.actor.access.units('analytics.view');
    const since = new Date();
    since.setMonth(since.getMonth() - months);
    const p = [places, since];
    const ps = [places, since, stage];
    const q = this.db.query;
    const [totals, weekly, monthly, satellites, [growth], ages] = await Promise.all([
      q<Analytics['totals']>(
        `SELECT
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = ANY($1)) AS people,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = ANY($1) AND created_at >= $2) AS new_people,
           (SELECT count(*)::int FROM dgroups WHERE branch_id = ANY($1)) AS dgroups,
           (SELECT count(*)::int FROM dgroup_members m JOIN dgroups d ON d.id = m.dgroup_id WHERE d.branch_id = ANY($1)) AS dgroup_members,
           (SELECT count(*)::int FROM glc_enrollments g JOIN glc_classes c ON c.id = g.class_id
              WHERE c.branch_id = ANY($1) AND g.status = 'completed' AND g.completed_at >= $2) AS glc_completed,
           (SELECT count(*)::int FROM kid_checkins k JOIN events e ON e.id = k.event_id WHERE e.branch_id = ANY($1) AND k.dropped_at >= $2) AS kids_drop_offs,
           (SELECT count(DISTINCT v.attendee_id)::int FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
              JOIN events e ON e.id = s.event_id WHERE e.branch_id = ANY($1) AND s.starts_at BETWEEN $2 AND now()) AS volunteers`,
        p,
      ),
      q<Analytics['weekly'][number]>(
        `WITH weeks AS (SELECT generate_series(date_trunc('week', ${LOCAL('$2::timestamptz')}), date_trunc('week', ${LOCAL('now()')}), interval '1 week')::date AS week),
              ${FIRSTS}
         SELECT to_char(w.week, 'YYYY-MM-DD') AS week,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id WHERE t.status = 'valid'
              AND e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('t.checked_in_at')})::date = w.week) AS attendance,
           (SELECT count(*)::int FROM kid_checkins k JOIN events e ON e.id = k.event_id
              WHERE e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('k.dropped_at')})::date = w.week) AS kids,
           (SELECT count(*)::int FROM firsts f JOIN attendees a ON a.id = f.attendee_id JOIN events e ON e.id = f.event_id
              WHERE ${FIRST_TIMER} AND date_trunc('week', ${LOCAL('f.checked_in_at')})::date = w.week) AS first_timers,
           (SELECT count(DISTINCT v.attendee_id)::int FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
              JOIN events e ON e.id = s.event_id WHERE e.branch_id = ANY($1) AND ${STAGE} AND s.starts_at <= now()
              AND date_trunc('week', ${LOCAL('s.starts_at')})::date = w.week) AS volunteers
         FROM weeks w ORDER BY w.week`,
        ps,
      ),
      q<Analytics['monthly'][number]>(
        `WITH months AS (SELECT generate_series(date_trunc('month', ${LOCAL('$2::timestamptz')}), date_trunc('month', ${LOCAL('now()')}), interval '1 month')::date AS m)
         SELECT to_char(m, 'YYYY-MM') AS month,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = ANY($1)
              AND date_trunc('month', ${LOCAL('created_at')})::date = m) AS new_people,
           (SELECT count(*)::int FROM dgroup_members dm JOIN dgroups d ON d.id = dm.dgroup_id
              WHERE d.branch_id = ANY($1) AND date_trunc('month', ${LOCAL('dm.joined_at')})::date = m) AS dgroup_joined,
           (SELECT count(*)::int FROM glc_enrollments g JOIN glc_classes c ON c.id = g.class_id WHERE c.branch_id = ANY($1)
              AND g.status = 'completed' AND date_trunc('month', ${LOCAL('g.completed_at')})::date = m) AS glc_completed
         FROM months ORDER BY m`,
        p,
      ),
      q<Analytics['satellites'][number]>(
        `WITH ${FIRSTS}
         SELECT b.name,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id) AS people,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id AND created_at >= $2) AS new_people,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id
              WHERE t.status = 'valid' AND e.branch_id = b.id AND ${STAGE} AND t.checked_in_at >= $2) AS attendance,
           (SELECT count(*)::int FROM firsts f JOIN attendees a ON a.id = f.attendee_id JOIN events e ON e.id = f.event_id
              WHERE a.first_visit AND e.branch_id = b.id AND ${STAGE} AND f.checked_in_at >= $2) AS first_timers,
           (SELECT count(*)::int FROM dgroup_members m JOIN dgroups d ON d.id = m.dgroup_id WHERE d.branch_id = b.id) AS dgroup_members,
           (SELECT count(*)::int FROM glc_enrollments g JOIN glc_classes c ON c.id = g.class_id
              WHERE c.branch_id = b.id AND g.status = 'completed' AND g.completed_at >= $2) AS glc_completed
         FROM branches b WHERE b.kind = 'satellite' AND b.id = ANY($1) ORDER BY lower(b.name) LIMIT 500`,
        ps,
      ),
      q<Analytics['growth'] & { drifting: number }>(
        `SELECT
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM attendance_records t WHERE t.attendee_id = a.id AND t.status = 'valid' AND t.checked_in_at >= $2))::int AS came,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM dgroup_members m WHERE m.attendee_id = a.id))::int AS in_dgroup,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM glc_enrollments g WHERE g.attendee_id = a.id AND g.status = 'completed'))::int AS glc,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
              WHERE v.attendee_id = a.id AND s.starts_at >= $2))::int AS serving,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM dgroups d WHERE d.leader_attendee_id = a.id))::int AS leading,
           count(*) FILTER (WHERE ${missedServices('a')})::int AS drifting
         FROM attendees a WHERE a.status = 'active' AND a.branch_id = ANY($1)`,
        p,
      ),
      q<HeadCount & { g: number }>(
        `WITH p AS (SELECT t.attendee_id, min(t.checked_in_at) AS first_in FROM attendance_records t JOIN events e ON e.id = t.event_id
                    WHERE t.status = 'valid' AND e.branch_id = ANY($1) AND ${STAGE} AND t.checked_in_at >= $2 GROUP BY 1)
         SELECT ${ageGroup('a.birth_date', 'p.first_in')} AS g, count(*)::int AS total,
           count(*) FILTER (WHERE a.sex = 'male')::int AS male, count(*) FILTER (WHERE a.sex = 'female')::int AS female,
           count(*) FILTER (WHERE a.sex IS NULL)::int AS unknown
         FROM p JOIN attendees a ON a.id = p.attendee_id GROUP BY 1`,
        ps,
      ),
    ]);
    const { drifting, ...path } = growth!;
    return {
      months,
      totals: totals[0]!,
      growth: path,
      drifting,
      weekly,
      monthly,
      satellites,
      ageGroups: byAge(ages),
      lifeStageId: stage,
    };
  }
}
