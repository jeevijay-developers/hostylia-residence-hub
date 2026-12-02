import { Link } from "@tanstack/react-router";
import { Calendar, ChevronRight, FileText, MapPin } from "lucide-react";

import { IconTile, TonePill, softCardClasses, toneSurfaceClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";
import { formatShortDateTime, gatePassStatusMeta, type GatePassRow } from "./gate-pass-status";

/**
 * One "My Requests" row: status tile, pass number, destination, time window, status pill.
 * The pass number and the out/back window never ellipsize (they are how a student
 * tells passes apart): the pill and the return time wrap onto the next line instead.
 */
export function GatePassRequestRow({ pass }: { pass: GatePassRow }) {
  const meta = gatePassStatusMeta(pass.status);
  const destination = pass.destination?.trim();

  return (
    <li>
      <Link
        to="/student/gate-pass/$id"
        params={{ id: pass.id }}
        className={cn(
          softCardClasses,
          toneSurfaceClasses[meta.tone],
          "flex items-center gap-3 p-4 transition-colors hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-4",
        )}
      >
        <IconTile icon={meta.tileIcon} tone={meta.tone} size="md" className="rounded-2xl" />

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p className="min-w-0 break-words font-display text-base font-bold tracking-tight text-foreground tabular-nums">
              {pass.pass_number || "Gate pass"}
            </p>
            <TonePill tone={meta.tone} icon={meta.pillIcon} className="shrink-0">
              {meta.label}
            </TonePill>
          </div>
          {destination ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Destination: </span>
              <span className="truncate">{destination}</span>
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Reason: </span>
              <span className="truncate">{pass.reason}</span>
            </p>
          )}
          <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
            <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Out and expected back: </span>
            <span className="flex min-w-0 flex-wrap gap-x-1 tabular-nums">
              <span className="whitespace-nowrap">{formatShortDateTime(pass.out_at)} –</span>
              <span className="whitespace-nowrap">{formatShortDateTime(pass.expected_in_at)}</span>
            </span>
          </p>
        </div>

        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}
