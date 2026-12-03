import { Calendar, FileText, LogIn, LogOut, MapPin, MessageSquareText } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconTile, TonePill, softCardClasses, toneSurfaceClasses } from "@/components/student/ui";
import { formatShortDateTime } from "@/components/student/gate-pass/gate-pass-status";
import { cn } from "@/lib/utils";
import { parentGatePassStatus } from "./gate-pass-labels";
import type { ParentGatePassRow as GatePass } from "./queries";

/**
 * One gate pass for the parent list: status tile, pass number, status pill,
 * destination (or reason), the planned out / back window, and — once they
 * happen — the actual gate out / in times. Read-only (no detail route for
 * parents), so the card is not a link and destination / reason wrap in full
 * instead of truncating.
 */
export function ParentGatePassRow({ pass }: { pass: GatePass }) {
  const { t } = useTranslation();
  const meta = parentGatePassStatus(pass.status, t);
  const destination = pass.destination?.trim();
  const rejectReason = pass.status === "REJECTED" ? pass.decision_reason?.trim() : null;

  return (
    <li className={cn(softCardClasses, toneSurfaceClasses[meta.tone], "flex gap-3 p-4 sm:gap-4")}>
      <IconTile icon={meta.tileIcon} tone={meta.tone} size="md" className="rounded-2xl" />

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="min-w-0 break-words font-display text-base font-bold tracking-tight text-foreground tabular-nums">
            {pass.pass_number || t("parent.gatePass.passFallback")}
          </p>
          <TonePill tone={meta.tone} icon={meta.pillIcon} className="shrink-0">
            {meta.label}
          </TonePill>
        </div>

        {destination ? (
          <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t("parent.gatePass.destination")}: </span>
            <span className="min-w-0 break-words">{destination}</span>
          </p>
        ) : null}
        {pass.reason?.trim() ? (
          <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t("parent.gatePass.reason")}: </span>
            <span className="min-w-0 whitespace-pre-line break-words">{pass.reason.trim()}</span>
          </p>
        ) : null}

        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="sr-only">{t("parent.gatePass.window")}: </span>
          <span className="flex min-w-0 flex-wrap gap-x-1 tabular-nums">
            <span className="whitespace-nowrap">{formatShortDateTime(pass.out_at)} –</span>
            <span className="whitespace-nowrap">{formatShortDateTime(pass.expected_in_at)}</span>
          </span>
        </p>

        {pass.actual_out_at || pass.actual_in_at ? (
          <p className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5 text-xs text-muted-foreground tabular-nums">
            {pass.actual_out_at ? (
              <span className="inline-flex items-center gap-1">
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t("parent.gatePass.leftAt", { time: formatShortDateTime(pass.actual_out_at) })}
              </span>
            ) : null}
            {pass.actual_in_at ? (
              <span className="inline-flex items-center gap-1">
                <LogIn className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t("parent.gatePass.returnedAt", { time: formatShortDateTime(pass.actual_in_at) })}
              </span>
            ) : null}
          </p>
        ) : null}

        {rejectReason ? (
          <p className="flex items-start gap-1.5 pt-0.5 text-sm text-foreground">
            <MessageSquareText
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <span className="min-w-0 break-words">
              {t("parent.gatePass.rejectReason", { reason: rejectReason })}
            </span>
          </p>
        ) : null}
      </div>
    </li>
  );
}
