import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleCheck, DoorOpen, Hourglass, UserRound } from "lucide-react";

import { IconTile, TonePill, type StudentTone } from "@/components/student/ui";
import { WardenErrorState } from "@/components/warden/ui";
import type { useGatePasses } from "@/lib/ops";
import { BriefAllClear, BriefPanel, BriefRowsSkeleton, type BriefPanelVariant } from "./BriefPanel";

type GatePassRow = NonNullable<ReturnType<typeof useGatePasses>["data"]>[number];

const PREVIEW_LIMIT = 3;

const outFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

function formatOut(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : outFmt.format(d);
}

/** Warden-facing status pill: icon + text, never colour alone. */
function pendingStatus(status: string): {
  label: string;
  tone: StudentTone;
  icon: typeof Hourglass;
} {
  if (status === "PENDING_PARENT")
    return { label: "Awaiting parent", tone: "info", icon: UserRound };
  return { label: "Needs approval", tone: "warning", icon: Hourglass };
}

function roomOf(pass: GatePassRow): string | null {
  const allocations = pass.students?.allocations ?? [];
  const active = allocations.find((a) => a.status === "ACTIVE") ?? allocations[0];
  return active?.rooms?.room_number ?? null;
}

export interface PendingGatePassesPanelProps {
  passes: GatePassRow[];
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  /** "card" on desktop (lg+); the phone soft card otherwise. */
  variant?: BriefPanelVariant;
}

/**
 * Daily Brief priority: the newest pending gate passes (same PENDING_WARDEN +
 * PENDING_PARENT definition as the KPI tile). Read-only preview — approving or
 * rejecting happens on the Gate screen, which has the full request context.
 */
export function PendingGatePassesPanel({
  passes,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  variant,
}: PendingGatePassesPanelProps) {
  return (
    <BriefPanel
      icon={DoorOpen}
      tone="primary"
      title="Pending gate passes"
      description="Waiting for a warden or parent decision"
      variant={variant}
      count={isLoading || isError ? null : passes.length}
      seeAll={{ to: "/warden/gate" }}
      seeAllLabel="gate passes"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={2} />
      ) : isError ? (
        <WardenErrorState
          title="Couldn't load gate passes"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : passes.length === 0 ? (
        <BriefAllClear icon={CircleCheck} text="No gate passes are waiting for a decision." />
      ) : (
        <ul className="-mx-2 divide-y divide-border/60">
          {passes.slice(0, PREVIEW_LIMIT).map((pass) => {
            const status = pendingStatus(pass.status);
            const room = roomOf(pass);
            const name = pass.students?.full_name ?? "Student";
            return (
              <li key={pass.id}>
                <Link
                  to="/warden/gate"
                  className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <IconTile icon={DoorOpen} tone="primary" size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                    <p className="truncate text-xs text-muted-foreground" suppressHydrationWarning>
                      {[room ? `Room ${room}` : null, `Out ${formatOut(pass.out_at)}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <TonePill tone={status.tone} icon={status.icon} className="mt-1.5 sm:hidden">
                      {status.label}
                    </TonePill>
                  </div>
                  <TonePill tone={status.tone} icon={status.icon} className="hidden sm:inline-flex">
                    {status.label}
                  </TonePill>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </BriefPanel>
  );
}
