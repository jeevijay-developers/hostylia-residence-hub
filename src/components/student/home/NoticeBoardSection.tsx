import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Bell, BellOff, ChevronRight, CircleAlert, RotateCw } from "lucide-react";

import { IconTile, SectionTitle, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTenantNotices } from "@/lib/notifications";
import { cn } from "@/lib/utils";

/**
 * Home "Notice board": the latest student-audience notices as rounded rows.
 * Only mounted once KYC is verified (notice content is KYC-gated), so the
 * caller decides visibility; the query and audience filter are unchanged.
 */
export function NoticeBoardSection({
  tenantId,
  propertyId,
}: {
  tenantId: string | null;
  propertyId: string | null;
}) {
  const noticesQ = useTenantNotices(tenantId, propertyId);
  const notices = (noticesQ.data ?? []).filter(
    (n) => n.audience_type === "ALL" || n.audience_type === "STUDENTS",
  );

  let content: ReactNode;
  if (noticesQ.isLoading) {
    content = (
      <div className="space-y-3" aria-busy="true">
        {[0, 1].map((i) => (
          <div key={i} className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
            <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (noticesQ.isError) {
    content = (
      <div
        role="alert"
        className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4 text-sm")}
      >
        <IconTile icon={CircleAlert} tone="danger" shape="circle" />
        <span className="min-w-0 flex-1 text-muted-foreground">
          Couldn&apos;t load notices right now.
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => void noticesQ.refetch()}>
          <RotateCw className="h-4 w-4" aria-hidden="true" /> Retry
        </Button>
      </div>
    );
  } else if (notices.length === 0) {
    content = (
      <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
        <IconTile icon={BellOff} tone="muted" shape="circle" />
        <p className="text-sm text-muted-foreground">No notices posted yet.</p>
      </div>
    );
  } else {
    content = (
      <ul className="space-y-3">
        {notices.slice(0, 4).map((n) => (
          <li key={n.id}>
            <Link
              to="/student/notices"
              className={cn(
                softCardClasses,
                "flex items-center gap-3 p-4 transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              <IconTile icon={Bell} tone="primary" shape="circle" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold text-foreground">
                  {n.title}
                </span>
                <span className="block truncate text-sm text-muted-foreground">{n.body}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="notice-board-heading" className="space-y-3">
      <SectionTitle
        id="notice-board-heading"
        title="Notice board"
        action={{ label: "See all", to: "/student/notices" }}
      />
      {content}
    </section>
  );
}
