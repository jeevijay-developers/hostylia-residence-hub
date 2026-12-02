/**
 * Small, dependency-free SVG charts for KPI cards: a donut ring and a sparkline. They replace
 * recharts in cards that only draw one of these, so those pages don't download and parse the
 * chart library (~100 KB gzipped) before they can render. Colours come from CSS variables
 * (semantic tokens), passed in by the caller.
 */

export interface DonutSegment {
  key: string;
  value: number;
  /** A CSS colour, normally a token such as `var(--success)`. */
  fill: string;
}

/**
 * A donut ring starting at 12 o'clock and running clockwise, with a 2° gap between segments
 * (none when there is only one) — the same look as the recharts Pie it replaces. Decorative:
 * the caller shows the numbers as text next to it.
 */
export function SvgDonut({
  segments,
  className,
  thickness = 0.28,
}: {
  segments: DonutSegment[];
  className?: string;
  /** Ring thickness as a share of the radius (0.28 = inner radius 72%). */
  thickness?: number;
}) {
  const outer = 50;
  const width = outer * thickness;
  const r = outer - width / 2;
  const c = 2 * Math.PI * r;
  const shown = segments.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);
  const gap = shown.length > 1 ? (c * 2) / 360 : 0;

  let offset = 0;
  const arcs = shown.map((s) => {
    const full = (s.value / total) * c;
    const len = Math.max(full - gap, 0.001);
    const arc = { key: s.key, fill: s.fill, len, offset };
    offset += full;
    return arc;
  });

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--muted)" strokeWidth={width} />
      <g transform="rotate(-90 50 50)">
        {arcs.map((a) => (
          <circle
            key={a.key}
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={a.fill}
            strokeWidth={width}
            strokeDasharray={`${a.len} ${c - a.len}`}
            strokeDashoffset={-a.offset}
          />
        ))}
      </g>
    </svg>
  );
}

/** Monotone cubic (Fritsch–Carlson) path through the points: smooth, never overshoots. */
function monotonePath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M${pts[0]?.x ?? 0},${pts[0]?.y ?? 0}`;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    dx.push(b.x - a.x);
    m.push((b.y - a.y) / (b.x - a.x || 1));
  }
  const t: number[] = [m[0] ?? 0];
  for (let i = 1; i < n - 1; i++) {
    t.push(innerSlope(m[i - 1] ?? 0, m[i] ?? 0, dx[i - 1] ?? 1, dx[i] ?? 1));
  }
  t.push(m[n - 2] ?? 0);
  let d = `M${pts[0]?.x ?? 0},${pts[0]?.y ?? 0}`;
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const h = (dx[i] ?? 0) / 3;
    d += ` C${a.x + h},${a.y + (t[i] ?? 0) * h} ${b.x - h},${b.y - (t[i + 1] ?? 0) * h} ${b.x},${b.y}`;
  }
  return d;
}

/** Tangent at an inner point (d3's monotoneX rule): 0 at peaks/valleys, never overshoots. */
function innerSlope(s0: number, s1: number, h0: number, h1: number) {
  const p = (s0 * h1 + s1 * h0) / (h0 + h1);
  return (
    (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0
  );
}

/**
 * A decorative trend line with a soft fill, scaled from 0 to the series' maximum (a flat line on
 * the baseline when there is no data yet). Stretches to its container's width.
 */
export function SvgSparkline({
  values,
  id,
  className,
}: {
  values: number[];
  /** Unique per page: names the gradient. */
  id: string;
  className?: string;
}) {
  const series = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const max = Math.max(...series, 0) || 1;
  // A 100 × 40 box with the same inner margins as before (top 3, sides / bottom 1).
  const W = 100;
  const H = 40;
  const top = 3;
  const bottom = 1;
  const side = 1;
  const pts = series.map((v, i) => ({
    x: side + (i * (W - 2 * side)) / (series.length - 1),
    y: top + (1 - Math.max(v, 0) / max) * (H - top - bottom),
  }));
  const line = monotonePath(pts);
  const last = pts[pts.length - 1];
  const first = pts[0];
  const area = `${line} L${last?.x ?? W},${H - bottom} L${first?.x ?? 0},${H - bottom} Z`;
  const gradientId = `spark-${id}`;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} stroke="none" />
      <path
        d={line}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
