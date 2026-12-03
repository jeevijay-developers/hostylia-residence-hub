import type { ReactNode } from "react";
import { AlertTriangle, Link2, Link2Off, RotateCw, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, toneClasses, type SemanticTone } from "@/lib/utils";

import type { KycSummary } from "./student-detail-display";

/** Card header: primary icon + title, optional action on the right. */
export function DetailCardHeader({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0 pb-3">
      <div className="min-w-0">
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          {title}
        </CardTitle>
        {description ? <p className="mt-1 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
    </CardHeader>
  );
}

/** A status / state pill: colour + icon + label, never colour alone. */
export function DetailPill({
  icon: Icon,
  label,
  className,
  title,
}: {
  icon: LucideIcon;
  label: string;
  /** Background + text classes, e.g. "bg-success/10 text-success". */
  className: string;
  title?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        className,
      )}
      title={title}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Portal login state, from students.profile_id. */
export function PortalLinkPill({ isLinked }: { isLinked: boolean }) {
  return isLinked ? (
    <DetailPill icon={Link2} label="Portal linked" className={toneClasses.success} />
  ) : (
    <DetailPill icon={Link2Off} label="Not linked" className={toneClasses.muted} />
  );
}

export function KycPill({ summary }: { summary: KycSummary }) {
  return (
    <DetailPill icon={summary.icon} label={summary.label} className={toneClasses[summary.tone]} />
  );
}

/**
 * KPI tile in the Students workspace's KpiTile style, for values that aren't a
 * plain count (money, a bed label, "3 / 4"). null = not loadable: an em dash,
 * never a made-up zero.
 */
export function DetailKpiTile({
  icon: Icon,
  label,
  value,
  caption,
  tone = "primary",
  isLoading,
  badge,
  title,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  caption: string;
  tone?: SemanticTone;
  isLoading?: boolean;
  badge?: ReactNode;
  title?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3.5 rounded-2xl border border-border/80 bg-card p-4 shadow-card-ambient">
      <span
        className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-xl", toneClasses[tone])}
      >
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        {isLoading ? (
          <Skeleton className="mt-1 h-8 w-20" />
        ) : (
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p
              className="truncate font-display text-xl font-semibold tracking-tight text-foreground tabular-nums sm:text-2xl"
              title={title ?? value ?? undefined}
            >
              {value ?? "—"}
            </p>
            {badge}
          </div>
        )}
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={caption}>
          {caption}
        </p>
      </div>
    </div>
  );
}

/** Icon tile + label / value row used by the profile card. */
export function DetailInfo({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  const isEmpty = value === null || value === undefined || value === "";
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <div
          className={cn(
            "break-words text-sm font-medium",
            isEmpty ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {isEmpty ? "—" : value}
        </div>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
    </div>
  );
}

/** Inline section error with a retry button (never a blank or a zero). */
export function DetailSectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-destructive/30 bg-destructive/5 px-4 py-6 text-center"
      role="alert"
    >
      <p className="flex items-center gap-2 text-sm text-destructive">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {message}
      </p>
      <Button variant="outline" size="sm" className="h-10 rounded-xl lg:h-8" onClick={onRetry}>
        <RotateCw className="h-4 w-4" aria-hidden="true" /> Try again
      </Button>
    </div>
  );
}

/** Empty list placeholder: muted icon tile + message. */
export function DetailEmpty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-4 py-8 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="mt-3 text-sm font-medium text-foreground">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p>
      ) : null}
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
