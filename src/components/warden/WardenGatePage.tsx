import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useRouterState, useSearch } from "@tanstack/react-router";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  DoorOpen,
  LogIn,
  LogOut,
  QrCode,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";

import { OverdueOutPassAlerts } from "@/components/attendance/OverdueOutPassAlerts";
import { NoPropertyState } from "@/components/warden/attendance/StaffScreenStates";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import {
  APPROVAL_FILTER_STATUSES,
  ApprovalDetailsDialog,
  GateApprovalsTab,
  GateFeedTab,
  GateKpiStrip,
  GateScanTab,
  GateRejectReasonDialog,
  GateVisitorsTab,
  NO_PERMISSION,
  RegisterVisitorDialog,
  VisitorDetailsDialog,
  todayStr,
  roomOf,
  type ApprovalFilter,
  type FeedEvent,
  type FeedFilter,
  type GateKpi,
  type PassWithStudent,
  type VisitorView,
  type VisitorWithRelations,
} from "@/components/warden/gate";
import { supabase } from "@/integrations/supabase/client";
import { hasBackendCapability } from "@/lib/backend-capabilities";
import { useResolvedRole } from "@/lib/user-role";
import { useMyStaffProperty, useStaffPermissions } from "@/lib/staff-scope";
import {
  isGateEventAuthorized,
  pickGateTab,
  resolveGateAccess,
  type GateTab,
} from "@/lib/gate-access";
import { useGatePasses, useGateEventsFeed, useVisitors } from "@/lib/ops";
import {
  decideGatePass,
  scanGatePass,
  scanGatePassByCode,
  checkVisitor,
  createVisitor,
} from "@/lib/operations.functions";
import { cn, getErrorMessage } from "@/lib/utils";
import { gateSearchSchema } from "@/schemas/staff-search";

const TAB_META: Record<GateTab, { label: string; icon: LucideIcon }> = {
  approvals: { label: "Approvals", icon: DoorOpen },
  scan: { label: "Scan", icon: QrCode },
  visitors: { label: "Visitors", icon: Users },
  feed: { label: "Live feed", icon: Activity },
};

/** A Hostel Admin may use every gate feature of the properties they administer (RLS re-checks). */
const ADMIN_GATE_ACCESS = resolveGateAccess(() => true);

export interface WardenGatePageProps {
  /**
   * Admin mode (/admin/gate, owner decision D-ADMIN-GATE): the property comes from the admin's
   * property switcher instead of the staff assignment, every gate feature is available, and
   * decisions are recorded as HOSTEL_ADMIN. Omitted on /warden/gate and /accountant/gate.
   */
  adminPropertyId?: string;
}

/**
 * /warden/gate, /accountant/gate and /admin/gate: gate-pass approvals, QR scanning, visitors
 * and the live entry / exit feed for the staff member's assigned property (or, for an admin,
 * the property picked in the switcher).
 *
 * Every tab, KPI, query and action is gated by resolveGateAccess over the
 * effective permission resolver (UI only — RLS and the server functions re-check
 * every read and write). Presentation lives in src/components/warden/gate/*;
 * this file keeps the data, permission and mutation wiring.
 *
 * `?passId=` (from a gate notification) opens that pass's approval details once it has loaded.
 */
