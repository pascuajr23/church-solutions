/**
 * Attendance patterns, from D-group meetings (weekly services are not tracked). Counted in meetings the person's own
 * group held since they joined, in the last year, so a group that did not meet makes nobody slip:
 * - new: joined their D-group within 4 weeks
 * - back: came to the last meeting after missing 3 or more in a row before it
 * - slipping: missed the last 2 or 3 meetings
 * - away: missed the last 4 or more
 * - regular: otherwise
 * - none: not in a D-group
 */
export const PATTERNS = ['regular', 'slipping', 'away', 'back', 'new', 'none'] as const;

/**
 * SQL for one row per person in `people` (a query returning attendee ids as `id`), with their pattern.
 * Columns: attendee_id, pattern, last_at (last meeting they came to), weeks_away (since then),
 * weeks_came (meetings they came to in the year), missed_in_a_row.
 */
export const patternsOf = (people: string) => `(
  WITH who AS (${people}),
  m AS (SELECT dm.attendee_id, t.met_at,
          EXISTS (SELECT 1 FROM dgroup_meeting_people p WHERE p.meeting_id = t.id AND p.attendee_id = dm.attendee_id) AS came,
          row_number() OVER (PARTITION BY dm.attendee_id ORDER BY t.met_at DESC) AS k
        FROM dgroup_members dm JOIN dgroup_meetings t ON t.dgroup_id = dm.dgroup_id
        WHERE dm.attendee_id IN (SELECT id FROM who) AND t.met_at >= dm.joined_at - interval '1 day'
          AND t.met_at <= now() AND t.met_at > now() - interval '1 year'),
  s AS (SELECT attendee_id,
          max(met_at) FILTER (WHERE came) AS last_at,
          count(*) FILTER (WHERE came)::int AS weeks_came,
          COALESCE(min(k) FILTER (WHERE came) - 1, count(*))::int AS missed_in_a_row,
          -- Before the last meeting: how many in a row they had missed.
          COALESCE(min(k) FILTER (WHERE came AND k > 1) - 2, count(*) - 1)::int AS missed_before_last,
          bool_or(came) FILTER (WHERE k = 1) AS came_last
        FROM m GROUP BY 1)
  SELECT who.id AS attendee_id,
    CASE WHEN dm.attendee_id IS NULL THEN 'none'
      WHEN dm.joined_at > now() - interval '28 days' THEN 'new'
      WHEN s.came_last AND s.missed_before_last >= 3 THEN 'back'
      WHEN COALESCE(s.missed_in_a_row, 0) >= 4 THEN 'away'
      WHEN COALESCE(s.missed_in_a_row, 0) >= 2 THEN 'slipping'
      ELSE 'regular' END AS pattern,
    s.last_at, floor(extract(epoch FROM now() - s.last_at) / 604800)::int AS weeks_away,
    COALESCE(s.weeks_came, 0) AS weeks_came, COALESCE(s.missed_in_a_row, 0) AS missed_in_a_row
  FROM who LEFT JOIN dgroup_members dm ON dm.attendee_id = who.id LEFT JOIN s ON s.attendee_id = who.id)`;
