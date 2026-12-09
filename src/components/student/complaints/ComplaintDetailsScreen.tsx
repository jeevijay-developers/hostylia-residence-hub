import { useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertCircle,
  Copy,
  EllipsisVertical,
  MessageSquarePlus,
  RotateCcw,
  RotateCw,
  SearchX,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { softCardClasses } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { isReopenable } from "./complaint-status";
import type { StudentSelf } from "./create-complaint";
import { ComplaintAttachments } from "./details/ComplaintAttachments";
import { ComplaintConversation } from "./details/ComplaintConversation";
import { ComplaintInfoCard } from "./details/ComplaintInfoCard";
import {
  ComplaintRatingCard,
  ReopenComplaintButton,
  ReopenComplaintDialog,
} from "./details/ComplaintResolutionActions";
import { ComplaintStatusTimeline } from "./details/ComplaintStatusTimeline";
import { ComplaintSummaryCard } from "./details/ComplaintSummaryCard";
import {
  isValidComplaintId,
  useMyComplaint,
  type ComplaintWithRelations,
  type ComplaintWriteAccess,
} from "./queries";

const PAGE_CLASSES = "mx-auto w-full max-w-3xl space-y-4";
/** Loaded page: the same max-w-6xl frame as the other dashboards, split from `lg`. */
const SPLIT_PAGE_CLASSES = "mx-auto w-full max-w-6xl";

/**
 * The top bar shows the visible title and back button; keep an h1 for the
 * document outline.
 */
function ScreenHeading() {
  return <h1 className="sr-only">Complaint Details</h1>;
}

export interface ComplaintDetailsScreenProps {
  student: StudentSelf;
  access: ComplaintWriteAccess;
  /** Route param; may be any string — validate with isValidComplaintId (invalid -> not found). */
  complaintId: string;
}

/**
 * Complaint details (/student/complaints/$id): summary, status timeline from
 * real timestamps, details, attachments, conversation, and the student's own
 * actions (comment; reopen within the window; rate). Students can never
 * resolve / close / cancel a complaint, so no such action exists here.
 */
export function ComplaintDetailsScreen({
  student,
  access,
  complaintId,
}: ComplaintDetailsScreenProps) {
  const complaintQ = useMyComplaint(complaintId, student.id);
  const complaint = complaintQ.data ?? null;

  const baseHeader = <ScreenHeading />;

  const isValid = isValidComplaintId(complaintId);
  const isMissing = complaintQ.isSuccess && !complaint;

  // RLS hides every complaint while KYC isn't verified, so an empty result
  // then means "locked", not "not found". (The student layout normally blocks
  // the route first; this covers KYC changing while the page is open.)
  if (isValid && isMissing && !access.isLoading && !access.kycComplete) {
    return (
      <div className={PAGE_CLASSES}>
        {baseHeader}
        <PageMessage
          icon={ShieldAlert}
          title="Complete your KYC to view your complaints"
          description="Your complaints are available again once your KYC documents are verified."
          action={
            <Button asChild variant="outline">
              <Link to="/student/profile">Go to My Profile</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (!isValid || (isMissing && !access.isLoading)) {
    return (
      <div className={PAGE_CLASSES}>
        {baseHeader}
        <PageMessage
          icon={SearchX}
          title="Complaint not found"
          description="This complaint doesn't exist or isn't one of yours."
          action={
            <Button asChild variant="outline">
              <Link to="/student/complaints/my">Back to my complaints</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (complaintQ.isError && !complaint) {
    return (
      <div className={PAGE_CLASSES}>
        {baseHeader}
        <PageMessage
          icon={AlertCircle}
          title="We couldn't load this complaint."
          description="Check your connection and try again."
          action={
            <Button type="button" variant="outline" onClick={() => void complaintQ.refetch()}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          }
        />
      </div>
    );
  }

  if (!complaint) {
    return (
      <div className={cn(SPLIT_PAGE_CLASSES, parentSplitClasses)} aria-busy="true">
        {baseHeader}
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-32 w-full rounded-3xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
        <div className={parentColumnClasses.side}>
          <Skeleton className="h-64 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  return <ComplaintDetailsBody complaint={complaint} access={access} />;
}

function ComplaintDetailsBody({
  complaint,
  access,
}: {
  complaint: ComplaintWithRelations;
  access: ComplaintWriteAccess;
}) {
  const [isReopenOpen, setIsReopenOpen] = useState(false);
  const [composeRequest, setComposeRequest] = useState(0);
  // Menu items run their action once the menu has closed (onCloseAutoFocus).
  // Only an action that moves focus itself (the comment composer) suppresses
  // Radix's focus return to the trigger.
  const pendingMenuAction = useRef<MenuItem | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const reopenButtonRef = useRef<HTMLButtonElement>(null);
  const timelineHeadingRef = useRef<HTMLHeadingElement>(null);
  const reopenOpener = useRef<"menu" | "button">("button");
  const hasJustReopened = useRef(false);
  // Version (status + updated_at) at the moment of a successful reopen: hides
  // the reopen actions until the refetched row arrives, so the dialog can't be
  // submitted twice against stale data.
  const versionKey = `${complaint.status ?? ""}|${complaint.updated_at ?? ""}`;
  const [reopenedAtVersion, setReopenedAtVersion] = useState<string | null>(null);

  const canWrite = access.canWrite;
  const canReopen = canWrite && isReopenable(complaint) && reopenedAtVersion !== versionKey;
  const number = complaint.complaint_number?.trim() ?? "";

  const openReopen = (opener: "menu" | "button") => {
    reopenOpener.current = opener;
    setIsReopenOpen(true);
  };

  const copyNumber = async () => {
    try {
      await navigator.clipboard.writeText(number);
      toast.success("Complaint number copied");
    } catch {
      toast.error("Couldn't copy the complaint number");
    }
  };

  const menuItems: MenuItem[] = [];
  if (number) {
    menuItems.push({
      key: "copy",
      label: "Copy complaint number",
      icon: Copy,
      movesFocus: false,
      run: () => void copyNumber(),
    });
  }
  if (canWrite) {
    menuItems.push({
      key: "comment",
      label: "Add comment",
      icon: MessageSquarePlus,
      movesFocus: true,
      run: () => setComposeRequest((n) => n + 1),
    });
  }
  if (canReopen) {
    menuItems.push({
      key: "reopen",
      label: "Reopen complaint",
      icon: RotateCcw,
      // The dialog mounts after Radix has returned focus to the trigger and
      // then takes focus itself; it hands focus back via getReturnFocus.
      movesFocus: false,
      run: () => openReopen("menu"),
    });
  }

  const getReopenReturnFocus = (): HTMLElement | null => {
    if (hasJustReopened.current) {
      hasJustReopened.current = false;
      return timelineHeadingRef.current;
    }
    return reopenOpener.current === "menu" ? menuTriggerRef.current : reopenButtonRef.current;
  };

  const actions =
    menuItems.length > 0 ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild ref={menuTriggerRef}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="rounded-xl bg-card text-foreground [&_svg]:size-5"
            aria-label="More actions"
          >
            <EllipsisVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
          onCloseAutoFocus={(e) => {
            const item = pendingMenuAction.current;
            if (!item) return;
            pendingMenuAction.current = null;
            if (item.movesFocus) e.preventDefault();
            item.run();
          }}
        >
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <DropdownMenuItem
                key={item.key}
                className="min-h-10 gap-2"
                onSelect={() => {
                  pendingMenuAction.current = item;
                }}
              >
                <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {item.label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  return (
    // Desktop (`lg`): summary, conversation and the student's actions in the
    // main column; timeline, details and attachments in the side column.
    // Phones keep the previous single-column order via `order-*`.
    <div className={cn(SPLIT_PAGE_CLASSES, parentSplitClasses, "gap-4 lg:gap-6")}>
      <ScreenHeading />

      <div className={cn(parentColumnClasses.main, "lg:gap-4")}>
        {/* The "more" menu sits beside the status pill in the summary card. */}
        <div className="order-1 lg:order-none">
          <ComplaintSummaryCard complaint={complaint} action={actions} />
        </div>

        {!access.isLoading && access.canEdit && !access.kycComplete ? (
          <div className="order-5 lg:order-none">
            <KycGateNotice message="Complete your KYC to comment on, reopen or rate this complaint." />
          </div>
        ) : null}

        <div className="order-6 lg:order-none">
          <ComplaintConversation
            complaint={complaint}
            canWrite={canWrite}
            focusRequest={composeRequest}
          />
        </div>

        <div className="order-7 empty:hidden lg:order-none">
          <ComplaintRatingCard complaint={complaint} canWrite={canWrite} />
        </div>

        {canReopen ? (
          <div className="order-8 lg:order-none">
            <ReopenComplaintButton
              complaint={complaint}
              buttonRef={reopenButtonRef}
              onReopen={() => openReopen("button")}
            />
          </div>
        ) : null}
      </div>

      <div className={cn(parentColumnClasses.side, "lg:gap-4")}>
        <div className="order-2 lg:order-none">
          <ComplaintStatusTimeline complaint={complaint} headingRef={timelineHeadingRef} />
        </div>
        <div className="order-3 lg:order-none">
          <ComplaintInfoCard complaint={complaint} />
        </div>
        <div className="order-4 empty:hidden lg:order-none">
          <ComplaintAttachments complaintId={complaint.id} />
        </div>
      </div>
      {/* Stays mounted after a successful reopen so it can close normally and
          hand focus to the timeline heading. */}
      {canWrite ? (
        <ReopenComplaintDialog
          complaint={complaint}
          open={isReopenOpen}
          onOpenChange={setIsReopenOpen}
          onReopened={() => {
            hasJustReopened.current = true;
            setReopenedAtVersion(versionKey);
          }}
          getReturnFocus={getReopenReturnFocus}
        />
      ) : null}
    </div>
  );
}

interface MenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** The action focuses something itself, so Radix must not refocus the trigger. */
  movesFocus: boolean;
  run: () => void;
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