export function WardenGatePage({ adminPropertyId }: WardenGatePageProps = {}) {
  const isAdminView = adminPropertyId !== undefined;
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  const role = useResolvedRole();
  // The Accountant's property lookup is tenant-scoped like their other ops screens. The Warden's
  // call is left exactly as it was (same query key and result) so /warden/gate is unchanged.
  // An admin never looks up a staff assignment (no user id = the query stays disabled).
  const propQ = useMyStaffProperty(
    isAdminView ? null : role.data?.userId,
    undefined,
    isAccountantView ? (role.data?.tenantId ?? null) : undefined,
  );
  const propertyId = isAdminView ? adminPropertyId : (propQ.data ?? null);
  // Effective Warden / Accountant permissions (same resolver as the sidebar and RLS mirror).
  // Until they have loaded nothing is authorised, so no tab, card or query can flash.
  const perms = useStaffPermissions();
  const isPermsLoading = !isAdminView && perms.isLoading;
  const access = isAdminView ? ADMIN_GATE_ACCESS : resolveGateAccess(perms.can, !perms.isLoading);
  // An unauthorised data source gets a null property, which disables its query (and realtime
  // channel) entirely — nothing is fetched that RLS would reject or that must stay hidden.
  const passesPropertyId = access.passes ? propertyId : null;
  const pending = useGatePasses(passesPropertyId, ["PENDING_WARDEN", "PENDING_PARENT"]);
  const active = useGatePasses(access.scan ? propertyId : null, ["APPROVED", "ACTIVE"]);
  const events = useGateEventsFeed(access.feed ? propertyId : null);
  const visitors = useVisitors(access.visitors ? propertyId : null);
  const qc = useQueryClient();
  // Pick up a permission change made by an Admin while this page stays open.
  useEffect(() => {
    const id = window.setInterval(() => {
      void qc.invalidateQueries({ queryKey: ["my-warden-permissions"] });
      void qc.invalidateQueries({ queryKey: ["my-accountant-permissions"] });
    }, 60_000);
    return () => window.clearInterval(id);
  }, [qc]);
  const decide = useServerFn(decideGatePass);
  const scan = useServerFn(scanGatePass);
  const scanByCode = useServerFn(scanGatePassByCode);
  const chkVis = useServerFn(checkVisitor);
  const createVis = useServerFn(createVisitor);
  const today = todayStr();

  const { view: initialView, passId: linkedPassId } = useSearch({ strict: false }) as z.infer<
    typeof gateSearchSchema
  >;
  const [tab, setTab] = useState(initialView === "visitors-today" ? "visitors" : "approvals");
  const [approvalFilter, setApprovalFilter] = useState<ApprovalFilter>("PENDING");
  const filteredApprovals = useGatePasses(
    passesPropertyId,
    APPROVAL_FILTER_STATUSES[approvalFilter],
  );
  const [approvalSearch, setApprovalSearch] = useState("");
  const [visitorSearch, setVisitorSearch] = useState("");
  const [feedSearch, setFeedSearch] = useState("");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  // Set only when the feed is opened from the "Today's Entries"/"Today's
  // Exits" KPI cards, so those scope strictly to today without changing the
  // Entry/Exit/Alerts filters' existing all-time behavior.
  const [feedTodayOnly, setFeedTodayOnly] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  // Rejecting asks for a reason first (fn_decide_gate_pass requires one; the student sees it).
  const [rejectPass, setRejectPass] = useState<PassWithStudent | null>(null);

  const decideMut = useMutation({
    mutationFn: async (v: {
      pass_id: string;
      decision: "APPROVED" | "REJECTED";
      reason?: string;
    }) => {
      if (!access.decidePasses) throw new Error(NO_PERMISSION);
      return decide({
        data: {
          pass_id: v.pass_id,
          role: isAdminView ? "HOSTEL_ADMIN" : "WARDEN",
          decision: v.decision,
          reason: v.reason,
        },
      });
    },
    onSuccess: (_data, v) => {
      if (v.decision === "REJECTED") setRejectPass(null);
      toast.success(v.decision === "APPROVED" ? "Gate pass approved" : "Gate pass rejected");
      qc.invalidateQueries({ queryKey: ["gate-passes"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Couldn't update the gate pass.")),
  });

  const [passIdInput, setPassIdInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [scanDirection, setScanDirection] = useState<"IN" | "OUT">("OUT");
  const scanMut = useMutation({
    mutationFn: async (v: { pass_id: string; token: string; direction: "IN" | "OUT" }) => {
      if (!access.scan) throw new Error(NO_PERMISSION);
      return scan({ data: v });
    },
    onSuccess: (_data, v) => {
      toast.success(v.direction === "OUT" ? "Checked out at the gate" : "Checked in at the gate");
      setTokenInput("");
      qc.invalidateQueries({ queryKey: ["gate-events"] });
      qc.invalidateQueries({ queryKey: ["gate-passes"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Couldn't record the scan.")),
  });

  // GPM1 (migration 20261209090300): manual entry by pass number + the manual code shown on the
  // student's pass. Until it is live (or if the capability can't be read) the Pass ID + token form
  // stays. The camera QR flow is the same either way.
  const manualCodeCapability = useQuery({
    queryKey: ["backend-capability", "GPM1"],
    staleTime: 5 * 60_000,
    queryFn: () => hasBackendCapability(supabase, "GPM1"),
  });
  const isManualCodeEnabled = manualCodeCapability.data === true;
  const [passNumberInput, setPassNumberInput] = useState("");
  const [manualCodeInput, setManualCodeInput] = useState("");
  const codeScanMut = useMutation({
    mutationFn: async (v: { pass_number: string; code: string; direction: "IN" | "OUT" }) => {
      if (!access.scan) throw new Error(NO_PERMISSION);
      return scanByCode({ data: v });
    },
    onSuccess: (res, v) => {
      const action = v.direction === "OUT" ? "checked out" : "checked in";
      const late = v.direction === "IN" && res.is_late ? " (late return)" : "";
      toast.success(
        res.student_name
          ? `${res.student_name} ${action} at the gate${late}`
          : `${v.direction === "OUT" ? "Checked out" : "Checked in"} at the gate${late}`,
      );
      setManualCodeInput("");
      setPassNumberInput("");
      qc.invalidateQueries({ queryKey: ["gate-events"] });
      qc.invalidateQueries({ queryKey: ["gate-passes"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Couldn't record the scan.")),
  });

  const visMut = useMutation({
    mutationFn: async (v: { visitor_id: string; direction: "IN" | "OUT" }) => {
      if (!access.checkVisitors) throw new Error(NO_PERMISSION);
      return chkVis({ data: v });
    },
    onSuccess: (_data, v) => {
      toast.success(v.direction === "IN" ? "Visitor checked in" : "Visitor checked out");
      qc.invalidateQueries({ queryKey: ["visitors"] });
      qc.invalidateQueries({ queryKey: ["gate-events"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Couldn't record the visitor.")),
  });

  const allVisitors = useMemo(
    () => (visitors.data as VisitorWithRelations[] | undefined) ?? [],
    [visitors.data],
  );
  const visitorsToday = useMemo(
    () => allVisitors.filter((v) => v.expected_at?.slice(0, 10) === today),
    [allVisitors, today],
  );
  // KPI card: a visitor counts as "today" whether they were scheduled for
  // today, walked in unscheduled and were registered today (expected_at is
  // optional — see RegisterVisitorDialog — so a same-day walk-in has no
  // expected_at at all), or checked in today. Rejected/cancelled entries
  // aren't a "valid" visitor. Kept separate from `visitorsToday` above, which
  // drives the "Expected today" filter and must stay strictly expected-at-based.
  const validVisitorsToday = useMemo(
    () =>
      allVisitors.filter((v) => {
        if (v.status === "REJECTED" || v.status === "CANCELLED") return false;
        return (
          v.expected_at?.slice(0, 10) === today ||
          v.checked_in_at?.slice(0, 10) === today ||
          v.created_at?.slice(0, 10) === today
        );
      }),
    [allVisitors, today],
  );
  const visitorsInside = useMemo(
    () => allVisitors.filter((v) => v.status === "CHECKED_IN"),
    [allVisitors],
  );
  // Gate Pass and Visitor events are authorised independently (see gate-access.ts); everything
  // below — counts and the Live Feed — only ever sees the types this staff member may read.
  const authorizedEvents = useMemo(
    () => ((events.data as FeedEvent[]) ?? []).filter((e) => isGateEventAuthorized(access, e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events.data, access.feedPassEvents, access.feedVisitorEvents],
  );
  const entriesToday = useMemo(
    () =>
      authorizedEvents.filter((e) => e.direction === "IN" && e.event_at.slice(0, 10) === today)
        .length,
    [authorizedEvents, today],
  );
  const exitsToday = useMemo(
    () =>
      authorizedEvents.filter((e) => e.direction === "OUT" && e.event_at.slice(0, 10) === today)
        .length,
    [authorizedEvents, today],
  );

  const [detailsPass, setDetailsPass] = useState<PassWithStudent | null>(null);
  // A notification deep link (?passId=) opens that pass once the pending list has loaded, once per
  // id. A pass that was decided meanwhile is no longer pending: say so instead of failing silently.
  const openedPassIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedPassId || openedPassIdRef.current === linkedPassId) return;
    if (!access.passes || !pending.isSuccess) return;
    openedPassIdRef.current = linkedPassId;
    const match = ((pending.data as PassWithStudent[] | undefined) ?? []).find(
      (p) => p.id === linkedPassId,
    );
    if (match) {
      setTab("approvals");
      setDetailsPass(match);
    } else {
      toast.info("That gate pass has already been decided or withdrawn.");
    }
  }, [linkedPassId, access.passes, pending.isSuccess, pending.data]);
  const [detailsVisitor, setDetailsVisitor] = useState<VisitorWithRelations | null>(null);
  const [visitorView, setVisitorView] = useState<VisitorView>("all");
  // Set only when the visitors tab is opened from the "Visitors Today" KPI
  // card, so the "All" view scopes to today without changing the All/Expected
  // today/Inside/Checked out filters' own existing behavior.
  const [visitorTodayOnly, setVisitorTodayOnly] = useState(initialView === "visitors-today");
  const visitorsCheckedOut = useMemo(
    () => allVisitors.filter((v) => v.status === "CHECKED_OUT"),
    [allVisitors],
  );
  const visitorViewList: VisitorWithRelations[] = useMemo(
    () =>
      visitorView === "expected"
        ? visitorsToday
        : visitorView === "inside"
          ? visitorsInside
          : visitorView === "checked_out"
            ? visitorsCheckedOut
            : visitorTodayOnly
              ? validVisitorsToday
              : allVisitors,
    [
      visitorView,
      visitorsToday,
      visitorsInside,
      visitorsCheckedOut,
      visitorTodayOnly,
      validVisitorsToday,
      allVisitors,
    ],
  );
  const visibleVisitors = useMemo(() => {
    const q = visitorSearch.trim().toLowerCase();
    if (!q) return visitorViewList;
    return visitorViewList.filter((v) => {
      const room = roomOf(v.students?.allocations)?.toLowerCase() ?? "";
      return (
        v.name.toLowerCase().includes(q) ||
        (v.students?.full_name ?? "").toLowerCase().includes(q) ||
        room.includes(q) ||
        v.phone.toLowerCase().includes(q)
      );
    });
  }, [visitorViewList, visitorSearch]);

  const approvalsList = useMemo(() => {
    const q = approvalSearch.trim().toLowerCase();
    const list = (filteredApprovals.data as PassWithStudent[]) ?? [];
    if (!q) return list;
    return list.filter((p) => {
      const room = roomOf(p.students?.allocations)?.toLowerCase() ?? "";
      return (p.students?.full_name ?? "").toLowerCase().includes(q) || room.includes(q);
    });
  }, [filteredApprovals.data, approvalSearch]);

  const feedList = useMemo(() => {
    let list = authorizedEvents;
    if (feedFilter === "entry") list = list.filter((e) => e.direction === "IN");
    else if (feedFilter === "exit") list = list.filter((e) => e.direction === "OUT");
    else if (feedFilter === "alerts") list = list.filter((e) => e.is_late);
    if (feedTodayOnly) list = list.filter((e) => e.event_at.slice(0, 10) === today);
    const q = feedSearch.trim().toLowerCase();
    if (q)
      list = list.filter((e) =>
        (e.students?.full_name ?? e.visitors?.name ?? "").toLowerCase().includes(q),
      );
    return list;
  }, [authorizedEvents, feedFilter, feedTodayOnly, today, feedSearch]);

  const currentlyOut = useMemo(
    () => ((active.data as PassWithStudent[]) ?? []).filter((p) => p.status === "ACTIVE"),
    [active.data],
  );

  // A selected tab can never outlive its permission: fall back to the first authorised one.
  const activeTab = pickGateTab(access, tab);
  useEffect(() => {
    if (activeTab && activeTab !== tab) setTab(activeTab);
  }, [activeTab, tab]);

  // Accountant only (the Warden screen is unchanged): wait for the role and property before
  // showing anything, so the KPIs never read as a definite 0 and "Register visitor" never opens
  // without a property; a failed lookup gets retry, a missing assignment gets its own state.
  const isPropertyLoading =
    isAccountantView && (role.isLoading || (!!role.data?.userId && propQ.isLoading));
  if (isPermsLoading || isPropertyLoading) {
    return (
      <WardenScreen title="Gate" width="wide">
        <div aria-busy="true" aria-label="Loading gate" className="space-y-4">
          {/* pt-2 on phones matches GateKpiStrip's gap under the floating header. */}
          <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 sm:pt-0 lg:gap-4 2xl:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton
                key={i}
                className={cn("h-28 rounded-2xl lg:h-24", i >= 2 && "max-sm:hidden")}
              />
            ))}
          </div>
          <Skeleton className="h-12 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }
  if (isAccountantView && (role.isError || propQ.isError)) {
    return (
      <WardenScreen title="Gate" width="wide">
        <WardenErrorState
          title="Couldn't load your property"
          onRetry={() => {
            if (role.isError) void role.refetch();
            if (propQ.isError) void propQ.refetch();
          }}
          isRetrying={role.isFetching || propQ.isFetching}
        />
      </WardenScreen>
    );
  }
  // Neither Gate Pass nor Visitors is authorised (also fires if it is revoked while open).
  if (!access.any) return <Navigate to="/403" />;
  if (isAccountantView && !propertyId) {
    return (
      <WardenScreen title="Gate" width="wide">
        <NoPropertyState />
      </WardenScreen>
    );
  }

  const kpis: GateKpi[] = [];
  if (access.passes)
    kpis.push({
      key: "pending",
      icon: DoorOpen,
      tone: "warning",
      label: "Pending approvals",
      // Only someone who can approve / reject is asked to act. The Warden's caption is unchanged.
      caption:
        access.decidePasses || !isAccountantView ? "Needs your action" : "Awaiting a decision",
      value: pending.data?.length ?? 0,
      isLoading: pending.isLoading,
      onSelect: () => {
        setApprovalFilter("PENDING");
        setTab("approvals");
      },
    });
  if (access.visitors) {
    kpis.push({
      key: "visitors-today",
      icon: UserPlus,
      tone: "info",
      label: "Visitors today",
      caption: "New visitors",
      value: validVisitorsToday.length,
      isLoading: visitors.isLoading,
      onSelect: () => {
        setVisitorView("all");
        setVisitorTodayOnly(true);
        setTab("visitors");
      },
    });
    kpis.push({
      key: "inside",
      icon: Users,
      tone: "success",
      label: "Visitors inside",
      caption: "On campus now",
      value: visitorsInside.length,
      isLoading: visitors.isLoading,
      onSelect: () => {
        setVisitorView("inside");
        setTab("visitors");
      },
    });
  }
  if (access.feed) {
    kpis.push({
      key: "entries",
      icon: LogIn,
      tone: "primary",
      label: "Entries today",
      caption: "Total entries",
      value: entriesToday,
      isLoading: events.isLoading,
      onSelect: () => {
        setFeedFilter("entry");
        setFeedTodayOnly(true);
        setTab("feed");
      },
    });
    kpis.push({
      key: "exits",
      icon: LogOut,
      tone: "violet",
      label: "Exits today",
      caption: "Total exits",
      value: exitsToday,
      isLoading: events.isLoading,
      onSelect: () => {
        setFeedFilter("exit");
        setFeedTodayOnly(true);
        setTab("feed");
      },
    });
  }

  const pendingCount = pending.isLoading || pending.error ? null : (pending.data?.length ?? 0);

  return (
    <WardenScreen title="Gate" width="wide">
      <GateKpiStrip items={kpis} />

      {access.passes && access.events && <OverdueOutPassAlerts propertyId={propertyId} />}

      <Tabs value={activeTab ?? undefined} onValueChange={setTab} className="space-y-4">
        {/* Below lg: the sticky pill bar (unchanged). lg+: a static card holding an
            admin-style shadcn TabsList (the inner group is display:contents below lg, so
            the phone triggers still lay out directly in the bar). */}
        <TabsList
          aria-label="Gate sections"
          className="sticky top-16 z-10 flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-2xl border border-border/70 bg-card p-1 shadow-card-ambient [scrollbar-width:none] lg:static lg:z-auto lg:border-border/80 lg:p-3 [&::-webkit-scrollbar]:hidden"
        >
          <div className="contents lg:inline-flex lg:h-auto lg:items-center lg:gap-1 lg:rounded-xl lg:bg-muted lg:p-1">
            {access.tabs.map((t) => {
              const meta = TAB_META[t];
              const Icon = meta.icon;
              const count = t === "approvals" ? pendingCount : null;
              return (
                <TabsTrigger
                  key={t}
                  value={t}
                  className="relative min-h-12 min-w-[4.5rem] flex-1 flex-col gap-0.5 rounded-xl px-2 py-1.5 text-xs font-medium text-muted-foreground shadow-none hover:text-foreground focus-visible:ring-inset focus-visible:ring-offset-0 data-[state=active]:bg-primary/10 data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-none sm:min-h-10 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm lg:min-h-9 lg:min-w-0 lg:flex-none lg:gap-1.5 lg:rounded-lg lg:px-3.5 lg:py-1.5 lg:data-[state=active]:bg-background lg:data-[state=active]:shadow-sm"
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{meta.label}</span>
                  {count ? (
                    <span className="absolute right-1.5 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 text-[10px] font-bold leading-none text-warning-foreground tabular-nums sm:static sm:h-5 sm:min-w-5 sm:text-xs">
                      {count > 99 ? "99+" : count.toLocaleString("en-IN")}
                      <span className="sr-only"> pending</span>
                    </span>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </div>
        </TabsList>

        {access.passes && (
          <TabsContent value="approvals" className="mt-0">
            <GateApprovalsTab
              filter={approvalFilter}
              onFilterChange={setApprovalFilter}
              search={approvalSearch}
              onSearchChange={setApprovalSearch}
              pendingCount={pendingCount}
              list={approvalsList}
              isLoading={filteredApprovals.isLoading}
              error={filteredApprovals.error}
              isRefetching={filteredApprovals.isFetching}
              onRetry={() => void filteredApprovals.refetch()}
              canDecide={approvalFilter === "PENDING" && access.decidePasses}
              deciding={
                decideMut.isPending && decideMut.variables
                  ? {
                      passId: decideMut.variables.pass_id,
                      decision: decideMut.variables.decision,
                    }
                  : null
              }
              onDecide={(p, decision) =>
                decision === "REJECTED"
                  ? setRejectPass(p)
                  : decideMut.mutate({ pass_id: p.id, decision })
              }
              onOpenDetails={setDetailsPass}
            />
          </TabsContent>
        )}

        {access.scan && (
          <TabsContent value="scan" className="mt-0">
            <GateScanTab
              direction={scanDirection}
              onDirectionChange={setScanDirection}
              onDetected={async ({ pass_id, token }) => {
                await scanMut.mutateAsync({ pass_id, token, direction: scanDirection });
              }}
              passId={passIdInput}
              onPassIdChange={setPassIdInput}
              token={tokenInput}
              onTokenChange={setTokenInput}
              onManualScan={(direction) =>
                scanMut.mutate({ pass_id: passIdInput, token: tokenInput, direction })
              }
              isManualCodeEnabled={isManualCodeEnabled}
              passNumber={passNumberInput}
              onPassNumberChange={setPassNumberInput}
              manualCode={manualCodeInput}
              onManualCodeChange={setManualCodeInput}
              onManualCodeScan={(direction) =>
                codeScanMut.mutate({
                  pass_number: passNumberInput,
                  code: manualCodeInput,
                  direction,
                })
              }
              isScanning={scanMut.isPending || codeScanMut.isPending}
              outList={currentlyOut}
              isOutLoading={active.isLoading}
              outError={active.error}
              isOutRefetching={active.isFetching}
              onOutRetry={() => void active.refetch()}
            />
          </TabsContent>
        )}

        {access.visitors && (
          <TabsContent value="visitors" className="mt-0">
            <GateVisitorsTab
              view={visitorView}
              onViewChange={(v) => {
                setVisitorView(v);
                setVisitorTodayOnly(false);
              }}
              isTodayOnly={visitorTodayOnly}
              onClearTodayOnly={() => setVisitorTodayOnly(false)}
              counts={
                visitors.isLoading || visitors.error
                  ? null
                  : {
                      all: allVisitors.length,
                      expected: visitorsToday.length,
                      inside: visitorsInside.length,
                      checked_out: visitorsCheckedOut.length,
                    }
              }
              search={visitorSearch}
              onSearchChange={setVisitorSearch}
              list={visibleVisitors}
              isLoading={visitors.isLoading}
              error={visitors.error}
              isRefetching={visitors.isFetching}
              onRetry={() => void visitors.refetch()}
              canRegister={access.registerVisitor}
              onRegister={() => setRegisterOpen(true)}
              onOpenDetails={setDetailsVisitor}
              onShowAll={() => {
                setVisitorView("all");
                setVisitorTodayOnly(false);
                setVisitorSearch("");
              }}
            />
          </TabsContent>
        )}

        {access.feed && (
          <TabsContent value="feed" className="mt-0">
            <GateFeedTab
              filter={feedFilter}
              onFilterChange={(f) => {
                setFeedFilter(f);
                setFeedTodayOnly(false);
              }}
              isTodayOnly={feedTodayOnly}
              onClearTodayOnly={() => setFeedTodayOnly(false)}
              search={feedSearch}
              onSearchChange={setFeedSearch}
              list={feedList}
              isLoading={events.isLoading}
              error={events.error}
              isRefetching={events.isFetching}
              onRetry={() => void events.refetch()}
              onShowAll={() => {
                setFeedFilter("all");
                setFeedTodayOnly(false);
                setFeedSearch("");
              }}
            />
          </TabsContent>
        )}
      </Tabs>

      {detailsPass && access.passes && (
        <ApprovalDetailsDialog
          pass={detailsPass}
          onOpenChange={(open) => {
            if (!open) setDetailsPass(null);
          }}
        />
      )}

      {rejectPass && access.decidePasses && (
        <GateRejectReasonDialog
          pass={rejectPass}
          isPending={decideMut.isPending}
          onConfirm={(reason) =>
            decideMut.mutate({ pass_id: rejectPass.id, decision: "REJECTED", reason })
          }
          onOpenChange={(open) => {
            if (!open) setRejectPass(null);
          }}
        />
      )}

      {detailsVisitor && access.visitors && (
        <VisitorDetailsDialog
          visitor={detailsVisitor}
          canCheck={access.checkVisitors}
          isPending={visMut.isPending}
          onCheck={(direction) => visMut.mutate({ visitor_id: detailsVisitor.id, direction })}
          onOpenChange={(open) => {
            if (!open) setDetailsVisitor(null);
          }}
        />
      )}

      {registerOpen && access.registerVisitor && (
        <RegisterVisitorDialog
          open={registerOpen}
          onOpenChange={setRegisterOpen}
          propertyId={propertyId}
          createVis={createVis}
        />
      )}
    </WardenScreen>
  );
}
