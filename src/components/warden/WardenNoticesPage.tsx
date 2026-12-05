import type { ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Info, ShieldOff } from "lucide-react";

import { AccountantScreen } from "@/components/accountant/ui/AccountantScreen";
import { NoticesWorkspace } from "@/components/hostel/notices/NoticesWorkspace";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { WardenDesktopStateCard } from "@/components/warden/finance/WardenDesktopStateCard";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { accountantNoticesPermissions, wardenNoticesPermissions } from "@/lib/notices-access";
import {
  useAccountantPermissions,
  useMyStaffProperty,
  useWardenPermissions,
} from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";

/**
 * /warden/notices and /accountant/notices (both routes render this): the same notices workspace Admin
 * uses (NoticesWorkspace, shared — not duplicated) for the staff member's own assigned property, with
 * actions gated by their real permissions — wardenNoticesPermissions over the Warden's resolver,
 * accountantNoticesPermissions over the Accountant's (see notices-access.ts).
 *
 * Desktop (lg+) only: the Warden screen is full width, and the loading / no-property / denied states
 * use the reference module-card style (both areas, as they share this component); phones keep the
 * student-kit states untouched.
 */
export function WardenNoticesPage() {
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  return <StaffNoticesWorkspace area={isAccountantView ? "accountant" : "warden"} />;
}

/**
 * Screen frame: the standard staff screen column for both areas — WardenScreen for the Warden, the
 * identical AccountantScreen for the Accountant (both top bars show the title; `title` adds the
 * sr-only <h1> only for states where the workspace's own header isn't rendered).
 */
function Frame({
  area,
  title,
  children,
}: {
  area: "warden" | "accountant";
  title?: string;
  children: ReactNode;
}) {
  // Warden: full shell width at desktop ("wide", like Allocations / Attendance / Complaints) — the
  // default 1152px cap only ever applied above ~1200px viewports, so phones / tablets are unchanged.
  if (area === "warden")
    return (
      <WardenScreen title={title} width="wide">
        {children}
      </WardenScreen>
    );
  return <AccountantScreen title={title}>{children}</AccountantScreen>;
}

function InfoNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 rounded-2xl border border-info/20 bg-info/5 p-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** A Warden's or Accountant's notices: the shared workspace for their one assigned property. */
function StaffNoticesWorkspace({ area }: { area: "warden" | "accountant" }) {
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const userId = roleQ.data?.userId ?? null;
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  // Each resolver only queries for its own role, so just the matching one runs.
  const warden = useWardenPermissions();
  const accountant = useAccountantPermissions();
  const { can, blockId, isLoading: permsLoading } = area === "accountant" ? accountant : warden;

  const propertyRowQ = useQuery({
    queryKey: ["warden-own-property-row", propertyId, "with-status"],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name, slug, status")
        .eq("id", propertyId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your property. Please try again.");
      return data;
    },
  });

  const isLoading =
    roleQ.isLoading ||
    permsLoading ||
    (!!userId && propQ.isLoading) ||
    (!!propertyId && propertyRowQ.isLoading);

  if (isLoading) {
    return (
      <Frame area={area} title="Notices">
        <div className="space-y-5" aria-busy="true" aria-label="Loading notices">
          {/* lg+: mirrors the loaded layout — right-aligned actions row, the workspace's KPI
              grid (2-up until xl) and a module card with its header row. */}
          <Skeleton className="h-10 w-48 rounded-xl lg:ml-auto" />
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          {/* One wrapper, so the phone skeleton stays the stack's last child (no extra margin). */}
          <div>
            <Skeleton className="h-96 rounded-2xl lg:hidden" />
            <Card className="hidden rounded-2xl border-border/80 shadow-card-ambient lg:block">
              <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
                <Skeleton className="h-10 w-10 rounded-xl" />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-64" />
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full rounded-lg" />
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      </Frame>
    );
  }

  const isError = roleQ.isError || propQ.isError || propertyRowQ.isError;
  if (isError) {
    return (
      <Frame area={area} title="Notices">
        <WardenErrorState
          title="We couldn't load your property"
          onRetry={() => {
            if (roleQ.isError) void roleQ.refetch();
            if (propQ.isError) void propQ.refetch();
            if (propertyRowQ.isError) void propertyRowQ.refetch();
          }}
          isRetrying={roleQ.isFetching || propQ.isFetching || propertyRowQ.isFetching}
        />
      </Frame>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!tenantId || !property) {
    return (
      <Frame area={area} title="Notices">
        <div>
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-3 p-8 text-center lg:hidden",
            )}
          >
            <IconTile icon={Building2} tone="muted" shape="circle" />
            <p className="text-sm text-foreground">
              No property is assigned to your account yet — contact your Hostel Admin.
            </p>
          </div>
          <WardenDesktopStateCard
            icon={Building2}
            title="No property assigned"
            description="No property is assigned to your account yet — contact your Hostel Admin."
          />
        </div>
      </Frame>
    );
  }

  const permissions =
    area === "accountant"
      ? accountantNoticesPermissions(can, { blockId })
      : wardenNoticesPermissions(can, { blockId });
  if (!permissions.canView) {
    return (
      <Frame area={area} title="Notices">
        <div>
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-3 p-8 text-center lg:hidden",
            )}
            role="alert"
          >
            <IconTile icon={ShieldOff} tone="danger" shape="circle" />
            <p className="text-sm text-foreground">
              You don&apos;t have permission to manage notices. Ask your Hostel Admin for access.
            </p>
          </div>
          <WardenDesktopStateCard
            icon={ShieldOff}
            tone="danger"
            isAlert
            title="No access to Notices"
            description="You don't have permission to manage notices. Ask your Hostel Admin for access."
          />
        </div>
      </Frame>
    );
  }

  return (
    // No `title`: NoticesWorkspace's header (showTitle) renders the screen's <h1>.
    <Frame area={area}>
      {!permissions.canCreate ? (
        <InfoNote>
          Your assignment is limited to one block, so you can read published notices but not send
          them. Ask your Hostel Admin for a property-wide assignment to send notices.
        </InfoNote>
      ) : null}
      {area === "accountant" && permissions.canCreate ? (
        <InfoNote>
          Your notices are delivered in-app. SMS, WhatsApp and Email can only be sent by Hostel
          Admins and Wardens.
        </InfoNote>
      ) : null}
      <NoticesWorkspace
        // Remount per property so search, filters, pages and open dialogs never leak across.
        key={property.id}
        tenantId={tenantId}
        propertyId={property.id}
        area={area}
        permissions={permissions}
        currentUserId={userId}
        showTitle
      />
    </Frame>
  );
}
