import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRightLeft,
  CalendarDays,
  CircleX,
  Copy,
  FileText,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  RotateCw,
  SearchX,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import gateBanner from "@/assets/illustrations/gate-pass-banner.webp";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { HeroBanner, softCardClasses } from "@/components/student/ui";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { cn, getErrorMessage } from "@/lib/utils";
import { GatePassQrCard } from "./GatePassQrCard";
import { GatePassTimeline } from "./GatePassTimeline";
import {
  CANCELLABLE_STATUSES,
  formatLongDateTime,
  gatePassStatusDescription,
  gatePassStatusMeta,
  isCancellable,
  isScannable,
  type GatePassRow,
} from "./gate-pass-status";
import { isValidPassId, useGatePassApprovals, useMyGatePass } from "./queries";

const PAGE_CLASSES = "mx-auto w-full max-w-3xl space-y-4";

export interface StudentGatePassDetailsScreenProps {
  studentId: string;
  passId: string;
  canWrite: boolean;
}

export function StudentGatePassDetailsScreen({
  studentId,
  passId,
  canWrite,
}: StudentGatePassDetailsScreenProps) {
  const passQ = useMyGatePass(studentId, passId);
  const pass = passQ.data ?? null;
  const approvalsQ = useGatePassApprovals(pass?.id, pass?.status === "REJECTED");

  // The top bar shows the visible title and back button; keep an h1 for the
  // document outline.
  const header = <h1 className="sr-only">Gate Pass Details</h1>;

  if (!isValidPassId(passId) || (passQ.isSuccess && !pass)) {
    return (
      <div className={PAGE_CLASSES}>
        {header}
        <PageMessage
          icon={SearchX}
          title="Gate pass not found"
          description="This pass doesn't exist or isn't one of yours."
          action={
            <Button asChild variant="outline">
              <Link to="/student/gate-pass">Back to gate passes</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (passQ.isError && !pass) {
    return (
      <div className={PAGE_CLASSES}>
        {header}
        <PageMessage
          icon={AlertCircle}
          title="We couldn't load this gate pass."
          action={
            <Button type="button" variant="outline" onClick={() => void passQ.refetch()}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          }
        />
      </div>
    );
  }

  if (!pass) {
    return (
      <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)} aria-busy="true">
        {header}
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-24 w-full rounded-3xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
        <div className={parentColumnClasses.side}>
          <Skeleton className="h-56 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  const meta = gatePassStatusMeta(pass.status);

  return (
    // Desktop (`lg`): status banner + details in the main column; timeline, QR
    // and cancel in the side column. Phones keep the same top-to-bottom order
    // (main column first, then side), so no `order-*` is needed.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      {header}

      <div className={parentColumnClasses.main}>
        <HeroBanner
          variant="soft"
          tone={meta.tone}
          icon={meta.pillIcon}
          title={meta.heroTitle}
          description={
            // break-words: a rejection reason can hold a long unbroken token, and the
            // text column is narrow on phones once the icon and artwork take their share.
            <span className="break-words">{gatePassStatusDescription(pass, canWrite)}</span>
          }
          artwork={{
            src: gateBanner,
            width: 960,
            height: 404,
            // Narrower than the list banner because the status icon also needs room:
            // 2/5 on phones (the kit's leading-icon width), a third from sm.
            // The 16:9 box crops the asset's left margin and outer bushes so the
            // booth, barrier and gate stay legible at this size. Hidden below 360px,
            // where it would squeeze the text column under ~110px. Known deviation
            // from the mockup: on phones the status copy wraps to 3-5 lines, so the
            // art fills ~40-50% of the card height, not all of it. Inactive states
            // (draft/expired/cancelled, muted tone) show the scene desaturated.
            className: cn(
              "hidden aspect-video w-2/5 object-cover min-[360px]:block sm:w-1/3",
              meta.tone === "muted" && "grayscale",
            ),
          }}
        />

        <GatePassDetailsCard pass={pass} />
      </div>

      <div className={parentColumnClasses.side}>
        <GatePassTimeline
          pass={pass}
          approvals={approvalsQ.isSuccess ? approvalsQ.data : undefined}
        />

        {canWrite && isScannable(pass.status) ? <GatePassQrCard pass={pass} /> : null}

        {canWrite && isCancellable(pass.status) ? <CancelGatePassButton pass={pass} /> : null}
      </div>
    </div>
  );
}

function GatePassDetailsCard({ pass }: { pass: GatePassRow }) {
  const passNumber = pass.pass_number || "Gate pass";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pass.pass_number);
      toast.success("Pass number copied");
    } catch {
      toast.error("Couldn't copy the pass number");
    }
  };

  return (
    <section aria-label="Pass details" className={cn(softCardClasses, "p-5 sm:p-6")}>
      <div className="flex items-center gap-3">
        <h2 className="min-w-0 truncate font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {passNumber}
        </h2>
        {pass.pass_number ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0 rounded-xl text-primary"
            onClick={() => void copy()}
            aria-label="Copy pass number"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <dl className="mt-3 divide-y divide-border">
        <DetailRow icon={MapPin} label="Destination">
          {pass.destination?.trim() || <span className="text-muted-foreground">Not given</span>}
        </DetailRow>
        <DetailRow icon={CalendarDays} label="Out Date & Time">
          {formatLongDateTime(pass.out_at)}
        </DetailRow>
        <DetailRow icon={ArrowRightLeft} label="Expected Back">
          {formatLongDateTime(pass.expected_in_at)}
        </DetailRow>
        <DetailRow icon={FileText} label="Reason">
          {pass.reason}
        </DetailRow>
        {pass.actual_out_at ? (
          <DetailRow icon={LogOut} label="Actual Out">
            {formatLongDateTime(pass.actual_out_at)}
          </DetailRow>
        ) : null}
        {pass.actual_in_at ? (
          <DetailRow icon={LogIn} label="Actual In">
            {formatLongDateTime(pass.actual_in_at)}
          </DetailRow>
        ) : null}
      </dl>
    </section>
  );
}

function DetailRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,7.5rem)_minmax(0,1fr)] items-start gap-x-3 py-3 sm:grid-cols-[auto_10rem_minmax(0,1fr)]">
      <Icon className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" />
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function CancelGatePassButton({ pass }: { pass: GatePassRow }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const cancelMut = useMutation({
    mutationFn: async (): Promise<GatePassRow> => {
      // RLS gp_student_cancel + fn_gate_passes_guard_self_update let a student
      // only move their own pass to CANCELLED. The status filter guards against
      // a pass that moved on (e.g. scanned out) since the page loaded.
      const { data, error } = await supabase
        .from("gate_passes")
        .update({ status: "CANCELLED" })
        .eq("id", pass.id)
        .in("status", [...CANCELLABLE_STATUSES])
        .select("*");
      if (error) throw error;
      const updated = data?.[0];
      if (!updated) {
        throw new Error("This pass can no longer be cancelled. Refresh to see its latest status.");
      }
      return updated;
    },
    onSuccess: (updated) => {
      toast.success("Gate pass cancelled");
      setOpen(false);
      // Write the cancelled row first so the QR card and Cancel button unmount
      // in this render. Only then drop the cached QR: a still-mounted QR
      // observer would otherwise rebuild the query and re-issue a token for a
      // pass that is now CANCELLED (which the server rejects).
      qc.setQueryData<GatePassRow | null>(["my-passes", "detail", pass.id], updated);
      qc.removeQueries({ queryKey: ["gate-pass-qr", pass.id] });
      void qc.invalidateQueries({ queryKey: ["my-passes"] });
    },
    onError: (e) => {
      toast.error(getErrorMessage(e, "Could not cancel the request"));
      void qc.invalidateQueries({ queryKey: ["my-passes"] });
    },
  });

  return (
    <AlertDialog open={open} onOpenChange={(next) => !cancelMut.isPending && setOpen(next)}>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full rounded-2xl border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        <CircleX className="h-5 w-5" aria-hidden="true" />
        Cancel Request
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this gate pass?</AlertDialogTitle>
          <AlertDialogDescription>
            {pass.status === "APPROVED"
              ? "Your approved pass and its QR will stop working. You'll need a new request to go out."
              : "The warden will no longer see this request. You can create a new one at any time."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancelMut.isPending}>Keep request</AlertDialogCancel>
          <AlertDialogAction
            // AlertDialogAction always starts from the default variant; merging the
            // destructive variant swaps the colours, hover:shadow-sm drops the teal
            // hover ring, and --glow-tone retints the leftover shadow-tone-glow.
            className={cn(
              buttonVariants({ variant: "destructive" }),
              "hover:shadow-sm [--glow-tone:var(--destructive)]",
            )}
            disabled={cancelMut.isPending}
            onClick={(e) => {
              e.preventDefault();
              cancelMut.mutate();
            }}
          >
            {cancelMut.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : null}
            Cancel request
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PageMessage({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div
      className={cn(
        softCardClasses,
        "flex flex-col items-center gap-3 p-8 text-center text-sm text-muted-foreground",
      )}
    >
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-medium text-foreground">{title}</p>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}
