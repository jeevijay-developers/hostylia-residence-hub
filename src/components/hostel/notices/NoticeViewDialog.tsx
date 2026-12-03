import { Lock } from "lucide-react";

import {
  AudienceCell,
  CategoryChip,
  NoticeStatusPill,
  NoticeWhen,
  PriorityFlag,
} from "@/components/hostel/notices/NoticeBadges";
import {
  NOTICE_DIALOG_MOBILE_FOOTER,
  NOTICE_DIALOG_MOBILE_SHEET,
  archivedReason,
} from "@/components/hostel/notices/notice-meta";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNowTick } from "@/lib/notice-time";
import { cn } from "@/lib/utils";
import { noticePhase, type PropertyNotice } from "@/lib/property-notices";

/**
 * A notice, read-only: for staff who may see it but not change it (a Warden looking at a notice someone
 * else wrote — the notices UPDATE policy only lets its author or a Hostel Admin change it).
 */
export function NoticeViewDialog({
  notice,
  onClose,
}: {
  notice: PropertyNotice;
  onClose: () => void;
}) {
  const now = useNowTick(30_000);
  const phase = noticePhase(notice, now);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className={cn("max-h-[92vh] overflow-y-auto sm:max-w-2xl", NOTICE_DIALOG_MOBILE_SHEET)}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{notice.title}</DialogTitle>
          <DialogDescription className="sr-only">Notice details</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <CategoryChip category={notice.category} />
            <NoticeStatusPill notice={notice} phase={phase} />
            <PriorityFlag priority={notice.priority} />
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{notice.body}</p>
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-end sm:justify-between">
            <AudienceCell notice={notice} />
            <NoticeWhen notice={notice} phase={phase} className="sm:text-right" />
          </div>
          {phase === "ARCHIVED" ? (
            <p className="text-xs text-muted-foreground">{archivedReason(notice)}</p>
          ) : null}
          <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Only the notice&apos;s author or a Hostel Admin can change it.
          </p>
        </div>
        <DialogFooter className={NOTICE_DIALOG_MOBILE_FOOTER}>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
