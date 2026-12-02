import type { ReactNode } from "react";
import {
  AlertCircle,
  Bell,
  Clock,
  Eye,
  EyeOff,
  FilePlus2,
  RotateCcw,
  RotateCw,
  Star,
  Users,
  type LucideIcon,
} from "lucide-react";

import { SectionTitle, softCardClasses } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { categoryVisual, formatSla } from "../complaint-category";
import { MAX_COMPLAINT_PHOTOS } from "../create-complaint";
import { useComplaintCategories, type ComplaintWriteAccess } from "../queries";

export interface HelpFaqProps {
  propertyId: string;
  /** The student's complaint write access; answers about replying, reopening and rating follow it. */
  access: ComplaintWriteAccess;
}

/**
 * full: may comment / reopen / rate (can_student_edit_complaints).
 * kyc: has the permission but KYC isn't verified yet.
 * view: no complaints "edit" permission at all.
 * While access is still loading the answers read as "full"; the controls on
 * the complaint page follow the real access either way.
 */
type FaqAccess = "full" | "kyc" | "view";

function faqAccessOf(access: ComplaintWriteAccess): FaqAccess {
  if (access.isLoading || access.canWrite) return "full";
  return access.canEdit && !access.kycComplete ? "kyc" : "view";
}

interface FaqEntry {
  id: string;
  icon: LucideIcon;
  question: string;
  answer: ReactNode;
}

/**
 * Answers describe what the system actually does (verified against the
 * database triggers): auto-assignment to the block / property warden
 * (fn_complaint_auto_assign), the category target time (fn_complaint_set_sla_due),
 * student notifications on staff replies and on resolution
 * (fn_notify_complaint_message, fn_notify_submitter_complaint_resolved), the
 * 48-hour reopen window (fn_complaint_lifecycle) and the anonymous view
 * (v_complaints_feed hides the name; room stays visible).
 */
