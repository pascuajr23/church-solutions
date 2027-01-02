import { unsubscribePost, unsubscribeUrl } from '../lib/unsubscribe.js';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Analytics, HeadCount, SatelliteReport } from '@church/api-contract';
import { z } from 'zod';
import { ageGroup, byAge } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { layout, paragraph, sendEmail, small } from '../lib/email.js';
import { AppError } from '../lib/errors.js';
import { Db } from '../lib/db.js';
import { missedServices } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';
import { type Gathering, type ReportData, reportPdf, TIME_ZONE } from './report-pdf.js';

const LOCAL = (col: string) => `(${col} AT TIME ZONE 'Asia/Manila')`;
/** Events of the chosen life stage ($3), or every event. */
const STAGE = `($3::uuid IS NULL OR e.life_stage_id = $3)`;
/** Everyone's first check-in ever. A first-timer said so when signing up, and this was it. */
const FIRSTS = `firsts AS (SELECT DISTINCT ON (t.attendee_id) t.attendee_id, t.checked_in_at, t.event_id, t.session_id
  FROM attendance_records t WHERE t.status = 'valid' ORDER BY t.attendee_id, t.checked_in_at)`;
/**
 * Hand counts, for services where not everyone checks in: what each counted session adds on top of its check-ins.
 * A session counts the larger of the two, the way its event report does. Needs FIRSTS before it.
 */
const HAND = `hand AS (SELECT s.starts_at, e.branch_id, e.life_stage_id, e.kind,
    GREATEST(0, h.male + h.female - (SELECT count(*) FROM attendance_records t
      WHERE t.session_id = h.session_id AND t.status = 'valid'))::int AS extra,
    GREATEST(0, h.first_timers_male + h.first_timers_female - (SELECT count(*) FROM firsts f JOIN attendees a ON a.id = f.attendee_id
      WHERE f.session_id = h.session_id AND a.first_visit))::int AS extra_first
  FROM session_headcounts h JOIN event_sessions s ON s.id = h.session_id JOIN events e ON e.id = h.event_id)`;
const HANDS = (col: 'extra' | 'extra_first', where: string) =>
  `(SELECT COALESCE(sum(${col}), 0)::int FROM hand e WHERE ${where})`;
const FIRST_TIMER = `a.first_visit AND e.branch_id = ANY($1) AND ${STAGE}`;

/**
 * Who a satellite's report goes to: its pastors and administrators with an account. A role limited to a ministry, life
 * stage or location does not get the whole satellite's figures, nor does someone whose Analytics was taken away.
 */
const RECIPIENTS = `SELECT DISTINCT u.id, u.full_name AS name, u.email FROM users u
  JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
  WHERE u.status = 'active' AND NOT u.reports_off AND ur.branch_id = b.id AND r.name IN ('Pastor', 'Satellite Administrator')
    AND num_nonnulls(ur.ministry_id, ur.life_stage_id, ur.location_id) = 0
    AND EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'analytics.view')
    AND NOT EXISTS (SELECT 1 FROM user_exceptions x JOIN branch_tree t ON t.ancestor_id = x.branch_id AND t.descendant_id = b.id
      WHERE x.user_id = u.id AND x.permission = 'analytics.view' AND NOT x.allow)`;
/** The Monday report goes out from this hour, Manila time. */
const WEEKLY_HOUR = 8;

