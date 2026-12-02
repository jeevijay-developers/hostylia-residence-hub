import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Archive, BellRing, CalendarClock, Megaphone, Plus, Send } from "lucide-react";
import { toast } from "sonner";

import { NoticeFormDialog } from "@/components/hostel/notices/NoticeFormDialog";
import {
  BroadcastChannelsCard,
  UpcomingNoticesCard,
} from "@/components/hostel/notices/NoticeSideCards";
import { NoticeViewDialog } from "@/components/hostel/notices/NoticeViewDialog";
import {
  DEFAULT_NOTICE_LIST_FILTERS,
  type NoticeListFilters,
} from "@/components/hostel/notices/notice-meta";
import {
  NoticesTableCard,
  NoticesToolbar,
  type NoticeActions,
} from "@/components/hostel/notices/NoticesTableCard";
import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { SchedulePicker } from "@/components/notifications/SchedulePicker";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { formatIstDateTime, isoToIstInput, istInputToIso } from "@/lib/ist";
import { archiveNotice, deleteNotice, restoreNotice } from "@/lib/notice.functions";
import { useNowTick } from "@/lib/notice-time";
import { noticeRowAccess, type NoticesArea, type NoticesPermissions } from "@/lib/notices-access";
import {
  noticePhase,
  useNoticeChannelAvailability,
  useNoticeCounts,
  usePropertyNoticeDefaults,
  useUpcomingNotices,
  type PropertyNotice,
} from "@/lib/property-notices";

export interface NoticesWorkspaceProps {
  tenantId: string;
  propertyId: string;
  /** App section it's rendered in (Admin, Warden or Accountant). */
  area: NoticesArea;
  /** What the signed-in staff member may do here (UI only; every write is re-checked server-side). */
  permissions: NoticesPermissions;
  /** The signed-in user's id: decides which notices are "theirs" for OWN-scoped actions. */
  currentUserId?: string | null;
  /** Show the "Notices" title row (sidebar pages; the property tab has the property hero instead). */
  showTitle?: boolean;
  /** Rendered with the header actions, e.g. the Warden's property name. */
  headerExtra?: ReactNode;
}

/**
 * The notices workspace for one property: notice KPIs, the notices list (search, status chips, category /
 * audience filters, list or grid, 8 per page), upcoming scheduled notices and the property's default
 * broadcast channels. Create / Edit / Archive / Restore / Delete all go through the notice server
 * functions. Shared by the property Notices tab, /admin/notices, /warden/notices and /accountant/notices.
 */
