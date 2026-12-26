import { useState } from "react";
import { AlertTriangle, Bell, BellOff, Check, CheckCheck, Loader2 } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  useMyNotifications,
  dismissAllNotifications,
  dismissNotifications,
  type NotificationRow,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { useResolvedRole, type AppRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

const QUERY_KEY = ["my-notifications"];

/**
 * Gate rows a staff member acts on: wardens always, admins on fallback / opt-in / escalation.
 * GATE_PASS_* rows carry the pass id; LATE_ENTRY may not (a late return without a pass has
 * `gate_pass_id: null`), and still opens the Gate page (mobile parity: Gate feed).
 */
function isStaffGateRow(eventType: string, p: Record<string, unknown>) {
  if (p.audience !== "WARDEN" && p.audience !== "ADMIN") return false;
  return typeof p.gate_pass_id === "string" || eventType === "LATE_ENTRY";
}

/**
 * Where a refund row opens (except deposit clearance, see handleItemClick). Rows carry who they are
 * for (B24): a student's own request, a warden or accountant initiator (Refunds), else admins (Revenue
 * & Collections, admin.finance.pnl.tsx, which has no per-refund route). Rows from before B24 may
 * have no audience: the signed-in role decides, so an accountant never lands on an admin page.
 */
function refundDestination(audience: unknown, role: AppRole | undefined) {
  const who =
    audience === "STUDENT" ||
    audience === "WARDEN" ||
    audience === "ACCOUNTANT" ||
    audience === "ADMIN"
      ? audience
      : role === "STUDENT" || role === "WARDEN" || role === "ACCOUNTANT"
        ? role
        : "ADMIN";
  switch (who) {
    case "STUDENT":
      return "/student/fees" as const;
    case "WARDEN":
      return "/warden/refunds" as const;
    case "ACCOUNTANT":
      return "/accountant/refunds" as const;
    default:
      return "/admin/finance/pnl" as const;
  }
}

/** PAYMENT_RECEIVED (B24): the student's or parent's own payment. */
function isOwnPaymentRow(p: Record<string, unknown>) {
  return typeof p.payment_id === "string" && (p.audience === "STUDENT" || p.audience === "PARENT");
}

/** An online payment staff must check: a double payment, an outside refund, a stay not activated. */
function isPaymentReviewRow(eventType: string, p: Record<string, unknown>) {
  return eventType === "PAYMENT_NEEDS_RECONCILIATION" && typeof p.payment_id === "string";
}

/**
 * Money alerts keep their full text in the bell (other rows are cut to one line). PAYMENT_CAPTURE_ALERT is
 * for super admins and opens nothing: no super-admin page lists single payments.
 */
const MONEY_ALERTS = ["PAYMENT_NEEDS_RECONCILIATION", "PAYMENT_CAPTURE_ALERT"];

/** SUBSCRIPTION_EXPIRING / SUBSCRIPTION_EXPIRED (B24) and GUARDIAN_LINK_REVIEW (B24, D-TAKEOVER). */
function isAdminActionRow(p: Record<string, unknown>) {
  return (
    p.audience === "ADMIN" &&
    (typeof p.subscription_id === "string" || typeof p.review_id === "string")
  );
}

function isClickable(eventType: string, p: Record<string, unknown>) {
  return (
    isStaffGateRow(eventType, p) ||
    isOwnPaymentRow(p) ||
    isPaymentReviewRow(eventType, p) ||
    isAdminActionRow(p) ||
    typeof p.ticket_id === "string" ||
    typeof p.refund_id === "string" ||
    (typeof p.complaint_id === "string" && typeof p.audience === "string")
  );
}

export function NotificationBell({ className }: { className?: string }) {
  // Unread only: reading a notification removes it (see dismissNotifications).
  const { data = [] } = useMyNotifications();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [clearing, setClearing] = useState(false);
  const navigate = useNavigate();
  const roleQ = useResolvedRole();
  const visible = showAll ? data : data.slice(0, 20);

  const onOpenChange = (v: boolean) => {
    setOpen(v);
    if (!v) setShowAll(false);
  };

  /** Drops the rows from the bell at once, then removes them on the server. */
  async function dismiss(ids: string[], all = false) {
    if (!ids.length) return;
    const gone = new Set(ids);
    await qc.cancelQueries({ queryKey: QUERY_KEY });
    qc.setQueryData<NotificationRow[]>(QUERY_KEY, (prev) =>
      (prev ?? []).filter((n) => !gone.has(n.id)),
    );
    try {
      await (all ? dismissAllNotifications(ids) : dismissNotifications(ids));
    } catch {
      toast.error("Couldn't update notifications. Please try again.");
    } finally {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    }
  }

  async function markAll() {
    setClearing(true);
    await dismiss(
      data.map((n) => n.id),
      true,
    );
    setClearing(false);
  }

  function handleItemClick(n: NotificationRow) {
    const p = (n.payload ?? {}) as Record<string, unknown>;
    const ticketId = p.ticket_id;
    const refundId = p.refund_id;
    const complaintId = p.complaint_id;
    if (!isClickable(n.event_type, p)) return;
    // Opening what a notification points to counts as reading it.
    void dismiss([n.id]);
    setOpen(false);
    // Admins pick the property in the switcher and admin pages read the active property: follow
    // an admin row to its property first (mobile parity: push and inbox taps do the same).
    const toAdminPage =
      p.audience === "ADMIN" ||
      (typeof refundId === "string" &&
        refundDestination(p.audience, roleQ.data?.role) === "/admin/finance/pnl");
    if (toAdminPage && n.property_id) {
      usePropertyStore.getState().setActivePropertyId(n.property_id);
    }
    if (typeof complaintId === "string" && typeof p.audience === "string") {
      // Complaint notifications carry the complaint id and who they are for, because the
      // same complaint lives on a different page per role.
      if (p.audience === "WARDEN") navigate({ to: "/warden/complaints", search: { complaintId } });
      else if (p.audience === "STUDENT")
        navigate({ to: "/student/complaints", search: { complaintId } });
      else if (p.audience === "PARENT")
        navigate({ to: "/parent/complaints", search: { complaintId } });
      else navigate({ to: "/admin/complaints", search: { complaintId } });
    } else if (isStaffGateRow(n.event_type, p)) {
      // GATE_PASS_REQUESTED / GATE_PASS_ESCALATED open that pass's approval on the Gate page;
      // LATE_ENTRY (the pass is already closed) just opens the Gate page.
      const passId =
        n.event_type.startsWith("GATE_PASS_") && typeof p.gate_pass_id === "string"
          ? p.gate_pass_id
          : undefined;
      if (p.audience === "WARDEN") {
        navigate({ to: "/warden/gate", search: { passId } });
      } else {
        navigate({ to: "/admin/gate", search: { passId } });
      }
    } else if (typeof ticketId === "string") {
      navigate({ to: "/admin/support/$id", params: { id: ticketId } });
    } else if (typeof refundId === "string") {
      // The page may already be open: show the refund this row is about.
      void qc.invalidateQueries({ queryKey: ["refunds"] });
      if (n.event_type === "REFUND_PENDING_VERIFICATION" && p.audience === "WARDEN") {
        // Deposit clearance is on the Daily Brief: the Refunds page needs the separate `refunds` key.
        navigate({ to: "/warden/daily-brief" });
      } else {
        navigate({ to: refundDestination(p.audience, roleQ.data?.role) });
      }
    } else if (isPaymentReviewRow(n.event_type, p)) {
      void qc.invalidateQueries({ queryKey: ["payments"] });
      navigate({
        to: p.audience === "ACCOUNTANT" ? "/accountant/payments" : "/admin/finance/payments",
      });
    } else if (isOwnPaymentRow(p)) {
      navigate({ to: p.audience === "PARENT" ? "/parent/payments" : "/student/fees" });
    } else if (isAdminActionRow(p)) {
      if (typeof p.subscription_id === "string") {
        navigate({ to: "/admin/settings", search: { tab: "billing" } });
      } else {
        // Parent sign-in reviews are listed and resolved on the admin dashboard.
        navigate({ to: "/admin/dashboard" });
      }
    }
  }

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Notifications${data.length ? ` (${data.length} unread)` : ""}`}
          className={cn("relative min-h-10 min-w-10", className)}
        >
          <Bell className="h-4 w-4" />
          {data.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              {data.length > 9 ? "9+" : data.length}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-[calc(100vw-1.5rem)] max-w-[22rem] overflow-hidden rounded-2xl p-0"
      >
        <TooltipProvider delayDuration={300}>
          <div className="flex items-center justify-between gap-2 border-b border-border py-1.5 pl-4 pr-2">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold text-foreground">Notifications</p>
              {data.length > 0 ? (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
                  {data.length} new
                </span>
              ) : null}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-lg text-muted-foreground hover:text-primary"
                  disabled={data.length === 0 || clearing}
                  onClick={() => void markAll()}
                  aria-label="Mark all as read"
                >
                  {clearing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Mark all as read</TooltipContent>
            </Tooltip>
          </div>

          {/* Compact rows (~56px): about 5–6 fit before the list scrolls. */}
          <div className="max-h-[min(21rem,55vh)] overflow-y-auto overscroll-contain">
            {data.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground">
                  <BellOff className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="text-sm font-medium text-foreground">You&apos;re all caught up</p>
                <p className="text-xs text-muted-foreground">
                  New notifications will show up here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {visible.map((n) => {
                  const p = (n.payload ?? {}) as Record<string, unknown>;
                  const title = String(p.title ?? n.event_type.replaceAll("_", " "));
                  const body = String(p.body ?? p.invoice_number ?? p.complaint_number ?? "");
                  const created = new Date(n.created_at);
                  const isMoneyAlert = MONEY_ALERTS.includes(n.event_type);
                  const content = (
                    <>
                      {isMoneyAlert ? (
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                          aria-hidden="true"
                        />
                      ) : (
                        <span
                          className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        {/* Title and age share one line; the message is one line under it. */}
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                            {title}
                          </span>
                          <time
                            dateTime={n.created_at}
                            title={created.toLocaleString("en-IN")}
                            className="shrink-0 text-[11px] text-muted-foreground"
                          >
                            {formatDistanceToNowStrict(created, { addSuffix: true })}
                          </time>
                        </span>
                        {body ? (
                          <span
                            className={cn(
                              "block text-xs text-muted-foreground",
                              isMoneyAlert ? "break-words" : "truncate",
                            )}
                            title={body}
                          >
                            {body}
                          </span>
                        ) : null}
                      </span>
                    </>
                  );
                  return (
                    <li key={n.id} className="relative">
                      {isClickable(n.event_type, p) ? (
                        <button
                          type="button"
                          onClick={() => handleItemClick(n)}
                          className="flex w-full gap-2.5 py-2 pl-4 pr-11 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="flex gap-2.5 py-2 pl-4 pr-11">{content}</div>
                      )}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => void dismiss([n.id])}
                            aria-label={`Mark "${title}" as read`}
                            className="absolute right-1.5 top-1/2 h-8 w-8 -translate-y-1/2 rounded-lg text-muted-foreground hover:text-primary"
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="left">Mark as read</TooltipContent>
                      </Tooltip>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {!showAll && data.length > visible.length && (
            <div className="border-t border-border px-4 py-1.5">
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="text-xs font-medium text-primary hover:underline"
              >
                View all {data.length} notifications
              </button>
            </div>
          )}
        </TooltipProvider>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
