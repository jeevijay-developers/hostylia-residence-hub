import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, Info, LayoutGrid, List, SquarePlus } from "lucide-react";

import complaintsBanner from "@/assets/illustrations/complaints-banner.webp";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import {
  HeroBanner,
  QuickActionGrid,
  QuickActionTile,
  softCardClasses,
} from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { StudentSelf } from "./create-complaint";
import { NewComplaintCard } from "./home/NewComplaintCard";
import { YourComplaintsSection, type HomeComplaintFilter } from "./home/YourComplaintsSection";
import type { ComplaintWriteAccess } from "./queries";

export interface StudentComplaintsHomeScreenProps {
  student: StudentSelf;
  access: ComplaintWriteAccess;
  /** Category to preselect in the new-complaint form (from the Categories page). */
  categoryId?: string;
  /** True when opened via "Raise complaint" (?new=true): scroll to / focus the form. */
  isComposeRequested: boolean;
}

/** /student/complaints/ — hero, quick actions, the New Complaint form and recent complaints. */
export function StudentComplaintsHomeScreen({
  student,
  access,
  categoryId,
  isComposeRequested,
}: StudentComplaintsHomeScreenProps) {
  const [filter, setFilter] = useState<HomeComplaintFilter>("all");
  const formRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const handledComposeKey = useRef<string | null>(null);
  // Bumped on every "take me to the form" request. NewComplaintCard focuses its
  // Category picker for each new value once the picker can take focus (it is
  // disabled while the categories load), so the focus is never lost to a
  // still-loading form.
  const [focusRequest, setFocusRequest] = useState(0);

  // Permission / KYC still resolving: show a skeleton instead of flashing
  // "view only" or the KYC notice.
  const isAccessPending = access.isLoading;
  const canRaise = access.canEdit;

  const focusForm = useCallback(() => {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFocusRequest((n) => n + 1);
  }, []);

  const scrollToList = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollIntoView({ behavior: "smooth", block: "start" });
    // The submit button was disabled mid-request (focus fell to <body>); land
    // keyboard / screen-reader users on the list that now shows the new row.
    // preventScroll so focusing doesn't cut the smooth scroll short.
    list.focus({ preventScroll: true });
  }, []);

  // ?new=true (optionally with ?category=) -> bring the form into view once it exists.
  // The key is only marked handled inside the frame, so a run whose frame is
  // cancelled (StrictMode's mount/unmount/mount, or access flipping before the
  // frame fires) is retried by the next run instead of being dropped.
  useEffect(() => {
    if (!isComposeRequested || isAccessPending || !canRaise) return;
    const key = categoryId ?? "";
    if (handledComposeKey.current === key) return;
    const frame = requestAnimationFrame(() => {
      handledComposeKey.current = key;
      focusForm();
    });
    return () => cancelAnimationFrame(frame);
  }, [isComposeRequested, isAccessPending, canRaise, categoryId, focusForm]);

  return (
    // Desktop (`lg`): banner + actions in the side column, the new-complaint
    // form and the list in the main column (the parent Complaints split).
    // Phones keep the same order: side column first, then main.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">Complaints</h1>

      <div className={parentColumnClasses.side}>
        <HeroBanner
          variant="soft"
          tone="primary"
          // Soft banners tint the title with the tone; the mockup's is dark text.
          title={<span className="text-foreground">Report an issue</span>}
          description="Facing a problem with your room, facilities or services? Let us know."
          artwork={{
            src: complaintsBanner,
            width: 720,
            height: 501,
            // The art spans y=50..401 of the 501px-tall asset (100px of empty space
            // below the bushes). A 2:1 box shows a 360px-tall window; 30% puts it
            // at y=42..402, so the clipboard clip has a little air and the bushes
            // sit on the card's bottom edge, like the mockup.
            className: "aspect-[2/1] w-1/2 object-cover object-[50%_30%] sm:w-2/5",
          }}
        />

        <QuickActionGrid label="Complaint actions">
          <QuickActionTile
            icon={SquarePlus}
            label="New Complaint"
            // Stays usable while access resolves (the request is honoured once the
            // form mounts); view-only students get the note under the tiles instead
            // of a tooltip, which a disabled tile could never show.
            isActive={canRaise || isAccessPending}
            disabled={!canRaise && !isAccessPending}
            onClick={focusForm}
          />
          <QuickActionTile icon={List} label="My Complaints" to="/student/complaints/my" />
          <QuickActionTile
            icon={LayoutGrid}
            label="Complaint Categories"
            to="/student/complaints/categories"
          />
          <QuickActionTile icon={Info} label="Hostel Help" to="/student/complaints/help" />
        </QuickActionGrid>
      </div>

      <div className={parentColumnClasses.main}>
        <div ref={formRef} className="scroll-mt-4">
          {isAccessPending ? (
            <div className={cn(softCardClasses, "space-y-4 p-5 sm:p-6")} aria-busy="true">
              <span className="sr-only">Loading the complaint form…</span>
              <Skeleton className="h-6 w-40" />
              <div className="grid gap-4 sm:grid-cols-2">
                <Skeleton className="h-11 rounded-xl" />
                <Skeleton className="h-11 rounded-xl" />
              </div>
              <Skeleton className="h-28 rounded-xl" />
              <Skeleton className="h-12 rounded-2xl" />
            </div>
          ) : canRaise ? (
            <NewComplaintCard
              student={student}
              access={access}
              initialCategoryId={categoryId}
              focusRequest={focusRequest}
              onSubmitted={() => {
                setFilter("all");
                requestAnimationFrame(scrollToList);
              }}
            />
          ) : (
            <p
              className={cn(
                softCardClasses,
                "flex items-start gap-3 p-4 text-sm text-muted-foreground shadow-none",
              )}
            >
              <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              View only: you can see and follow your complaints, but you can&apos;t raise new ones.
              Contact the hostel office if you need to report an issue.
            </p>
          )}
        </div>

        <YourComplaintsSection
          student={student}
          filter={filter}
          onFilterChange={setFilter}
          onRaiseComplaint={canRaise ? focusForm : undefined}
          sectionRef={listRef}
        />
      </div>
    </div>
  );
}
