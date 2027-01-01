import type { HeadCount, ReportSummary } from '@church/api-contract';
import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useApi } from '../api';
import { timeRange } from '../components/When';
import { Loaded } from '../components/ui';
import { longDate } from '../lib';
import { useSettings } from '../session';

/** One page for paper: how many came, boys and girls, and first-timers. The browser saves it as a PDF. */
export function SummaryReportPage() {
  const { id = '' } = useParams();
  const session = useSearchParams()[0].get('session') ?? undefined;
  const summary = useApi<ReportSummary>('reportSummary', { id }, { session });
  // Opens the print dialog once the figures are in, where "Save as PDF" is one choice.
  useEffect(() => {
    if (summary.data) {
      const timer = setTimeout(() => window.print(), 300);
      return () => clearTimeout(timer);
    }
  }, [summary.data]);
  return <Loaded of={summary}>{(s) => <Summary id={id} s={s} />}</Loaded>;
}

function Summary({ id, s }: { id: string; s: ReportSummary }) {
  const { churchName } = useSettings();
  return (
    <article className="report summary-report">
      <p className="no-print actions">
        <Link to={`/events/${id}/reports`}>Back to the reports</Link>
        <button className="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </p>
      <header>
        <p className="hint">
          {churchName} · Head count · printed {longDate(new Date().toISOString())}
        </p>
        <h1>{s.eventName}</h1>
        <p>
          {s.session
            ? `${longDate(s.session.startsAt)}, ${[s.session.name, timeRange(s.session.startsAt, s.session.endsAt)].filter(Boolean).join(' · ')}`
            : 'Every date of the event'}
        </p>
      </header>
      <dl className="report-figures">
        {(
          [
            ['Checked in', s.attended.total],
            ['Male', s.attended.male],
            ['Female', s.attended.female],
            ['First-timers', s.firstTimers.total],
            ['Volunteers', s.volunteers],
          ] as const
        ).map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      <table>
        <thead>
          <tr>
            <th />
            <th>Male</th>
            <th>Female</th>
            <th>Not recorded</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          <Row label="Everyone checked in" c={s.attended} />
          <Row label="First-timers" c={s.firstTimers} />
          <Row
            label="Came before"
            c={{
              male: s.attended.male - s.firstTimers.male,
              female: s.attended.female - s.firstTimers.female,
              unknown: s.attended.unknown - s.firstTimers.unknown,
              total: s.attended.total - s.firstTimers.total,
            }}
          />
        </tbody>
      </table>
      <h2>By age on the day</h2>
      <table>
        <thead>
          <tr>
            <th />
            <th>Male</th>
            <th>Female</th>
            <th>Not recorded</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {s.ageGroups.map((g) => (
            <Row key={g.label} label={g.label} c={g} />
          ))}
        </tbody>
      </table>
      <p className="hint">
        First-timers said it was their first time when they signed up, and had not been checked in anywhere
        before. “Not recorded” are older records without male or female filled in.
      </p>
    </article>
  );
}

const Row = ({ label, c }: { label: string; c: HeadCount }) => (
  <tr>
    <th scope="row">{label}</th>
    <td data-label="Male">{c.male}</td>
    <td data-label="Female">{c.female}</td>
    <td data-label="Not recorded">{c.unknown}</td>
    <td data-label="Total">
      <strong>{c.total}</strong>
    </td>
  </tr>
);
