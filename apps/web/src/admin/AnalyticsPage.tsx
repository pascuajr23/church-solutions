import type { Analytics, LifeStage, SatelliteReport } from '@church/api-contract';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { urlFor, useAction, useApi } from '../api';
import { Banner, ErrorBanner, Field, Headline, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import './analytics.css';

const RANGES = [3, 6, 12, 24];
const month = new Intl.DateTimeFormat('en-PH', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLabel = (m: string) => month.format(new Date(`${m}-01T00:00:00Z`));
const weekLabel = (d: string) => `Week of ${shortDate(d)}`;

/** Trends over the places the admin may see. One measure per chart, so each has its own scale and no legend. */
export function AnalyticsPage() {
  const [months, setMonths] = useState(12);
  const [stage, setStage] = useState(() => new URLSearchParams(location.search).get('lifeStage') ?? '');
  const stages = useApi<LifeStage[]>('listLifeStages').data ?? [];
  const data = useApi<Analytics>('analytics', undefined, {
    months: String(months),
    lifeStage: stage || undefined,
  });
  return (
    <>
      <Headline>Analytics</Headline>
      <div className="stage-filter">
        <label className="stage-filter">
          <span className="label-text">Time range</span>
          <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {RANGES.map((m) => (
              <option key={m} value={m}>
                Last {m} months
              </option>
            ))}
          </select>
        </label>
        {stages.length > 0 && (
          <label className="stage-filter">
            <span className="label-text">Life stage</span>
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="">Every event</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {stage && (
          <span className="hint">
            Check-ins, first-timers, volunteers and ages count only this life stage's events.
          </span>
        )}
      </div>
      <ReportPanel />
      <Loaded of={data}>{(a) => <Report a={a} />}</Loaded>
    </>
  );
}

/** One satellite's attendance report: download it, email it to its pastors now, or every Monday at 8 in the morning. */
function ReportPanel() {
  const list = useApi<SatelliteReport[]>('satelliteReports').data ?? [];
  const [chosen, setChosen] = useState('');
  const [sentTo, setSentTo] = useState<string[] | null>(null);
  const send = useAction<'emailSatelliteReport', { sentTo: string[] }>('emailSatelliteReport', (r) =>
    setSentTo(r.sentTo),
  );
  const weekly = useAction('weeklySatelliteReport');
  const report = list.find((s) => s.id === chosen) ?? list[0];
  if (!report) return null;
  const params = { id: report.id };
  const nobody = report.recipients.length === 0;
  return (
    <section className="panel report-panel">
      <h2>Satellite report</h2>
      <p className="hint">
        A PDF of attendance at Sunday services and every life stage, with the latest figures each one has.
      </p>
      {list.length > 1 && (
        <label className="stage-filter">
          <span className="label-text">Satellite</span>
          <select
            value={report.id}
            onChange={(e) => {
              setChosen(e.target.value);
              setSentTo(null);
              send.reset();
            }}
          >
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="hint">
        {nobody
          ? `Nobody to email yet: ${report.name} has no pastor or administrator with an account.`
          : `Emails go to ${report.recipients.join(', ')}.`}
      </p>
      <div className="actions">
        <a className="button" href={urlFor('satelliteReportPdf', params)} download>
          Download PDF
        </a>
        <button
          type="button"
          disabled={nobody || send.isPending}
          onClick={() => {
            setSentTo(null);
            send.mutate({ params });
          }}
        >
          {send.isPending ? 'Sending…' : 'Send by email'}
        </button>
      </div>
      <Field
        label="Send every Monday"
        name="weekly"
        type="checkbox"
        checked={report.weekly}
        disabled={weekly.isPending}
        onChange={(e) => weekly.mutate({ params, body: { on: e.target.checked } })}
        hint="Emails this report to them at 8 in the morning, Manila time."
        error={weekly.error}
      />
      {sentTo && <Banner tone="good">Sent to {sentTo.join(', ')}.</Banner>}
      <ErrorBanner error={send.error ?? weekly.error} />
    </section>
  );
}

/** Sum of the last n finished points against the n before; the last point is the period still running. */
function change(values: number[], n: number) {
  const done = values.slice(0, -1);
  if (done.length < n * 2) return null;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const now = sum(done.slice(-n));
  const before = sum(done.slice(-n * 2, -n));
  return { now, pct: before ? Math.round(((now - before) / before) * 100) : null };
}

/** Up or down against the period before, the way the references show it: arrow, percent, what it compares. */
function Delta({ values, n, unit }: { values: number[]; n: number; unit: string }) {
  const c = change(values, n);
  if (!c || c.pct === null) return null;
  const dir = c.pct > 0 ? 'up' : c.pct < 0 ? 'down' : 'flat';
  return (
    <span className={`delta ${dir}`}>
      <span aria-hidden>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'}</span> {Math.abs(c.pct)}%{' '}
      <span className="hint">
        last {n} {unit} vs the {n} before
      </span>
    </span>
  );
}

function Report({ a }: { a: Analytics }) {
  const t = a.totals;
  const w = (key: 'attendance' | 'kids' | 'firstTimers' | 'volunteers') => a.weekly.map((x) => x[key]);
  const tiles: { label: string; value: number; trend?: [number[], number, string] }[] = [
    { label: 'People', value: t.people },
    {
      label: `New in ${a.months} months`,
      value: t.newPeople,
      trend: [a.monthly.map((m) => m.newPeople), 3, 'months'],
    },
    { label: 'Children checked in', value: t.kidsDropOffs, trend: [w('kids'), 4, 'weeks'] },
    { label: 'Volunteers who served', value: t.volunteers, trend: [w('volunteers'), 4, 'weeks'] },
    { label: 'D-groups', value: t.dgroups },
    { label: 'In a D-group', value: t.dgroupMembers },
    { label: 'GLC completed', value: t.glcCompleted },
  ];
  const g = a.growth;
  const path: [string, number][] = [
    [`Came in ${a.months} months`, g.came],
    ['In a D-group', g.inDgroup],
    ['Finished a GLC course', g.glc],
    ['Serving', g.serving],
    ['Leading a D-group', g.leading],
  ];
  const weekly = (key: 'attendance' | 'kids' | 'firstTimers' | 'volunteers') =>
    a.weekly.map((x) => ({ label: weekLabel(x.week), value: x[key] }));
  const monthly = (key: 'newPeople' | 'dgroupJoined' | 'glcCompleted') =>
    a.monthly.map((m) => ({ label: monthLabel(m.month), value: m[key] }));
  const many = a.satellites.length > 1;
  const bySatellite = (key: 'attendance' | 'firstTimers' | 'newPeople') =>
    many
      ? a.satellites.map((s) => ({ label: s.name, value: s[key] })).sort((x, y) => y.value - x.value)
      : undefined;
  return (
    <>
      <div className="stat-tiles">
        {tiles.map(({ label, value, trend }) => (
          <div key={label} className="stat-tile">
            <span className="hint">{label}</span>
            <span className="stat-value">{value.toLocaleString()}</span>
            {trend && <Delta values={trend[0]} n={trend[1]} unit={trend[2]} />}
          </div>
        ))}
        <div className={`stat-tile${a.drifting ? ' alert' : ''}`}>
          <span className="hint">Drifting away</span>
          <span className="stat-value">{a.drifting.toLocaleString()}</span>
          <span className="hint">Came often, not in 3 weeks</span>
        </div>
        <div className="stat-tile">
          <span className="hint">First-timers who came again</span>
          <span className="stat-value">
            {a.retention.firstTimers
              ? `${Math.round((a.retention.stayed / a.retention.firstTimers) * 100)}%`
              : '–'}
          </span>
          <span className="hint">
            {a.retention.stayed} of {a.retention.firstTimers}, within 8 weeks
          </span>
        </div>
        <div className="stat-tile">
          <span className="hint">Back after time away</span>
          <span className="stat-value">{a.retention.cameBack.toLocaleString()}</span>
          <span className="hint">Came again after 7 weeks or more</span>
        </div>
      </div>
      <div className="dash-grid">
        <Chart
          wide
          title="Attendance"
          unit="per week, check-ins or the hand count"
          points={weekly('attendance')}
          kind="line"
          delta={<Delta values={w('attendance')} n={4} unit="weeks" />}
          breakdown={bySatellite('attendance')}
        />
        <section className="panel">
          <h2>Growth path</h2>
          <p className="hint">
            Active people at each step now, and the share of those who came. A leader also counts as in a
            D-group.
          </p>
          <BarList
            rows={path.map(([label, value], i) => ({
              label,
              value,
              note: i && g.came ? `${Math.round((value / g.came) * 100)}%` : undefined,
            }))}
          />
        </section>
        <Chart
          title="First-timers"
          unit="per week"
          points={weekly('firstTimers')}
          kind="line"
          delta={<Delta values={w('firstTimers')} n={4} unit="weeks" />}
          breakdown={bySatellite('firstTimers')}
        />
        <Chart
          title="Children checked in"
          unit="per week"
          points={weekly('kids')}
          kind="line"
          delta={<Delta values={w('kids')} n={4} unit="weeks" />}
        />
        <Chart
          title="Volunteers serving"
          unit="per week"
          points={weekly('volunteers')}
          kind="line"
          delta={<Delta values={w('volunteers')} n={4} unit="weeks" />}
        />
        <Chart
          title="New people"
          unit="per month"
          points={monthly('newPeople')}
          kind="bar"
          delta={<Delta values={a.monthly.map((m) => m.newPeople)} n={3} unit="months" />}
          breakdown={bySatellite('newPeople')}
        />
        <Chart
          title="D-group joins"
          unit="per month"
          points={monthly('dgroupJoined')}
          kind="bar"
          delta={<Delta values={a.monthly.map((m) => m.dgroupJoined)} n={3} unit="months" />}
        />
        <Chart
          title="GLC completions"
          unit="per month"
          points={monthly('glcCompleted')}
          kind="bar"
          delta={<Delta values={a.monthly.map((m) => m.glcCompleted)} n={3} unit="months" />}
        />
        <AgeGroups a={a} />
      </div>
      {many && <Satellites a={a} />}
    </>
  );
}

/** Label and number on one line, a thin bar under it, longest first: the "most popular pages" list. */
function BarList({ rows }: { rows: { label: string; value: number; note?: string }[] }) {
  const widest = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bar-list">
      {rows.map((r) => (
        <li key={r.label}>
          <span>{r.label}</span>
          <strong>
            {r.note && <span className="hint">{r.note} · </span>}
            {r.value.toLocaleString()}
          </strong>
          <span className="bar" style={{ width: `${(r.value / widest) * 100}%` }} />
        </li>
      ))}
    </ul>
  );
}

/** Each column shaded by its own largest value, so the busiest satellite stands out per measure. */
function Satellites({ a }: { a: Analytics }) {
  const cols = [
    ['people', 'People'],
    ['newPeople', 'New'],
    ['attendance', 'Check-ins'],
    ['firstTimers', 'First-timers'],
    ['dgroupMembers', 'In a D-group'],
    ['glcCompleted', 'GLC completed'],
  ] as const;
  const max = Object.fromEntries(cols.map(([k]) => [k, Math.max(1, ...a.satellites.map((s) => s[k]))]));
  return (
    <section className="panel">
      <h2>By satellite</h2>
      <div className="table-scroll">
        <table className="heat">
          <thead>
            <tr>
              <th>Satellite</th>
              {cols.map(([k, label]) => (
                <th key={k} className="num">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {a.satellites.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                {cols.map(([k]) => (
                  <td key={k} className="num" style={{ '--heat': s[k] / max[k]! } as CSSProperties}>
                    {s[k].toLocaleString()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** People who came in the period by age then; each bar split male, female and not recorded. */
function AgeGroups({ a }: { a: Analytics }) {
  const widest = Math.max(1, ...a.ageGroups.map((g) => g.total));
  const all = a.ageGroups.reduce((n, g) => n + g.total, 0);
  const pct = (n: number) => `${(n / widest) * 100}%`;
  return (
    <section className="panel full">
      <h2>Who came, by age</h2>
      <p className="chart-head">
        <span className="stat-value">{all.toLocaleString()}</span>
        <span className="hint">people, by age at their first check-in in these {a.months} months</span>
      </p>
      <p className="legend hint">
        <span className="key male" /> Male <span className="key female" /> Female{' '}
        <span className="key unknown" /> Not recorded
      </p>
      <ul className="bar-list">
        {a.ageGroups.map((g) => (
          <li key={g.label}>
            <span>{g.label}</span>
            <strong>{g.total.toLocaleString()}</strong>
            <span
              className="split"
              aria-label={`${g.male} male, ${g.female} female, ${g.unknown} not recorded`}
            >
              <span className="male" style={{ width: pct(g.male) }} />
              <span className="female" style={{ width: pct(g.female) }} />
              <span className="unknown" style={{ width: pct(g.unknown) }} />
            </span>
          </li>
        ))}
      </ul>
      <details>
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th>Age</th>
              <th className="num">Male</th>
              <th className="num">Female</th>
              <th className="num">Not recorded</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {a.ageGroups.map((g) => (
              <tr key={g.label}>
                <td>{g.label}</td>
                <td className="num">{g.male}</td>
                <td className="num">{g.female}</td>
                <td className="num">{g.unknown}</td>
                <td className="num">{g.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

interface Point {
  label: string;
  value: number;
}
const [H, PAD_L, PAD_B, PAD_T] = [200, 36, 24, 12];

/** One series: a line for weeks, bars for months. Hover or focus a point for its value; the table below has all of them. */
function Chart({
  title,
  unit,
  points,
  kind,
  delta,
  breakdown,
  wide,
}: {
  title: string;
  unit: string;
  points: Point[];
  kind: 'line' | 'bar';
  delta?: ReactNode;
  breakdown?: Point[];
  wide?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn near the size it shows at, so axis text stays readable in a narrow panel.
  const W = wide ? 760 : 380;
  const max = Math.max(1, ...points.map((p) => p.value));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const plotW = W - PAD_L - 8;
  const plotH = H - PAD_T - PAD_B;
  const slot = plotW / Math.max(1, points.length);
  const x = (i: number) => PAD_L + slot * i + slot / 2;
  const y = (v: number) => PAD_T + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const active = hover !== null && hover < points.length ? hover : null;
  const shown = active === null ? null : points[active]!;
  const total = points.reduce((sum, p) => sum + p.value, 0);
  return (
    <section className={wide ? 'panel chart wide' : 'panel chart'}>
      <h2>
        {title} <span className="hint">{unit}</span>
      </h2>
      <p className="chart-head">
        <span className="stat-value">{(shown?.value ?? total).toLocaleString()}</span>
        <span className="hint">{shown ? shown.label : 'in all'}</span>
        {!shown && delta}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}, ${total} in all`}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD_L} x2={W - 8} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD_L - 6} y={y(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {kind === 'bar' ? (
          points.map((p, i) => {
            const w = Math.max(2, Math.min(28, slot - 2));
            const h = Math.max(0, y(0) - y(p.value));
            return (
              <path
                key={i}
                className={hover === i ? 'mark on' : 'mark'}
                d={barPath(x(i) - w / 2, y(0), w, h)}
              />
            );
          })
        ) : points.length > 0 ? (
          <>
            <path
              className="area"
              d={`M${x(0)},${y(0)} ${points.map((p, i) => `L${x(i)},${y(p.value)}`).join(' ')} L${x(points.length - 1)},${y(0)} Z`}
            />
            <path
              className="line"
              d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ')}
            />
            {active !== null && (
              <>
                <line className="crosshair" x1={x(active)} x2={x(active)} y1={PAD_T} y2={y(0)} />
                <circle className="dot" cx={x(active)} cy={y(points[active]!.value)} r={5} />
              </>
            )}
          </>
        ) : null}
        {points.map((p, i) =>
          i === 0 || i === points.length - 1 || (points.length <= 12 && i % 2 === 0) ? (
            <text
              key={i}
              className="axis"
              x={x(i)}
              y={H - 6}
              textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
            >
              {kind === 'line' ? p.label.replace('Week of ', '') : p.label}
            </text>
          ) : null,
        )}
        {/* Hit areas wider than the marks. */}
        {points.map((p, i) => (
          <rect
            key={i}
            className="hit"
            x={PAD_L + slot * i}
            y={PAD_T}
            width={slot}
            height={plotH}
            tabIndex={0}
            aria-label={`${p.label}: ${p.value}`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          />
        ))}
      </svg>
      {breakdown && (
        <>
          <h3 className="hint">By satellite</h3>
          <BarList rows={breakdown} />
        </>
      )}
      <details>
        <summary>Show as a table</summary>
        <table>
          <tbody>
            {points.map((p) => (
              <tr key={p.label}>
                <td>{p.label}</td>
                <td className="num">{p.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** 1, 2 or 5 times a power of ten, for about four gridlines. */
function niceStep(max: number) {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw || 1));
  return Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? power * 10);
}

/** A bar rounded only at its data end, square on the baseline. */
function barPath(left: number, base: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${left},${base} V${base - h + r} Q${left},${base - h} ${left + r},${base - h} H${left + w - r} Q${left + w},${base - h} ${left + w},${base - h + r} V${base} Z`;
}
