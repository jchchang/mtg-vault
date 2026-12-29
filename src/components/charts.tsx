/**
 * Small dependency-free SVG/HTML charts following the dataviz method:
 * single-hue columns (≤24px, 4px rounded data-end, square baseline, value on cap), hover/tap tooltips,
 * a table view for every chart, and a tall segmented bar for part-to-whole with a legend.
 */
import { type ReactNode, useState } from 'react';

function columnPath(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

export function ColumnChart(props: { data: { label: string; value: number }[]; title: string; unit?: string; height?: number }) {
  const { data } = props;
  const [hover, setHover] = useState<number | null>(null);
  const W = 340;
  const H = props.height ?? 160;
  const padB = 22;
  const padT = 18;
  const max = Math.max(1, ...data.map((d) => d.value));
  const band = W / data.length;
  const bw = Math.min(24, band * 0.62);
  const plotH = H - padB - padT;
  return (
    <div style={{ position: 'relative' }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={props.title} onPointerLeave={() => setHover(null)}>
        <line className="grid" x1={0} x2={W} y1={H - padB + 0.5} y2={H - padB + 0.5} />
        {data.map((d, i) => {
          const h = (d.value / max) * plotH;
          const x = i * band + (band - bw) / 2;
          const y = H - padB - h;
          return (
            <g key={d.label}>
              {/* hit target is the whole band, larger than the mark */}
              <rect
                x={i * band}
                y={padT - 14}
                width={band}
                height={H - padT}
                fill="transparent"
                tabIndex={0}
                aria-label={`${d.label}: ${d.value} ${props.unit ?? ''}`}
                onPointerEnter={() => setHover(i)}
                onPointerDown={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
              {d.value > 0 ? <path d={columnPath(x, y, bw, h)} className="bar" fill={hover === i ? '#ffc65c' : 'var(--accent)'} pointerEvents="none" /> : null}
              {d.value > 0 ? (
                <text className="cap" x={x + bw / 2} y={y - 5} textAnchor="middle" pointerEvents="none">
                  {d.value}
                </text>
              ) : null}
              <text x={i * band + band / 2} y={H - 6} textAnchor="middle" pointerEvents="none">
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null ? (
        <div className="tooltip" style={{ left: `${((hover + 0.5) / data.length) * 100}%`, top: 10 }}>
          <b>{data[hover].value}</b>
          {props.unit ?? ''} · {props.title.split(' ')[0]} {data[hover].label}
        </div>
      ) : null}
      <TableView headers={[props.title, props.unit ?? 'Count']} rows={data.map((d) => [d.label, d.value])} />
    </div>
  );
}

export function TableView(props: { headers: string[]; rows: (string | number)[][] }) {
  return (
    <details className="more">
      <summary>Show table</summary>
      <table className="table-view">
        <thead>
          <tr>
            {props.headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export interface Segment {
  key: string;
  label: string;
  value: number;
  color: string;
  icon?: ReactNode;
  display?: string;
}

/** Tall segmented bar (one whole split into ≤6 parts) + legend in block order. */
export function SegmentedBar(props: { parts: Segment[]; ariaLabel: string; format?: (v: number) => string }) {
  const total = props.parts.reduce((s, p) => s + p.value, 0);
  const fmt = props.format ?? ((v: number) => String(v));
  const parts = props.parts.filter((p) => p.value > 0);
  if (!total) return <div className="muted small">No data yet.</div>;
  return (
    <div>
      <div className="seg-bar" role="img" aria-label={`${props.ariaLabel}: ${parts.map((p) => `${p.label} ${fmt(p.value)} (${Math.round((p.value / total) * 100)}%)`).join(', ')}`}>
        {parts.map((p) => {
          const share = p.value / total;
          const light = ['#d28e05', '#0aac23', '#9887ef', '#eb6263', '#338ced', '#8a8a8a'].includes(p.color) ? '#111' : '#111';
          return (
            <div key={p.key} title={`${p.label}: ${fmt(p.value)} (${Math.round(share * 100)}%)`} style={{ flex: `${share} 1 0`, background: p.color, color: light }}>
              {share >= 0.12 ? `${Math.round(share * 100)}%` : ''}
            </div>
          );
        })}
      </div>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.key}>
            {p.icon ?? <i style={{ background: p.color }} />}
            {p.label} <b style={{ color: 'var(--text-1)' }}>{p.display ?? fmt(p.value)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Ranked horizontal bars, one hue, largest first. */
export function RankedBars(props: { rows: { label: string; value: number; display?: string }[] }) {
  const max = Math.max(1, ...props.rows.map((r) => r.value));
  return (
    <div>
      {props.rows.map((r) => (
        <div className="hbar" key={r.label}>
          <span className="ellipsis">{r.label}</span>
          <div className="track">
            <div className="fill" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="n">{r.display ?? r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** 2px sparkline in the de-emphasis gray; latest point in the accent. */
export function Sparkline(props: { values: number[]; width?: number; height?: number; label: string }) {
  const { values } = props;
  if (values.length < 2) return null;
  const W = props.width ?? 120;
  const H = props.height ?? 32;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (W - 8) + 4, H - 4 - ((v - min) / span) * (H - 8)]);
  const last = pts[pts.length - 1];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={props.label}>
      <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="#8a8a8a" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r={4} fill="var(--accent)" stroke="var(--bg)" strokeWidth={2} />
    </svg>
  );
}
