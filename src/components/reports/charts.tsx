import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatInr } from "@/lib/finance";

/**
 * Chart colors are pulled from the semantic Design.md tokens
 * (success/warning/destructive/info) — never brand teal for status series.
 */
const TOKEN = {
  success: "var(--success)",
  warning: "var(--warning)",
  destructive: "var(--destructive)",
  info: "var(--info)",
  muted: "var(--muted-foreground)",
};

/**
 * Dark-mode overrides for recharts' built-in defaults, which are hard-coded for a
 * white page: axis ticks (#666), the bar hover cursor (#ccc) and the default tooltip
 * (inline white box, label inheriting the page's light text, items falling back to
 * #000). Light mode keeps recharts' defaults untouched; the tooltip needs `!` to beat
 * recharts' inline styles.
 */
const CHART_DARK =
  "h-64 w-full dark:[&_.recharts-cartesian-axis-tick-value]:fill-muted-foreground dark:[&_.recharts-tooltip-cursor]:fill-muted-foreground/15 dark:[&_.recharts-default-tooltip]:border-border! dark:[&_.recharts-default-tooltip]:bg-popover! dark:[&_.recharts-default-tooltip]:text-popover-foreground dark:[&_.recharts-tooltip-item]:text-popover-foreground!";

export function OccupancyChart({
  data,
}: {
  data: Array<{ block_name: string; occupancy_pct: number }>;
}) {
  return (
    <div className={CHART_DARK}>
      <ResponsiveContainer>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis dataKey="block_name" tick={{ fontSize: 12 }} />
          <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 12 }} />
          <Tooltip formatter={(v: number) => `${v}%`} />
          <Bar dataKey="occupancy_pct" radius={[4, 4, 0, 0]}>
            {data.map((d, i) => (
              <Cell
                key={i}
                fill={
                  d.occupancy_pct >= 85
                    ? TOKEN.success
                    : d.occupancy_pct >= 60
                      ? TOKEN.info
                      : d.occupancy_pct >= 40
                        ? TOKEN.warning
                        : TOKEN.destructive
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Today/This Week/This Month collections — same bar-chart shape as the
 * other report charts, "success" tone since collected money is the good
 * outcome (same semantic as RevenueWorkspace's "Collected (net)" KPI). */
export function CollectionOverviewChart({
  data,
}: {
  data: Array<{ period: string; amount_paise: number }>;
}) {
  return (
    <div className={CHART_DARK}>
      <ResponsiveContainer>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis dataKey="period" tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => formatInr(v)} width={80} />
          <Tooltip formatter={(v: number) => formatInr(v)} />
          <Bar dataKey="amount_paise" radius={[4, 4, 0, 0]} fill={TOKEN.success} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DsoChart({ aging }: { aging: Record<string, number> }) {
  const data = [
    { bucket: "Current", value: aging.current ?? 0, color: TOKEN.success },
    { bucket: "0-30", value: aging["0-30"] ?? 0, color: TOKEN.info },
    { bucket: "31-60", value: aging["31-60"] ?? 0, color: TOKEN.warning },
    { bucket: "60+", value: aging["60+"] ?? 0, color: TOKEN.destructive },
  ];
  return (
    <div className={CHART_DARK}>
      <ResponsiveContainer>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis dataKey="bucket" tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => formatInr(v)} width={80} />
          <Tooltip formatter={(v: number) => formatInr(v)} />
          <Bar dataKey="value" radius={[4, 4, 0, 0]}>
            {data.map((d, i) => (
              <Cell key={i} fill={d.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AttendanceChart({
  data,
}: {
  data: Array<{ full_name: string; attendance_pct: number | null }>;
}) {
  const clean = data.filter((d) => d.attendance_pct !== null) as Array<{
    full_name: string;
    attendance_pct: number;
  }>;
  return (
    <div className={CHART_DARK}>
      <ResponsiveContainer>
        <BarChart data={clean}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis dataKey="full_name" tick={{ fontSize: 12 }} hide={clean.length > 15} />
          <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 12 }} />
          <Tooltip formatter={(v: number) => `${v}%`} />
          <Bar dataKey="attendance_pct" radius={[4, 4, 0, 0]}>
            {clean.map((d, i) => (
              <Cell
                key={i}
                fill={
                  d.attendance_pct >= 90
                    ? TOKEN.success
                    : d.attendance_pct >= 75
                      ? TOKEN.info
                      : d.attendance_pct >= 50
                        ? TOKEN.warning
                        : TOKEN.destructive
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SlaComplianceChart({
  data,
}: {
  data: Array<{ category_name: string; sla_compliance_pct: number | null }>;
}) {
  const clean = data.filter((d) => d.sla_compliance_pct !== null) as Array<{
    category_name: string;
    sla_compliance_pct: number;
  }>;
  return (
    <div className={CHART_DARK}>
      <ResponsiveContainer>
        <BarChart data={clean}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis dataKey="category_name" tick={{ fontSize: 12 }} />
          <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 12 }} />
          <Tooltip formatter={(v: number) => `${v}%`} />
          <Bar dataKey="sla_compliance_pct" radius={[4, 4, 0, 0]}>
            {clean.map((d, i) => (
              <Cell
                key={i}
                fill={
                  d.sla_compliance_pct >= 90
                    ? TOKEN.success
                    : d.sla_compliance_pct >= 75
                      ? TOKEN.info
                      : d.sla_compliance_pct >= 50
                        ? TOKEN.warning
                        : TOKEN.destructive
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
