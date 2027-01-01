import type { Analytics } from '@church/api-contract';
import { useState } from 'react';
import { useApi } from '../api';
import { Headline, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import './analytics.css';

const RANGES = [3, 6, 12, 24];
const month = new Intl.DateTimeFormat('en-PH', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLabel = (m: string) => month.format(new Date(`${m}-01T00:00:00Z`));
const weekLabel = (d: string) => `Week of ${shortDate(d)}`;

/** Trends over the places the admin may see. One measure per chart, so each has its own scale and no legend. */
export function AnalyticsPage() {
  const [months, setMonths] = useState(12);
  const data = useApi<Analytics>('analytics', undefined, { months: String(months) });
  return (
    <>
      <Headline>Analytics</Headline>
      <div className="tabs" role="group" aria-label="Time range">
        {RANGES.map((m) => (
          <button key={m} aria-pressed={m === months} onClick={() => setMonths(m)}>
            {m} months
          </button>
        ))}
      </div>
      <Loaded of={data}>{(a) => <Report a={a} />}</Loaded>
    </>
  );
}

function Report({ a }: { a: Analytics }) {
  const t = a.totals;
  const tiles: [string, number][] = [
    ['People', t.people],
    [`New in ${a.months} months`, t.newPeople],
    ['D-groups', t.dgroups],
    ['In a D-group', t.dgroupMembers],
    ['GLC completed', t.glcCompleted],
    ['Children checked in', t.kidsDropOffs],
    ['Volunteers who served', t.volunteers],
    ['Drifting away: came often, not in 3 weeks', a.drifting],
  ];
  const g = a.growth;
  const path: [string, number][] = [
    [`Came in ${a.months} months`, g.came],
    ['In a D-group', g.inDgroup],
    ['Finished a GLC course', g.glc],
    ['Serving', g.serving],
    ['Leading a D-group', g.leading],
  ];
  const widest = Math.max(1, ...path.map(([, n]) => n));
  const weekly = (key: 'attendance' | 'kids') =>
    a.weekly.map((w) => ({ label: weekLabel(w.week), value: w[key] }));
  const monthly = (key: 'newPeople' | 'dgroupJoined' | 'glcCompleted') =>
    a.monthly.map((m) => ({ label: monthLabel(m.month), value: m[key] }));
  return (
    <>
      <div className="stat-tiles">
        {tiles.map(([label, value]) => (
          <div key={label} className="stat-tile">
            <span className="stat-value">{value.toLocaleString()}</span>
            <span className="hint">{label}</span>
          </div>
        ))}
      </div>
      <section className="panel">
        <h2>Growth path</h2>
        <p className="hint">
          Active people at each step now. Each step is counted on its own, so a leader also counts as in a
          D-group.
        </p>
        <ul className="growth-path">
          {path.map(([label, n]) => (
            <li key={label}>
              <span>{label}</span>
              <span className="growth-bar" style={{ width: `${(n / widest) * 100}%` }} />
              <strong>{n.toLocaleString()}</strong>
            </li>
          ))}
        </ul>
      </section>
      <div className="chart-grid">
        <Chart title="Event check-ins per week" points={weekly('attendance')} kind="line" />
        <Chart title="Children checked in per week" points={weekly('kids')} kind="line" />
        <Chart title="New people per month" points={monthly('newPeople')} kind="bar" />
        <Chart title="D-group joins per month" points={monthly('dgroupJoined')} kind="bar" />
        <Chart title="GLC completions per month" points={monthly('glcCompleted')} kind="bar" />
      </div>
      {a.satellites.length > 1 && (
        <section className="panel">
          <h2>By satellite</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Satellite</th>
                  <th className="num">People</th>
                  <th className="num">New</th>
                  <th className="num">Check-ins</th>
                  <th className="num">In a D-group</th>
                  <th className="num">GLC completed</th>
                </tr>
              </thead>
              <tbody>
                {a.satellites.map((s) => (
                  <tr key={s.name}>
                    <td>{s.name}</td>
                    <td className="num">{s.people}</td>
                    <td className="num">{s.newPeople}</td>
                    <td className="num">{s.attendance}</td>
                    <td className="num">{s.dgroupMembers}</td>
                    <td className="num">{s.glcCompleted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

interface Point {
  label: string;
  value: number;
}
const [W, H, PAD_L, PAD_B, PAD_T] = [560, 200, 36, 24, 12];

/** One series: a line for weeks, bars for months. Hover or focus a point for its value; the table below has all of them. */
function Chart({ title, points, kind }: { title: string; points: Point[]; kind: 'line' | 'bar' }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.value));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const plotW = W - PAD_L - 8;
  const plotH = H - PAD_T - PAD_B;
  const slot = plotW / Math.max(1, points.length);
  const x = (i: number) => PAD_L + slot * i + slot / 2;
  const y = (v: number) => PAD_T + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const shown = hover === null ? null : points[hover];
  const total = points.reduce((sum, p) => sum + p.value, 0);
  return (
    <section className="panel chart">
      <h2>{title}</h2>
      <p className="hint">
        {total.toLocaleString()} in all
        {shown && (
          <span className="chart-readout">
            {' '}
            · {shown.label}: <strong>{shown.value.toLocaleString()}</strong>
          </span>
        )}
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
        ) : (
          <>
            <path
              className="area"
              d={`M${x(0)},${y(0)} ${points.map((p, i) => `L${x(i)},${y(p.value)}`).join(' ')} L${x(points.length - 1)},${y(0)} Z`}
            />
            <path
              className="line"
              d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ')}
            />
            {hover !== null && (
              <>
                <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={y(0)} />
                <circle className="dot" cx={x(hover)} cy={y(points[hover]!.value)} r={5} />
              </>
            )}
          </>
        )}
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