export function HelpFaq({ propertyId, access }: HelpFaqProps) {
  const mode = faqAccessOf(access);

  const entries: FaqEntry[] = [
    {
      id: "raise",
      icon: FilePlus2,
      question: "How do I raise a complaint?",
      answer: (
        <>
          <p>
            On the <strong className="font-semibold text-foreground">Complaints</strong> page, tap{" "}
            <strong className="font-semibold text-foreground">New Complaint</strong>. Pick a
            category, give it a short title and describe the problem. You can add up to{" "}
            {MAX_COMPLAINT_PHOTOS} photos (JPG, PNG or WebP, up to 2 MB each).
          </p>
          <p>
            Your room details are added automatically from your current room allocation, so staff
            know where to go.
          </p>
          {mode === "kyc" ? (
            <p>You can submit a complaint once your KYC is verified.</p>
          ) : mode === "view" ? (
            <p>
              Your account can only view complaints, so you can&apos;t raise one here. Please speak
              to your warden or the hostel office.
            </p>
          ) : null}
        </>
      ),
    },
    {
      id: "handled",
      icon: Users,
      question: "Who handles my complaint?",
      answer: (
        <>
          <p>
            It is assigned automatically to the warden of your block, or to your hostel&apos;s
            warden if your block doesn&apos;t have one. The hostel admin is also told about every
            new complaint and can assign it if no warden is available.
          </p>
          <p>
            Staff move it to <em>In progress</em> while they work on it and mark it{" "}
            <em>Resolved</em> with a short note on what was done.
          </p>
        </>
      ),
    },
    {
      id: "updates",
      icon: Bell,
      question: "Will I get updates on my complaint?",
      answer: (
        <>
          <p>
            Yes. You get a notification when the hostel team sends you a message on your complaint
            and when it is marked resolved. If your profile has an email address, we email you too.
          </p>
          <p>
            Other changes, like <em>Assigned</em> or <em>In progress</em>, appear on the
            complaint&apos;s page.{" "}
            {mode === "full"
              ? "You can reply to the team there at any time."
              : mode === "kyc"
                ? "Once your KYC is verified, you can reply to the team there."
                : "You can read the team's replies there."}
          </p>
        </>
      ),
    },
    {
      id: "time",
      icon: Clock,
      question: "What is the usual resolution time?",
      answer: <ResolutionTimes propertyId={propertyId} mode={mode} />,
    },
    {
      id: "reopen",
      icon: RotateCcw,
      question: "What if the problem comes back?",
      answer:
        mode === "view" ? (
          <p>
            A resolved complaint can be reopened from its page for 48 hours, but your account can
            only view complaints. Please tell your warden or the hostel office if the problem is
            back.
          </p>
        ) : (
          <p>
            After a complaint is marked resolved, you have 48 hours to reopen it from its page and
            tell the team what is still wrong. After that, please raise a new complaint.
            {mode === "kyc" ? " Reopening needs your KYC to be verified first." : ""}
          </p>
        ),
    },
    {
      id: "rate",
      icon: Star,
      question: "Can I rate how it was handled?",
      answer:
        mode === "view" ? (
          <p>
            Resolved complaints can be rated from 1 to 5 stars on their page, but your account can
            only view complaints, so rating isn&apos;t available to you.
          </p>
        ) : (
          <p>
            Yes. Once a complaint is resolved
            {mode === "kyc" ? " and your KYC is verified" : ""}, you can rate it from 1 to 5 stars
            on its page and add an optional comment. Each complaint can be rated once.
          </p>
        ),
    },
    {
      id: "anonymous",
      icon: EyeOff,
      question: "Can I raise a complaint anonymously?",
      answer: (
        <p>
          Yes. Turn on <strong className="font-semibold text-foreground">Submit anonymously</strong>{" "}
          in the form. Staff won&apos;t see your name on the complaint or in their alerts, but your
          room may still be shown so the issue can be fixed.{" "}
          {mode === "full"
            ? "You can still track, reply to and reopen it as usual."
            : "You can still track it as usual."}
        </p>
      ),
    },
  ];

  return (
    <section
      aria-labelledby="help-faq-heading"
      className={cn(softCardClasses, "space-y-3 p-4 sm:p-5")}
    >
      <SectionTitle id="help-faq-heading" title="Frequently Asked Questions" hasAccent={false} />
      {mode === "kyc" ? (
        <KycGateNotice message="Complete your KYC to raise, reply to, reopen or rate complaints." />
      ) : mode === "view" ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          View only: you can follow your complaints, but you can&apos;t raise, reply to, reopen or
          rate them.
        </p>
      ) : null}
      <Accordion type="single" collapsible className="space-y-2">
        {entries.map(({ id, icon: Icon, question, answer }) => (
          <AccordionItem
            key={id}
            value={id}
            className="rounded-xl border border-border/70 bg-muted/30 px-3 sm:px-4"
          >
            <AccordionTrigger className="min-h-12 gap-3 py-3 text-left text-sm font-medium text-foreground hover:no-underline sm:text-base">
              <span className="flex min-w-0 items-center gap-3">
                <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0">{question}</span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-2 pl-8 leading-relaxed text-muted-foreground">
              {answer}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

/** Per-category target times from the hostel's own complaint categories. */
function ResolutionTimes({ propertyId, mode }: { propertyId: string; mode: FaqAccess }) {
  const categoriesQ = useComplaintCategories(propertyId);
  const categories = (categoriesQ.data ?? []).filter((c) => c.sla_minutes > 0);

  return (
    <>
      <p>
        Each category has a target time set by your hostel. The clock starts when you submit the
        complaint.
      </p>
      {categoriesQ.isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading target times">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full rounded-md" />
          ))}
        </div>
      ) : categoriesQ.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>We couldn&apos;t load the target times.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10"
            onClick={() => void categoriesQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : categories.length > 0 ? (
        <ul className="divide-y divide-border/70 rounded-lg border border-border/70 bg-card">
          {categories.map((c) => {
            const { icon: Icon } = categoryVisual(c.name);
            return (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="flex min-w-0 items-center gap-2 text-foreground">
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 break-words">{c.name}</span>
                </span>
                <span className="shrink-0 font-medium text-foreground">
                  {formatSla(c.sla_minutes)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>Your hostel hasn&apos;t set target times yet.</p>
      )}
      <p>
        These are targets, not guarantees. If a fix is taking longer,{" "}
        {mode === "full"
          ? "send a message on the complaint."
          : "speak to your warden or the hostel office."}
      </p>
    </>
  );
}
