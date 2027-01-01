import { Inject, Injectable } from '@nestjs/common';
import type { Analytics } from '@church/api-contract';
import { Db } from '../lib/db.js';
import { missedServices } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

const LOCAL = (col: string) => `(${col} AT TIME ZONE 'Asia/Manila')`;

/** Trends over the places the admin may see. $1: those places, $2: since when. */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async get(ctx: Ctx, monthsText?: string): Promise<Analytics> {
    const months = Math.min(24, Math.max(1, Number(monthsText) || 12));
    const places = ctx.actor.access.units('analytics.view');
    const since = new Date();
    since.setMonth(since.getMonth() - months);
    const p = [places, since];
    const q = this.db.query;
    const [totals, weekly, monthly, satellites, [growth]] = await Promise.all([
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
        `WITH weeks AS (SELECT generate_series(date_trunc('week', ${LOCAL('$2::timestamptz')}), date_trunc('week', ${LOCAL('now()')}), interval '1 week')::date AS week)
         SELECT to_char(w.week, 'YYYY-MM-DD') AS week,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id WHERE t.status = 'valid'
              AND e.branch_id = ANY($1) AND date_trunc('week', ${LOCAL('t.checked_in_at')})::date = w.week) AS attendance,
           (SELECT count(*)::int FROM kid_checkins k JOIN events e ON e.id = k.event_id
              WHERE e.branch_id = ANY($1) AND date_trunc('week', ${LOCAL('k.dropped_at')})::date = w.week) AS kids
         FROM weeks w ORDER BY w.week`,
        p,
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
        `SELECT b.name,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id) AS people,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id AND created_at >= $2) AS new_people,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id
              WHERE t.status = 'valid' AND e.branch_id = b.id AND t.checked_in_at >= $2) AS attendance,
           (SELECT count(*)::int FROM dgroup_members m JOIN dgroups d ON d.id = m.dgroup_id WHERE d.branch_id = b.id) AS dgroup_members,
           (SELECT count(*)::int FROM glc_enrollments g JOIN glc_classes c ON c.id = g.class_id
              WHERE c.branch_id = b.id AND g.status = 'completed' AND g.completed_at >= $2) AS glc_completed
         FROM branches b WHERE b.kind = 'satellite' AND b.id = ANY($1) ORDER BY lower(b.name) LIMIT 500`,
        p,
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
    ]);
    const { drifting, ...path } = growth!;
    return { months, totals: totals[0]!, growth: path, drifting, weekly, monthly, satellites };
  }
}
