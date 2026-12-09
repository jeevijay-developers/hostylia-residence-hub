import { useId, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { CalendarCheck, ChartColumnIncreasing, type LucideIcon } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DAY_STATUS_LABEL,
  DAY_STATUS_ORDER,
  TREND_WINDOWS,
  type AttendanceDaySummary,
  type TrendWindow,
} from "@/lib/attendance-day";
import { TODAY_STATUS_META, shareOf, type AttendanceDayPoint } from "@/lib/property-attendance";
import { cn } from "@/lib/utils";

function ChartCard({
  icon: Icon,
  title,
  subtitle,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex h-full flex-col rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2.5 text-lg font-semibold">
            <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            {title}
          </CardTitle>
          {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        {action}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">{children}</CardContent>
    </Card>
  );
}

function ChartError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
      <p className="text-sm text-muted-foreground">{text}</p>
      <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };

interface TrendDatum extends AttendanceDayPoint {
  value: number;
  label: string;
}

function TrendTooltip({ active, payload }: TooltipProps<number, string>) {
  const point = active ? (payload?.[0]?.payload as TrendDatum | undefined) : undefined;
  if (!point) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-foreground">
        {format(parseISO(point.date), "EEE, d MMM yyyy")}
      </p>
      {point.pct == null ? (
        <p className="mt-1 text-muted-foreground">Nothing marked this day</p>
      ) : (
        <div className="mt-1 space-y-0.5 text-muted-foreground">
          <p className="flex items-center justify-between gap-4">
            Attendance
            <span className="font-semibold text-foreground tabular-nums">{point.pct}%</span>
          </p>
          <p className="flex items-center justify-between gap-4">
            Present + late
            <span className="font-semibold text-foreground tabular-nums">{point.attended}</span>
          </p>
          <p className="flex items-center justify-between gap-4">
            Absent
            <span className="font-semibold text-foreground tabular-nums">{point.absent}</span>
          </p>
          {point.onLeave > 0 ? (
            <p className="flex items-center justify-between gap-4">
              On leave
              <span className="font-semibold text-foreground tabular-nums">{point.onLeave}</span>
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Y axis from 60% (lower when a day dipped below it) to 100%, in 10-point steps. */
function yScale(data: TrendDatum[]) {
  const marked = data.filter((d) => d.pct != null).map((d) => d.value);
  const low = marked.length ? Math.min(...marked) : 60;
  const floor = Math.max(0, Math.min(60, Math.floor((low - 5) / 10) * 10));
  const step = 100 - floor > 50 ? 20 : 10;
  const ticks: number[] = [];
  for (let t = 100; t >= floor; t -= step) ticks.unshift(t);
  return { domain: [ticks[0] ?? floor, 100] as [number, number], ticks };
}

/** Attendance % per property-local day in the window the month picker and range select. */
export function AttendanceTrendWindowCard({
  range,
  onRangeChange,
  periodLabel,
  points,
  isLoading,
  isRefreshing,
  isError,
  onRetry,
}: {
  range: TrendWindow;
  onRangeChange: (w: TrendWindow) => void;
  periodLabel: string;
  points?: AttendanceDayPoint[];
  isLoading: boolean;
  isRefreshing: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const gradientId = `att-window-${useId().replace(/:/g, "")}`;
  const data: TrendDatum[] = (points ?? []).map((p) => ({
    ...p,
    value: p.pct ?? 0,
    label: p.pct == null ? "" : `${p.pct}%`,
  }));
  const isShort = data.length <= 10;
  const marked = data.filter((d) => d.pct != null);
  const { domain, ticks } = yScale(data);

  return (
    <ChartCard
      icon={ChartColumnIncreasing}
      title="Attendance Trend"
      subtitle={periodLabel}
      action={
        <Select
          value={range}
          onValueChange={(v) =>
            onRangeChange(TREND_WINDOWS.find((w) => w.value === v)?.value ?? "7")
          }
        >
          <SelectTrigger className="h-9 w-[140px] rounded-xl text-xs" aria-label="Trend period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TREND_WINDOWS.map((w) => (
              <SelectItem key={w.value} value={w.value} className="text-xs">
                {w.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {isLoading ? (
        <Skeleton className="h-[220px] w-full rounded-xl" />
      ) : isError ? (
        <ChartError text="Couldn’t load the attendance trend." onRetry={onRetry} />
      ) : (
        <>
          <div
            className={cn(
              "h-[220px] min-h-[220px] w-full flex-1 transition-opacity",
              isRefreshing && "opacity-70",
            )}
            role="img"
            aria-busy={isRefreshing || undefined}
            aria-label={`Attendance per day, ${periodLabel}: ${
              marked.length
                ? marked.map((d) => `${format(parseISO(d.date), "d MMM")} ${d.pct}%`).join(", ")
                : "nothing marked"
            }.`}
          >
            <ResponsiveContainer>
              <BarChart
                data={data}
                margin={{ top: 24, right: 8, bottom: 0, left: 0 }}
                barCategoryGap={isShort ? "22%" : "16%"}
              >
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.95} />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.45} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tick={axisTick}
                  tickFormatter={(d: string) => format(parseISO(d), isShort ? "EEE" : "d MMM")}
                  interval={isShort ? 0 : "preserveStartEnd"}
                  minTickGap={isShort ? 4 : 24}
                  tickMargin={8}
                />
                <YAxis
                  width={44}
                  tickLine={false}
                  axisLine={false}
                  tick={axisTick}
                  ticks={ticks}
                  domain={domain}
                  allowDataOverflow
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip
                  content={<TrendTooltip />}
                  cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                />
                <Bar
                  dataKey="value"
                  fill={`url(#${gradientId})`}
                  radius={[8, 8, 0, 0]}
                  maxBarSize={56}
                  isAnimationActive={false}
                >
                  {isShort ? (
                    <LabelList
                      dataKey="label"
                      position="top"
                      offset={8}
                      className="fill-foreground text-xs font-semibold"
                    />
                  ) : null}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {marked.length === 0 ? (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              No attendance marked in this period.
            </p>
          ) : null}
        </>
      )}
    </ChartCard>
  );
}

/** Today's split of every active student by status (donut + legend with shares). */
export function TodayAttendanceDonutCard({
  summary,
  isLoading,
  isError,
  onRetry,
}: {
  summary?: AttendanceDaySummary;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const total = summary?.students ?? 0;
  // Present and Absent always show; the other statuses only when someone has them.
  const slices = DAY_STATUS_ORDER.map((s) => ({
    key: s,
    meta: TODAY_STATUS_META[s],
    value: summary?.counts[s] ?? 0,
  })).filter((s) => s.value > 0 || s.key === "PRESENT" || s.key === "ABSENT");
  const ring =
    total > 0
      ? slices
          .filter((s) => s.value > 0)
          .map((s) => ({ key: s.key, value: s.value, fill: s.meta.fill }))
      : [{ key: "empty", value: 1, fill: "var(--muted)" }];

  return (
    <ChartCard icon={CalendarCheck} title="Today’s Attendance">
      {isLoading ? (
        <Skeleton className="h-[220px] w-full rounded-xl" />
      ) : isError ? (
        <ChartError text="Couldn’t load today’s attendance." onRetry={onRetry} />
      ) : (
        <div className="@container flex flex-1 flex-col">
          <div className="flex flex-1 flex-col items-center justify-center gap-6 @[22rem]:flex-row @[22rem]:justify-around">
            <div className="relative h-[180px] w-[180px] shrink-0">
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={ring}
                    dataKey="value"
                    nameKey="key"
                    innerRadius="74%"
                    outerRadius="100%"
                    startAngle={90}
                    endAngle={-270}
                    paddingAngle={ring.length > 1 ? 2 : 0}
                    stroke="var(--card)"
                    strokeWidth={2}
                    isAnimationActive={false}
                  >
                    {ring.map((s) => (
                      <Cell
                        key={s.key}
                        fill={s.fill}
                        // The empty-state ring is var(--muted), which is the card colour in dark mode.
                        className={s.key === "empty" ? "dark:fill-border" : undefined}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                <div>
                  <p className="font-display text-3xl font-semibold text-foreground tabular-nums">
                    {total.toLocaleString("en-IN")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {total === 1 ? "Student" : "Students"}
                  </p>
                </div>
              </div>
            </div>
            <ul
              className="w-full max-w-[260px] space-y-3 text-sm"
              aria-label="Students by status today"
            >
              {slices.map((s) => {
                const Icon = s.meta.icon;
                return (
                  <li key={s.key} className="flex items-center gap-2.5">
                    <span
                      className={cn("h-3 w-3 shrink-0 rounded-full", s.meta.dot)}
                      aria-hidden="true"
                    />
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="flex-1 text-foreground">{DAY_STATUS_LABEL[s.key]}</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {s.value.toLocaleString("en-IN")}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({shareOf(s.value, total)})
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          {total === 0 ? (
            <p className="mt-3 text-center text-xs text-muted-foreground">
              No active students in this property yet.
            </p>
          ) : null}
        </div>
      )}
    </ChartCard>
  );
}