/** Trends over the places the admin may see. $1: those places, $2: since when. */
@Injectable()
export class AnalyticsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    const run = () =>
      void this.sendWeekly().catch((e) =>
        console.error(
          JSON.stringify({ level: 'error', event: 'weekly_report_failed', name: e?.name, code: e?.code }),
        ),
      );
    this.timer = setInterval(run, 10 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async get(ctx: Ctx, monthsText?: string, lifeStage?: string): Promise<Analytics> {
    const months = Math.min(24, Math.max(1, Number(monthsText) || 12));
    if (lifeStage && !z.uuid().safeParse(lifeStage).success) throw new AppError('VALIDATION_FAILED');
    return this.figures(ctx.actor.access.units('analytics.view'), months, lifeStage || null);
  }

  /** The Analytics page's figures for these places. */
  private async figures(places: string[], months: number, stage: string | null): Promise<Analytics> {
    const since = new Date();
    since.setMonth(since.getMonth() - months);
    const p = [places, since];
    const ps = [places, since, stage];
    const q = this.db.query;
    const [totals, weekly, monthly, satellites, [growth], [retention], ages] = await Promise.all([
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
              ${FIRSTS}, ${HAND}
         SELECT to_char(w.week, 'YYYY-MM-DD') AS week,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id WHERE t.status = 'valid'
              AND e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('t.checked_in_at')})::date = w.week)
             + ${HANDS('extra', `e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('e.starts_at')})::date = w.week`)} AS attendance,
           (SELECT count(*)::int FROM kid_checkins k JOIN events e ON e.id = k.event_id
              WHERE e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('k.dropped_at')})::date = w.week) AS kids,
           (SELECT count(*)::int FROM firsts f JOIN attendees a ON a.id = f.attendee_id JOIN events e ON e.id = f.event_id
              WHERE ${FIRST_TIMER} AND date_trunc('week', ${LOCAL('f.checked_in_at')})::date = w.week)
             + ${HANDS('extra_first', `e.branch_id = ANY($1) AND ${STAGE} AND date_trunc('week', ${LOCAL('e.starts_at')})::date = w.week`)} AS first_timers,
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
        `WITH ${FIRSTS}, ${HAND}
         SELECT b.name,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id) AS people,
           (SELECT count(*)::int FROM attendees WHERE status = 'active' AND branch_id = b.id AND created_at >= $2) AS new_people,
           (SELECT count(*)::int FROM attendance_records t JOIN events e ON e.id = t.event_id
              WHERE t.status = 'valid' AND e.branch_id = b.id AND ${STAGE} AND t.checked_in_at >= $2)
             + ${HANDS('extra', `e.branch_id = b.id AND ${STAGE} AND e.starts_at >= $2`)} AS attendance,
           (SELECT count(*)::int FROM firsts f JOIN attendees a ON a.id = f.attendee_id JOIN events e ON e.id = f.event_id
              WHERE a.first_visit AND e.branch_id = b.id AND ${STAGE} AND f.checked_in_at >= $2)
             + ${HANDS('extra_first', `e.branch_id = b.id AND ${STAGE} AND e.starts_at >= $2`)} AS first_timers,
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
      // Weekly services are not tracked. Retention: first-timers of the period (4 weeks back at least, so they had time)
      // who came again within 8 weeks, to any event in a later week or to a D-group. Return: people who came back to
      // their D-group after 7 weeks or more away from it.
      q<Analytics['retention']>(
        `WITH f AS (SELECT t.attendee_id, min(t.checked_in_at) AS first_at FROM attendance_records t
                    JOIN attendees a ON a.id = t.attendee_id
                    WHERE t.status = 'valid' AND a.first_visit AND a.status = 'active' AND a.branch_id = ANY($1)
                    GROUP BY 1 HAVING min(t.checked_in_at) >= $2 AND min(t.checked_in_at) < now() - interval '28 days'),
         d AS (SELECT p.attendee_id, t.met_at AS at FROM dgroup_meeting_people p JOIN dgroup_meetings t ON t.id = p.meeting_id
               JOIN attendees a ON a.id = p.attendee_id WHERE a.status = 'active' AND a.branch_id = ANY($1) AND t.met_at <= now()),
         r AS (SELECT DISTINCT d.attendee_id FROM d WHERE d.at >= $2
               AND EXISTS (SELECT 1 FROM d e WHERE e.attendee_id = d.attendee_id AND e.at < d.at)
               AND NOT EXISTS (SELECT 1 FROM d e WHERE e.attendee_id = d.attendee_id AND e.at < d.at AND e.at > d.at - interval '49 days'))
         SELECT (SELECT count(*)::int FROM f) AS first_timers,
           (SELECT count(*)::int FROM f WHERE
              EXISTS (SELECT 1 FROM attendance_records t WHERE t.attendee_id = f.attendee_id AND t.status = 'valid'
                AND t.checked_in_at >= date_trunc('week', f.first_at) + interval '1 week' AND t.checked_in_at < f.first_at + interval '8 weeks')
              OR EXISTS (SELECT 1 FROM d WHERE d.attendee_id = f.attendee_id AND d.at > f.first_at AND d.at < f.first_at + interval '8 weeks')) AS stayed,
           (SELECT count(*)::int FROM r) AS came_back`,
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
      retention: retention!,
      drifting,
      weekly,
      monthly,
      satellites,
      ageGroups: byAge(ages),
      lifeStageId: stage,
    };
  }

  /** The satellites the user may see, with who their report goes to. */
  reports(ctx: Ctx) {
    return this.db.query<SatelliteReport>(
      `SELECT b.id, b.name, b.weekly_report AS weekly, ARRAY(SELECT x.name FROM (${RECIPIENTS}) x ORDER BY lower(x.name)) AS recipients
       FROM branches b WHERE b.kind = 'satellite' AND b.is_active AND b.id = ANY($1) ORDER BY lower(b.name) LIMIT 500`,
      [ctx.actor.access.units('analytics.view')],
    );
  }

  /** Services and every life stage at one satellite: the last 8 days each had check-ins, with the Analytics totals. */
  async reportData(id: string, at = new Date()): Promise<ReportData> {
    const [place] = await this.db.query<{ name: string; church: string }>(
      `SELECT b.name, (SELECT church_name FROM settings) AS church FROM branches b WHERE b.id = $1 AND b.kind = 'satellite'`,
      [id],
    );
    if (!place) throw new AppError('NOT_FOUND');
    const [a, stages, days] = await Promise.all([
      this.figures([id], 3, null),
      this.db.query<{ name: string }>('SELECT name FROM life_stages ORDER BY position, lower(name)'),
      // Adults check in, children are dropped off: both are attendance. A service with no life stage is a Sunday service.
      this.db.query<Gathering & { grp: string | null }>(
        `WITH ${FIRSTS}, ${HAND},
         came AS (
           SELECT e.life_stage_id, ${LOCAL('t.checked_in_at')}::date AS day, 1 AS n,
             (a.first_visit AND f.attendee_id IS NOT NULL)::int AS first_time
           FROM attendance_records t JOIN events e ON e.id = t.event_id JOIN attendees a ON a.id = t.attendee_id
           LEFT JOIN firsts f ON f.attendee_id = t.attendee_id AND f.event_id = t.event_id AND f.checked_in_at = t.checked_in_at
           WHERE t.status = 'valid' AND e.branch_id = $1 AND (e.life_stage_id IS NOT NULL OR e.kind = 'service')
           UNION ALL
           SELECT e.life_stage_id, ${LOCAL('k.dropped_at')}::date, 1, 0
           FROM kid_checkins k JOIN events e ON e.id = k.event_id
           WHERE e.branch_id = $1 AND (e.life_stage_id IS NOT NULL OR e.kind = 'service')
           UNION ALL
           SELECT h.life_stage_id, ${LOCAL('h.starts_at')}::date, h.extra, h.extra_first
           FROM hand h WHERE h.branch_id = $1 AND (h.life_stage_id IS NOT NULL OR h.kind = 'service') AND h.extra + h.extra_first > 0),
         g AS (SELECT life_stage_id, day, sum(n)::int AS count, sum(first_time)::int AS first_timers,
                 row_number() OVER (PARTITION BY life_stage_id ORDER BY day DESC) AS n
               FROM came WHERE day <= ${LOCAL('$2::timestamptz')}::date GROUP BY 1, 2)
         SELECT l.name AS grp, to_char(g.day, 'YYYY-MM-DD') AS day, g.count, g.first_timers
         FROM g LEFT JOIN life_stages l ON l.id = g.life_stage_id WHERE g.n <= 8 ORDER BY g.day`,
        [id, at],
      ),
    ]);
    const of = (name: string | null) => days.filter((d) => d.grp === name).map(({ grp: _, ...d }) => d);
    const s = a.satellites[0];
    return {
      church: place.church,
      satellite: place.name,
      madeAt: at,
      tiles: [
        ['People', a.totals.people],
        ['New people', a.totals.newPeople],
        ['First-timers', s?.firstTimers ?? 0],
        ['In a D-group', a.totals.dgroupMembers],
        ['Drifting away', a.drifting],
        ['First-timers who came again', a.retention.stayed],
        ['Back to their D-group', a.retention.cameBack],
      ],
      groups: [
        { name: 'Sunday services', gatherings: of(null) },
        ...stages.map((l) => ({ name: l.name, gatherings: of(l.name) })),
      ],
    };
  }

  async pdf(ctx: Ctx, id: string) {
    const data = await this.reportData(id);
    await audit(this.db.query, ctx, 'analytics.report_downloaded', 'branch', id);
    return { filename: fileName(data), content: await reportPdf(data) };
  }

  /** Emails the PDF to the satellite's pastors and administrators. Null when there is nobody to send it to. */
  private async send(id: string, at = new Date()) {
    const to = await this.db.query<{ id: string; name: string; email: string }>(
      `SELECT x.* FROM branches b, LATERAL (${RECIPIENTS}) x WHERE b.id = $1`,
      [id],
    );
    if (!to.length) return null;
    const data = await this.reportData(id, at);
    const pdf = await reportPdf(data);
    // One email each, so each carries its own unsubscribe link.
    const went: string[] = [];
    for (const r of to) {
      const stop = unsubscribeUrl(r.id);
      const { subject, text, html } = reportEmail(data, stop);
      const ok = await sendEmail(
        r.email,
        subject,
        text,
        {
          html,
          attachments: [{ filename: fileName(data), content: pdf, contentType: 'application/pdf' }],
          // Gmail and other mail apps show their own Unsubscribe button from these, and it works in one click.
          headers: {
            'List-Unsubscribe': `<${unsubscribePost(r.id)}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        },
        'report',
      );
      if (ok) went.push(r.name);
    }
    return went.length ? went : false;
  }

  async email(ctx: Ctx, id: string) {
    await this.reportData(id); // NOT_FOUND for a place that is not a satellite
    const sent = await this.send(id);
    if (sent === null) throw new AppError('NO_RECIPIENTS');
    if (!sent) throw new AppError('EMAIL_FAILED');
    await audit(this.db.query, ctx, 'analytics.report_emailed', 'branch', id, { after: { to: sent } });
    return { sentTo: sent };
  }

  async setWeekly(ctx: Ctx, id: string, on: boolean) {
    const [row] = await this.db.query<{ id: string }>(
      `UPDATE branches SET weekly_report = $2 WHERE id = $1 AND kind = 'satellite' RETURNING id`,
      [id, on],
    );
    if (!row) throw new AppError('NOT_FOUND');
    await audit(this.db.query, ctx, 'analytics.weekly_report', 'branch', id, { after: { weekly: on } });
    return { weekly: on };
  }

  /**
   * On Monday from 8 in the morning, Manila time, sends each satellite's report once. Marking it first means two
   * servers or a restart never send it twice; a failed send is unmarked, so the next run tries again.
   */
  async sendWeekly(at = new Date()) {
    const due = await this.db.query<{ id: string }>(
      `UPDATE branches SET weekly_report_sent_on = ${LOCAL('$1::timestamptz')}::date
       WHERE weekly_report AND kind = 'satellite' AND is_active
         AND extract(isodow FROM ${LOCAL('$1::timestamptz')}) = 1 AND extract(hour FROM ${LOCAL('$1::timestamptz')}) >= $2
         AND weekly_report_sent_on IS DISTINCT FROM ${LOCAL('$1::timestamptz')}::date
       RETURNING id`,
      [at, WEEKLY_HOUR],
    );
    const sent: string[] = [];
    for (const { id } of due) {
      const result = await this.send(id, at);
      if (result === false)
        await this.db.query('UPDATE branches SET weekly_report_sent_on = NULL WHERE id = $1', [id]);
      else if (result) sent.push(id);
    }
    return sent;
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fileName = (d: ReportData) =>
  `${d.satellite.replace(/[^\w-]+/g, '-')}-report-${d.madeAt.toLocaleDateString('sv-SE', { timeZone: TIME_ZONE })}.pdf`;

/** The report email: a short summary of each group's latest figures, in words and as the website's card. */
export function reportEmail(data: ReportData, unsubscribe?: string) {
  const when = data.madeAt.toLocaleDateString('en-PH', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const day = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-PH', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  const page = `${process.env.APP_ORIGIN ?? ''}/analytics`;
  const rows = data.groups.map((g) => {
    const last = g.gatherings.at(-1);
    return { name: g.name, value: last ? `${last.count.toLocaleString('en-PH')} on ${day(last.day)}` : null };
  });
  const why = `You get this because you are a pastor or administrator at ${data.satellite}. Anyone with the Analytics page can turn off the Monday email there.`;
  const cell = 'padding:8px 0;border-bottom:1px solid #e4dfd4;';
  return {
    subject: `${data.satellite} attendance report, ${when}`,
    text: `Hello,\n\nThe attendance report for ${data.satellite} is attached as a PDF. The latest check-ins:\n\n${rows
      .map((r) => `${r.name}: ${r.value ?? 'no check-ins yet'}`)
      .join(
        '\n',
      )}\n\nMore on the Analytics page: ${page}\n\n${why}\n${unsubscribe ? `Stop these emails: ${unsubscribe}\n` : ''}`,
    html: layout(
      'Attendance report',
      `${data.satellite}, ${when}`,
      paragraph(
        `The attendance report for ${escapeHtml(data.satellite)} is attached as a PDF. The latest check-ins:`,
      ) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:collapse;">${rows
          .map(
            (r) =>
              `<tr><td style="${cell}">${escapeHtml(r.name)}</td><td align="right" style="${cell}${r.value ? 'font-weight:600;' : 'color:#5c5853;'}">${escapeHtml(r.value ?? 'No check-ins yet')}</td></tr>`,
          )
          .join('')}</table>` +
        paragraph(`More on the <a href="${escapeHtml(page)}" style="color:#0d0d0e;">Analytics page</a>.`) +
        small(escapeHtml(why)) +
        (unsubscribe
          ? small(`<a href="${escapeHtml(unsubscribe)}" style="color:#5c5853;">Stop these emails</a>`)
          : ''),
    ),
  };
}