export function NoticesWorkspace({
  tenantId,
  propertyId,
  area,
  permissions,
  currentUserId,
  showTitle = false,
  headerExtra,
}: NoticesWorkspaceProps) {
  const qc = useQueryClient();
  const countsQ = useNoticeCounts(propertyId);
  const upcomingQ = useUpcomingNotices(propertyId);
  const defaultsQ = usePropertyNoticeDefaults(propertyId);
  const availabilityQ = useNoticeChannelAvailability(
    tenantId,
    permissions.externalChannelsUnavailableReason,
  );
  const counts = countsQ.data;

  // Dialog state. `formKey` remounts the form so every open starts from the notice (or a blank form).
  const [form, setForm] = useState<{ key: number; notice: PropertyNotice | null } | null>(null);
  const [viewing, setViewing] = useState<PropertyNotice | null>(null);
  const [restoring, setRestoring] = useState<PropertyNotice | null>(null);
  const [deleting, setDeleting] = useState<PropertyNotice | null>(null);
  // The toolbar spans the list and the side cards (one row, as in the design), so the workspace owns its state.
  const [listFilters, setListFilters] = useState<NoticeListFilters>(DEFAULT_NOTICE_LIST_FILTERS);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["property-notices", propertyId] });
    qc.invalidateQueries({ queryKey: ["notices"] });
  };

  const archiveFn = useServerFn(archiveNotice);
  const archive = useMutation({
    mutationFn: (n: PropertyNotice) => archiveFn({ data: { notice_id: n.id } }),
    onSuccess: (r) => {
      toast.success(
        r.archived_as === "CANCELLED"
          ? "Notice cancelled and archived â€” it won't be sent"
          : "Notice archived â€” it no longer shows in feeds",
      );
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteFn = useServerFn(deleteNotice);
  const remove = useMutation({
    mutationFn: (n: PropertyNotice) => deleteFn({ data: { notice_id: n.id } }),
    onSuccess: () => {
      toast.success("Notice deleted");
      setDeleting(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const access = (n: PropertyNotice) => noticeRowAccess(permissions, n, currentUserId);
  const actions: NoticeActions = {
    onEdit: (n) => setForm({ key: Date.now(), notice: n }),
    onArchive: (n) => archive.mutate(n),
    onRestore: (n) => setRestoring(n),
    onDelete: (n) => setDeleting(n),
    onView: (n) => setViewing(n),
    access,
  };
  const openNotice = (n: PropertyNotice) => (access(n).canEdit ? actions.onEdit(n) : setViewing(n));

  // A failed count shows "â€”" with Try again, never a made-up 0.
  const kpiState = {
    isLoading: countsQ.isLoading,
    isError: countsQ.isError,
    onRetry: () => countsQ.refetch(),
  };
  const count = (n: number | undefined) => (n ?? 0).toLocaleString("en-IN");
  const createButton = permissions.canCreate ? (
    <Button
      className="h-10 gap-2 rounded-xl px-4 font-semibold"
      onClick={() => setForm({ key: Date.now(), notice: null })}
    >
      <Plus className="h-4 w-4" aria-hidden="true" /> Create notice
    </Button>
  ) : null;

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {showTitle ? (
        <ModulePageHeader
          icon={BellRing}
          title="Notices"
          description={
            area === "admin"
              ? "Publish, schedule and archive notices for residents, parents and staff"
              : "Notices for your property's residents, parents and staff"
          }
          actions={
            <>
              {headerExtra}
              {createButton}
            </>
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <FinanceKpiTile
          {...kpiState}
          icon={Send}
          label="Total notices"
          value={count(counts?.total)}
          caption="Every notice, not deleted"
        />
        <FinanceKpiTile
          {...kpiState}
          icon={Megaphone}
          label="Active"
          value={count(counts?.active)}
          caption="Published and not expired"
        />
        <FinanceKpiTile
          {...kpiState}
          icon={CalendarClock}
          label="Scheduled"
          value={count(counts?.scheduled)}
          caption="Waiting to go out"
        />
        <FinanceKpiTile
          {...kpiState}
          icon={Archive}
          label="Archived"
          value={count(counts?.archived)}
          caption="Expired or cancelled"
        />
      </div>
      {/* The property tab has no page header, so its Create button sits above the list. */}
      {!showTitle && createButton ? <div className="flex justify-end">{createButton}</div> : null}

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
        <NoticesTableCard
          propertyId={propertyId}
          filters={listFilters}
          actions={actions}
          toolbar={
            <NoticesToolbar
              value={listFilters}
              onChange={(patch) => setListFilters((f) => ({ ...f, ...patch }))}
              counts={counts}
            />
          }
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:flex 2xl:flex-col">
          <UpcomingNoticesCard
            notices={upcomingQ.data?.rows ?? []}
            total={upcomingQ.data?.total ?? 0}
            isLoading={upcomingQ.isLoading}
            isError={upcomingQ.isError}
            onRetry={() => upcomingQ.refetch()}
            onOpen={openNotice}
          />
          <BroadcastChannelsCard
            propertyId={propertyId}
            defaults={defaultsQ.data}
            isLoading={defaultsQ.isLoading}
            isError={defaultsQ.isError}
            onRetry={() => defaultsQ.refetch()}
            availabilityQ={availabilityQ}
            canEdit={permissions.canChangeDefaultChannels}
          />
        </div>
      </div>

      {form ? (
        <NoticeFormDialog
          key={form.key}
          open
          onOpenChange={(v) => !v && setForm(null)}
          propertyId={propertyId}
          tenantId={tenantId}
          notice={form.notice}
          defaultChannels={defaultsQ.data}
          onSaved={refresh}
          audiences={permissions.audiences}
          canSchedule={permissions.canSchedule}
          externalChannelsUnavailableReason={permissions.externalChannelsUnavailableReason}
        />
      ) : null}

      {viewing ? (
        <NoticeViewDialog key={viewing.id} notice={viewing} onClose={() => setViewing(null)} />
      ) : null}

      {restoring ? (
        <RestoreNoticeDialog
          key={restoring.id}
          notice={restoring}
          onClose={() => setRestoring(null)}
          onDone={refresh}
        />
      ) : null}

      <AlertDialog
        open={!!deleting}
        onOpenChange={(v) => !v && !remove.isPending && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this notice?</AlertDialogTitle>
            <AlertDialogDescription>
              â€œ{deleting?.title}â€ will be removed from this list and from every resident and
              parent feed.
              {deleting && noticePhase(deleting) === "SCHEDULED"
                ? " It is scheduled, so it will also never be sent."
                : " Notifications that were already delivered are not recalled."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleting) remove.mutate(deleting);
              }}
            >
              {remove.isPending ? "Deletingâ€¦" : "Delete notice"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Restore an archived notice: a published one comes back with a new expiry (or none); one that never went
 * out goes back on the schedule for a future time.
 */
function RestoreNoticeDialog({
  notice,
  onClose,
  onDone,
}: {
  notice: PropertyNotice;
  onClose: () => void;
  onDone: () => void;
}) {
  const now = useNowTick(30_000);
  const wasPublished =
    notice.status === "PUBLISHED" || (notice.status === "EXPIRED" && !!notice.published_at);
  const futurePublish =
    notice.publish_at && Date.parse(notice.publish_at) > now
      ? isoToIstInput(notice.publish_at)
      : "";
  const [publishAt, setPublishAt] = useState(futurePublish);
  const [expiresAt, setExpiresAt] = useState("");
  const publishIso = publishAt ? istInputToIso(publishAt) : null;
  const expiresIso = expiresAt ? istInputToIso(expiresAt) : null;

  // Nothing picked yet is not a mistake: a neutral hint, while Restore waits for a time.
  const needsPublishTime = !wasPublished && !publishAt;
  let error: string | null = null;
  if (!wasPublished && publishAt) {
    if (!publishIso) error = "Enter a valid schedule date and time (IST).";
    else if (Date.parse(publishIso) <= now)
      error = "The schedule time must be in the future (IST).";
  }
  if (!error && expiresAt) {
    if (!expiresIso) error = "Enter a valid expiry date and time (IST).";
    else if (Date.parse(expiresIso) <= now) error = "The expiry time must be in the future (IST).";
    else if (publishIso && Date.parse(expiresIso) <= Date.parse(publishIso)) {
      error = "The expiry time must be after the schedule time (IST).";
    }
  }

  const restoreFn = useServerFn(restoreNotice);
  const restore = useMutation({
    mutationFn: () =>
      restoreFn({
        data: {
          notice_id: notice.id,
          expires_at: expiresIso,
          ...(wasPublished ? {} : { publish_at: publishIso }),
        },
      }),
    onSuccess: (r) => {
      toast.success(
        r.restored_to === "PUBLISHED"
          ? "Notice restored â€” it shows in feeds again"
          : `Notice restored â€” scheduled for ${formatIstDateTime(publishIso)}`,
      );
      onDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={(v) => !v && !restore.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Restore notice</DialogTitle>
          <DialogDescription>
            {wasPublished
              ? "It becomes active again and shows in feeds. Nothing is sent again."
              : "It was never sent. Pick when it should go out."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className="truncate text-sm font-medium text-foreground">{notice.title}</p>
          {!wasPublished ? (
            <div>
              <Label htmlFor="restore-publish-at">Send at (IST)</Label>
              <SchedulePicker
                id="restore-publish-at"
                value={publishAt}
                onChange={setPublishAt}
                placeholder="Select date & time (IST)"
                pickerLabel="schedule date and time"
              />
              {needsPublishTime ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Pick when to send this notice (IST).
                </p>
              ) : null}
            </div>
          ) : null}
          <div>
            <Label htmlFor="restore-expires-at">New expiry (optional, IST)</Label>
            <SchedulePicker
              id="restore-expires-at"
              value={expiresAt}
              onChange={setExpiresAt}
              placeholder="No expiry"
              pickerLabel="expiry date and time"
              notBefore={publishAt || undefined}
              invalid={!!error && !!expiresAt}
            />
          </div>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose} disabled={restore.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => restore.mutate()}
            disabled={needsPublishTime || !!error || restore.isPending}
          >
            {restore.isPending ? "Restoringâ€¦" : "Restore"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
